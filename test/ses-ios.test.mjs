// iPhone: dokunussuz gelen (ornegin dakikalar sonra gelen Claude koprusu) cevapta ses reddedilirse
// sessiz kalinmaz, "Sesli oku" dugmesi cikar. Tarayici sesi sahte nesnelerle taklit edilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function fakeBrowser({ playRejects = false, synthStarts = false } = {}) {
  const spoken = [];
  globalThis.Audio = class {
    constructor() { this.dataset = {}; this.duration = 1; }
    setAttribute() {}
    pause() {}
    removeAttribute() {}
    load() {}
    play() {
      if (playRejects) return Promise.reject(Object.assign(new Error('The request is not allowed by the user agent'), { name: 'NotAllowedError' }));
      setTimeout(() => { this.onplaying?.(); this.onended?.(); }, 5);
      return Promise.resolve();
    }
  };
  globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  globalThis.speechSynthesis = {
    getVoices: () => [],
    addEventListener() {},
    resume() {},
    cancel() {},
    speak(u) { spoken.push(u.text); if (synthStarts) setTimeout(() => { u.onstart?.(); u.onend?.(); }, 5); },
  };
  return spoken;
}
const cleanup = () => { delete globalThis.Audio; delete globalThis.SpeechSynthesisUtterance; delete globalThis.speechSynthesis; };

test('dogal ses play() reddedilir ve cihaz sesi de baslamazsa "engellendi" bildirilir', { timeout: 10_000 }, async () => {
  fakeBrowser({ playRejects: true, synthStarts: false });
  const { createMouth } = await import(`../web/src/voice.js?a=${Date.now()}`);
  const blocked = [];
  const mouth = createMouth({ fetchTts: async () => new Response(new Blob(['x'], { type: 'audio/mpeg' })), log: () => {}, onBlocked: (k) => blocked.push(k) });
  mouth.configure({ cloud: true, voice: 'v' });
  const t0 = Date.now();
  assert.equal(await mouth.say('Evet, çalışıyorum.'), 'blocked', 'engellenince hemen birakir');
  assert.ok(Date.now() - t0 < 5000, 'sagir bekleme 15 sn degil');
  assert.deepEqual(blocked, ['audio', 'device']);
  cleanup();
});

test('ses baslarsa engel bildirilmez ve "basladi" haber verilir', { timeout: 10_000 }, async () => {
  const spoken = fakeBrowser({ synthStarts: true });
  const { createMouth } = await import(`../web/src/voice.js?b=${Date.now()}`);
  const blocked = [];
  let started = 0;
  const mouth = createMouth({ fetchTts: async () => new Response('', { status: 500 }), log: () => {}, onBlocked: (k) => blocked.push(k), onStarted: () => { started++; } });
  assert.equal(await mouth.say('Tamam.'), 'done');
  await new Promise((r) => setTimeout(r, 3_200));
  assert.deepEqual(blocked, []);
  assert.equal(started, 1);
  assert.deepEqual(spoken, ['Tamam.']);
  cleanup();
});

test('kopru cevabi dinleme kapali olsa da okunur; ses engellenince gorunur "Sesli oku" dugmesi var', () => {
  const app = fs.readFileSync('web/src/app.js', 'utf8');
  assert.match(app, /const bridge = initBridge\(\{[\s\S]*?speak: \(t\) => speak\(t, \{ force: true \}\)/, 'eskiden force yoktu: dinleme kapaliyken startTalk okumadan cikiyordu');
  assert.match(app, /onBlocked: \(\) => showSpeakBar\(\)/);
  assert.match(app, /\$\('speak-bar-play'\)\?\.addEventListener\('click', \(\) => \{[\s\S]*?unlockSpeech\(\);[\s\S]*?speak\(lastSpoken, \{ force: true \}\)/);
  const html = fs.readFileSync('web/index.html', 'utf8');
  assert.match(html, /id="speak-bar"[^>]*hidden/);
  assert.match(html, /id="speak-bar-play"[^>]*>🔊 Sesli oku</);
});
