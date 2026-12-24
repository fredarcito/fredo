// Fredo's voice: text in, sound out, all on this computer. The hub runs it as a separate
// program (packages/hub/src/voice.ts), because the model takes 600 MB while it is loaded.
//   node main.mjs <model folder>
// Each line of the input is {"text","voice","lang"}. Each answer is its size in four bytes
// (little-endian) and that many bytes of sound: 16-bit mono at 44100 Hz. Size 0: it failed.
//
// Adapted from Supertonic's Node example (https://github.com/supertone-inc/supertonic),
// Copyright (c) 2025 Supertone Inc., MIT License. The model has its own: OpenRAIL-M.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import * as ort from 'onnxruntime-node';

const dir = process.argv[2];
const STEPS = 8, SPEED = 1;
/** Of the speech, and of its peaks. */
const LEVEL = 10 ** (-12 / 20), CEILING = 0.94;
const LANGS = new Set('en ko ja ar bg cs da de el es et fi fr hi hr hu id it lt lv nl pl pt ro ru sk sl sv tr uk vi'.split(' '));

const json = file => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const load = name => ort.InferenceSession.create(join(dir, 'onnx', `${name}.onnx`));
const config = json('onnx/tts.json'), indexer = json('onnx/unicode_indexer.json');
const [duration, encoder, estimator, vocoder] = await Promise.all(
  ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'].map(load));
const rate = config.ae.sample_rate;
const chunk = config.ae.base_chunk_size * config.ttl.chunk_compress_factor;
const depth = config.ttl.latent_dim * config.ttl.chunk_compress_factor;

const floats = (data, dims) => new ort.Tensor('float32', data, dims);
const ones = length => floats(new Float32Array(length).fill(1), [1, 1, length]);
const styles = new Map();
function style(voice) {
  if (!/^[FM][1-5]$/.test(voice)) throw new Error('no such voice');
  if (!styles.has(voice)) {
    const { style_ttl, style_dp } = json(`voice_styles/${voice}.json`);
    const tensor = s => floats(Float32Array.from(s.data.flat(Infinity)), s.dims);
    styles.set(voice, { ttl: tensor(style_ttl), dp: tensor(style_dp) });
  }
  return styles.get(voice);
}

function ids(text, lang) {
  const plain = text.normalize('NFKD').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f]/gu, '')
    .replace(/[–‑—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’´`]/g, "'").replace(/[_[\]|/#→←\\]/g, ' ')
    .replace(/ ([,.!?;:'])/g, '$1').replace(/\s+/g, ' ').trim();
  const ended = /[.!?;:,'")\]}…»]$/.test(plain) ? plain : `${plain}.`;
  const tag = LANGS.has(lang) ? lang : 'na';
  // What the model has no sound for is left out.
  return Array.from(`<${tag}>${ended}</${tag}>`, c => indexer[c.charCodeAt(0)]).filter(id => id >= 0);
}

/** As loud as his other sounds, out of a very small speaker (or a phone): without the lows it cannot
 *  play, all the speech at one level, and the peaks held down just before they come. */
function louden(x) {
  const w = 2 * Math.PI * 220 / rate, a = Math.sin(w) / Math.SQRT2, c = Math.cos(w);
  const b0 = (1 + c) / 2 / (1 + a), b1 = -(1 + c) / (1 + a), a1 = -2 * c / (1 + a), a2 = (1 - a) / (1 + a);
  for (let i = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0; i < x.length; i++) {
    const y = b0 * (x[i] + x2) + b1 * x1 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  // Its level while there is speech, in pieces of 50 ms.
  const piece = Math.round(rate / 20), powers = [];
  for (let i = 0; i + piece <= x.length; i += piece) powers.push(x.subarray(i, i + piece).reduce((sum, v) => sum + v * v, 0) / piece);
  const top = Math.max(1e-9, ...powers), said = powers.filter(p => p > top / 100);
  const gain = Math.min(20, LEVEL / Math.sqrt(said.reduce((sum, p) => sum + p, 0) / (said.length || 1) || 1));
  const ahead = Math.round(rate * 0.004), back = Math.exp(-1 / (rate * 0.06));
  const wanted = x.map(v => Math.min(1, CEILING / Math.max(1e-9, Math.abs(v * gain))));
  // Down in a straight line before each peak, and slowly up after it.
  for (let i = x.length - 2; i >= 0; i--) wanted[i] = Math.min(wanted[i], wanted[i + 1] + 1 / ahead);
  for (let i = 0, hold = 1; i < x.length; i++) {
    hold = Math.min(wanted[i], 1 - (1 - hold) * back);
    x[i] *= gain * hold;
  }
  return x;
}

async function speak({ text, voice, lang }) {
  const { ttl, dp } = style(voice), letters = ids(text, lang);
  const text_ids = new ort.Tensor('int64', BigInt64Array.from(letters, BigInt), [1, letters.length]);
  const text_mask = ones(letters.length);
  const seconds = (await duration.run({ text_ids, style_dp: dp, text_mask })).duration.data[0] / SPEED;
  const { text_emb } = await encoder.run({ text_ids, style_ttl: ttl, text_mask });
  const samples = Math.floor(seconds * rate), length = Math.ceil(samples / chunk);
  let latent = floats(Float32Array.from({ length: depth * length }, () =>
    Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())), [1, depth, length]);
  const latent_mask = ones(length), total_step = floats(Float32Array.of(STEPS), [1]);
  for (let step = 0; step < STEPS; step++) {
    latent = (await estimator.run({ noisy_latent: latent, text_emb, style_ttl: ttl, text_mask, latent_mask, total_step,
      current_step: floats(Float32Array.of(step), [1]) })).denoised_latent;
  }
  const wav = louden((await vocoder.run({ latent })).wav_tts.data.slice(0, samples));
  const out = Buffer.alloc(4 + 2 * wav.length);
  out.writeUInt32LE(2 * wav.length);
  wav.forEach((x, i) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 4 + 2 * i));
  return out;
}

for await (const line of createInterface({ input: process.stdin })) {
  const sound = await speak(JSON.parse(line)).catch(err => {
    console.error('voice:', err.message);
    return Buffer.alloc(4);
  });
  process.stdout.write(sound);
}
