// Recordings are read piece by piece: the containers are found and listed frame by frame (fixtures made with ffmpeg,
// packet counts checked with ffprobe), and the resampler keeps speech and drops what would fold back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AS = require('../web/audio-stream.js');

const fx = (name) => new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures/audio', name)));

test('sniff tells the containers apart', () => {
  assert.equal(AS.sniff(fx('tone.webm')), 'webm');
  assert.equal(AS.sniff(fx('tone.ogg')), 'ogg');
  assert.equal(AS.sniff(fx('tone.m4a')), 'mp4');
  assert.equal(AS.sniff(fx('tone-frag.mp4')), 'mp4');
  assert.equal(AS.sniff(fx('tone.wav')), 'wav');
  assert.equal(AS.sniff(new Uint8Array([0xFF, 0xFB, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0])), '');   // MP3: decoded whole by the caller
  assert.equal(AS.open(new Uint8Array(5)), null);
});

for (const [name, codec, count] of [['tone.webm', 'opus', 151], ['tone-live.webm', 'opus', 151], ['tone.ogg', 'opus', 151], ['tone.m4a', 'mp4a.40.2', 142], ['tone-frag.mp4', 'mp4a.40.2', 142]]) {
  test(`${name}: every audio frame is found, with the decoder setup`, () => {
    const t = AS.open(fx(name));
    assert.ok(t, 'opened');
    assert.equal(t.kind, 'encoded');
    assert.equal(t.config.codec, codec);
    assert.equal(t.config.sampleRate, 48000);
    assert.equal(t.config.numberOfChannels, name === 'tone-live.webm' ? 1 : 2);
    assert.equal(t.count, count);
    if (codec === 'opus') assert.equal(String.fromCharCode(...t.config.description.subarray(0, 8)), 'OpusHead');
    else assert.ok(t.config.description.length >= 2);
    let last = -1, bytes = 0;
    for (let i = 0; i < t.count; i++) {
      const f = t.frame(i);
      assert.ok(f.data.length > 0 && f.data.length < 2000, `frame ${i} size ${f.data.length}`);
      assert.ok(f.timestamp >= last, `frame ${i} goes back in time`);
      last = f.timestamp; bytes += f.data.length;
    }
    assert.ok(last > 2.5e6 && last < 3.2e6, `last frame at ${last} µs`);
    assert.ok(bytes > 5000);
  });
}

test('MP4 frames are the AAC frames themselves (each one starts where the last ended, inside mdat)', () => {
  const b = fx('tone.m4a'), t = AS.open(b);
  const a = t.frame(0).data, c = t.frame(1).data;
  assert.equal(a.byteOffset + a.length, c.byteOffset);
});

test('WAV is read as mono samples', () => {
  const t = AS.open(fx('tone.wav'));
  assert.equal(t.kind, 'pcm');
  assert.equal(t.sampleRate, 22050); assert.equal(t.channels, 2);
  assert.equal(t.frames, 11025);
  const s = t.read(0, 22050);
  assert.equal(s.length, 11025);
  const peak = s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  assert.ok(peak > 0.05 && peak <= 1, `peak ${peak}`);
  assert.equal(t.read(11000, 100).length, 25);
});

test('opusDuration reads the packet header', () => {
  assert.equal(AS.opusDuration(new Uint8Array([0xFC])), 20000);       // config 31 (CELT 20 ms), one frame
  assert.equal(AS.opusDuration(new Uint8Array([0x7D])), 40000);       // config 15 (hybrid 20 ms), two frames
  assert.equal(AS.opusDuration(new Uint8Array([0x0B, 0x03])), 60000);  // config 1 (SILK 20 ms), code 3 with a count of 3
  assert.equal(AS.opusDuration(new Uint8Array([0x18])), 60000);        // config 3 (SILK 60 ms), one frame
});

const tone = (hz, rate, sec) => Float32Array.from({ length: Math.round(rate * sec) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate) * 0.5);
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
const resample = (x, from, to, chunk = 4800) => {
  const r = AS.makeResampler(from, to), parts = [];
  for (let i = 0; i < x.length; i += chunk) parts.push(r.push(x.subarray(i, i + chunk)));
  parts.push(r.end());
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let k = 0; for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
};

test('resampling 48 kHz to 16 kHz keeps speech-band tones, length and level, in any chunk sizes', () => {
  const x = tone(440, 48000, 2), y = resample(x, 48000, 16000), z = resample(x, 48000, 16000, 333);
  assert.ok(Math.abs(y.length - 32000) <= 40, `length ${y.length}`);
  assert.equal(y.length, z.length);
  for (let i = 0; i < y.length; i++) assert.ok(Math.abs(y[i] - z[i]) < 1e-5, 'chunking changes nothing');
  const mid = y.subarray(2000, 30000);
  assert.ok(Math.abs(rms(mid) - 0.5 / Math.SQRT2) < 0.01, `level ${rms(mid)}`);
  // same phase as the original tone at 16 kHz
  const ref = tone(440, 16000, 2).subarray(2000, 30000);
  let err = 0; for (let i = 0; i < mid.length; i++) err = Math.max(err, Math.abs(mid[i] - ref[i]));
  assert.ok(err < 0.02, `error ${err}`);
});

test('tones above the new Nyquist frequency are removed, not folded into speech', () => {
  const y = resample(tone(11000, 48000, 1), 48000, 16000);
  assert.ok(rms(y.subarray(500, 15000)) < 0.005, `alias ${rms(y.subarray(500, 15000))}`);
  const z = resample(tone(1000, 44100, 1), 44100, 16000);   // an odd ratio
  assert.ok(Math.abs(z.length - 16000) <= 40);
  assert.ok(Math.abs(rms(z.subarray(500, 15000)) - 0.3536) < 0.01);
});
