// Algilama gerilemesi icin koruma: gercek ses kayitlari (test/fixtures) kirpmadan sag cikar mi,
// hem 1.0 ayarlariyla hem guvenli modda yaziya cevirmeye ulasir mi, bekci dogru zamanda uyarir mi?
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, STT_DEFAULT, STT_PROMPT, STT_PROMPT_SAFE } from '../brain/core.mjs';
import { trimTail, dropWatch, SAFE_END_MS, WATCH_SILENT_MS } from '../web/src/turns.js';
import { encodeWav } from '../web/src/wav.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const RATE = 16000;
const NAMES = ['a_cmd', 'a_follow', 'b_cmd', 'b_other', 'c_other'];

function readWav(name) {
  const b = fs.readFileSync(path.join(FIX, `${name}.wav`));
  let off = 12;
  while (b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4);
  const n = b.readUInt32LE(off + 4) / 2;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
  return a;
}

// Tekrarlanabilir gurultu
function noise(n, amp, seed = 7) {
  let x = seed;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; out[i] = ((x / 0x7fffffff) - 0.5) * 2 * amp; }
  return out;
}

/** Konusma + VAD'in bekledigi kadar sondaki sessizlik (gurultulu oda), istege bagli olcek. */
function segment(speech, { gain = 1, tailMs = 900, room = 0.002 } = {}) {
  const tail = Math.round((RATE * tailMs) / 1000);
  const out = new Float32Array(speech.length + tail);
  const bg = noise(out.length, room);
  for (let i = 0; i < out.length; i++) out[i] = (i < speech.length ? speech[i] * gain : 0) + bg[i];
  return out;
}

test('gercek kayitlar: sondaki sessizlik kirpilir ama hicbir kelime sonu kesilmez (normal, kisik, gurultulu)', () => {
  for (const name of NAMES) {
    const sp = readWav(name);
    for (const [label, opt] of [['normal', {}], ['kisik mikrofon', { gain: 0.05, room: 0.0003 }], ['gurultulu oda', { gain: 0.4, room: 0.02 }]]) {
      const seg = segment(sp, opt);
      const t = trimTail(seg, RATE);
      assert.ok(t.length >= sp.length, `${name} ${label}: konusma kesildi (${sp.length - t.length} ornek)`);
      assert.ok(t.length <= sp.length + RATE * 0.27 || t.length === seg.length, `${name} ${label}: sessizlik kalmali degil`);
    }
  }
});

test('yumusak biten kelime ("kaç"taki ç gibi) kesilmez', () => {
  for (const name of NAMES) {
    const sp = Float32Array.from(readWav(name));
    // son 300 ms tepe sesin cok altinda (yumusak hece/sessiz harf)
    for (let i = sp.length - RATE * 0.3; i < sp.length; i++) sp[i] *= 0.2;
    const t = trimTail(segment(sp), RATE);
    assert.ok(t.length >= sp.length, `${name}: yumusak son ${(sp.length - t.length) / 16} ms kesildi`);
  }
});

function setup() {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '7c'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('deneme-sifre-3', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const hear = async (wav, q = '') => (await handle(new Request(`http://x/api/hear?active=0&journal=1${q}`, {
    method: 'POST', headers: { authorization: 'Bearer deneme-sifre-3', 'content-type': 'audio/wav' }, body: wav,
  }), store)).json();
  return { hear };
}

test('gercek kayitlar yaziya cevirmeye ulasir: 1.0 ayari (kirpilmis, turbo, "Nerv") ve guvenli mod (tam ses, model listesi, eski ipucu)', async () => {
  const forms = [];
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'whisper-large-v3' }, { id: 'whisper-large-v3-turbo' }, { id: 'llama-3.3-70b-versatile' }] });
    if (String(url).endsWith('/audio/transcriptions')) {
      const f = init.body;
      forms.push({ model: f.get('model'), prompt: f.get('prompt'), bytes: (await f.get('file').arrayBuffer()).byteLength });
      return Response.json({ text: 'Nerv bugün hava nasıl olacak' });
    }
    return Response.json({ choices: [{ message: { content: 'Güneşli.' } }] });
  };
  try {
    const s = setup();
    for (const name of NAMES) {
      const seg = segment(readWav(name));
      const r1 = await s.hear(encodeWav(trimTail(seg, RATE), RATE));
      assert.equal(r1.addressed, true, `${name} 1.0`);
      const f1 = forms.at(-1);
      assert.deepEqual([f1.model, f1.prompt], [STT_DEFAULT, STT_PROMPT]);
      const r2 = await s.hear(encodeWav(seg, RATE), '&safe=1');
      assert.equal(r2.addressed, true, `${name} guvenli`);
      const f2 = forms.at(-1);
      assert.deepEqual([f2.model, f2.prompt], ['whisper-large-v3-turbo', STT_PROMPT_SAFE]);
      assert.equal(f2.bytes, 44 + seg.length * 2, 'guvenli modda ses kirpilmadan gider');
      assert.ok(f1.bytes < f2.bytes && f1.bytes >= 44 + readWav(name).length * 2, '1.0: yalnizca sondaki sessizlik gitti');
    }
    assert.ok(calls.some((u) => u.endsWith('/models')), 'guvenli mod model listesinden secti');
  } finally {
    globalThis.fetch = real;
  }
});

test('guvenli mod 1.0 oncesi bitis suresini kullanir', () => {
  assert.equal(SAFE_END_MS, 900);
});

test('algilama bekcisi: 3 bos/atlanan parca ya da 20 sn sessizlik bir kez uyarir; basarili cevap sayaci sifirlar', () => {
  const w = dropWatch();
  assert.equal(w.drop(), null);
  assert.equal(w.drop(), null);
  w.ok();
  assert.equal(w.drop(), null, 'basarili cevaptan sonra sayac sifirlandi');
  assert.equal(w.drop(), null);
  assert.match(w.drop(), /Arka arkaya 3/);
  assert.equal(w.drop(), null, 'bir kez uyarir');

  const v = dropWatch();
  const t0 = 1_000_000;
  assert.equal(v.tick(t0 + 5000, t0), null);
  v.speech(t0 + 15_000);
  assert.equal(v.tick(t0 + 30_000, t0), null, 'konusma algilandi, sayac yeniden basladi');
  assert.match(v.tick(t0 + 15_000 + WATCH_SILENT_MS, t0), /20 saniyedir/);
  assert.equal(v.tick(t0 + 99_000, t0), null);
  assert.equal(v.tick(t0, 0), null, 'dinlemiyorsa uyarmaz');
});
