import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { embed, cosine } from '../web/src/speaker.js';
import { readWav } from './wav.mjs';

const dir = new URL('./fixtures/', import.meta.url);
const ref = JSON.parse(readFileSync(new URL('ref.json', dir)));
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(readFileSync(new URL('../web/static/speaker.onnx', import.meta.url)));

test('JS ses izi, Python (librosa) referansi ile ayni', async () => {
  for (const name of Object.keys(ref)) {
    const e = await embed(ort, session, readWav(new URL(name, dir)).samples);
    const sim = cosine(e, Float32Array.from(ref[name]));
    assert.ok(sim > 0.999, `${name}: ${sim}`);
  }
});

test('ayni konusmaci yuksek, farkli konusmaci dusuk benzerlik verir', async () => {
  const E = {};
  for (const name of Object.keys(ref)) E[name] = await embed(ort, session, readWav(new URL(name, dir)).samples);
  const same = cosine(E['a_enroll.wav'], E['a_cmd.wav']);
  const other = cosine(E['a_enroll.wav'], E['b_cmd.wav']);
  assert.ok(same > 0.9, `same=${same}`);
  assert.ok(other < 0.7, `other=${other}`);
});
