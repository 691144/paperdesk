/* PaperDesk AI helpers, part "audio": audio for transcription: levels, pauses, chunks, the sample buffer, merging dictation.
   No browser APIs (tested in Node). ai-render.js joins the parts into PDAIRender. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.PDAIRenderParts = root.PDAIRenderParts || {}).audio = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------ audio */
  /** RMS level of 20 ms frames. */
  function frameLevels(samples, rate, frameMs = 20) {
    const n = Math.max(1, Math.round((rate * frameMs) / 1000)), out = new Float32Array(Math.floor(samples.length / n));
    for (let f = 0; f < out.length; f++) { let s = 0; for (let i = f * n; i < (f + 1) * n; i++) s += samples[i] * samples[i]; out[f] = Math.sqrt(s / n); }
    return { levels: out, frame: n };
  }
  function percentile(arr, p) { if (!arr.length) return 0; const a = Array.from(arr).sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; }
  /** Splits long audio into pieces of at most maxSec, cutting at the quietest moment near each limit. */
  function splitAudio(samples, rate, opts = {}) {
    const out = [];
    let start = 0, cut;
    while ((cut = nextCut(samples.subarray(start), rate, opts)) >= 0) { out.push([start, start + cut]); start += cut; }
    if (samples.length - start > rate * 0.2) out.push([start, samples.length]);
    return out;
  }
  /** Where the first piece of these samples ends: the quietest moment in the last lookSec before maxSec.
      -1 while there are no more than maxSec of samples (a recording read as it decodes waits for more). */
  function nextCut(samples, rate, { maxSec = 28, lookSec = 6 } = {}) {
    const max = Math.floor(maxSec * rate);
    if (samples.length <= max) return -1;
    const from = max - Math.floor(lookSec * rate);
    const { levels, frame } = frameLevels(samples.subarray(from, max), rate);
    let best = 0; for (let i = 1; i < levels.length; i++) if (levels[i] < levels[best]) best = i;
    return from + best * frame + (frame >> 1);
  }
  /** True when the audio is (nearly) silent. */
  function isSilent(samples, rate) { const { levels } = frameLevels(samples, rate); return !levels.length || percentile(levels, 0.95) < 0.006; }
  /**
   * For live dictation: where to end the current phrase. Returns a sample index, or -1 to keep listening.
   * Cuts at a pause of pauseSec after at least minSec of audio, or at the quietest point once maxSec is reached.
   */
  function phraseCut(samples, rate, { minSec = 1.6, pauseSec = 0.6, maxSec = 20, floor = null } = {}) {
    if (samples.length < minSec * rate) return -1;
    const { levels, frame } = frameLevels(samples, rate);
    const noise = floor ?? percentile(levels, 0.15);
    const thr = Math.max(0.008, noise * 2.6), need = Math.ceil((pauseSec * 1000) / 20);
    const speech = levels.some((l) => l > thr * 1.6);
    let quiet = 0;
    for (let i = levels.length - 1; i >= 0 && levels[i] < thr; i--) quiet++;
    if (quiet >= need && speech && levels.length - quiet >= (minSec * 1000) / 20 / 2) return Math.min(samples.length, (levels.length - quiet + Math.floor(need / 2)) * frame);
    if (samples.length >= maxSec * rate) {
      const from = Math.floor(levels.length * 0.7); let best = from;
      for (let i = from; i < levels.length; i++) if (levels[i] < levels[best]) best = i;
      return best * frame;
    }
    return -1;
  }
  const fmtTime = (sec) => { const s = Math.max(0, Math.floor(sec)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

  /**
   * A growing sample buffer for live audio. Adding a chunk copies only when the space runs
   * out (the space doubles), instead of copying everything recorded so far on every chunk.
   */
  function sampleBuffer(initial = 1 << 16) {
    let a = new Float32Array(initial), n = 0;
    return {
      get length() { return n; },
      view() { return a.subarray(0, n); },
      push(d) {
        if (n + d.length > a.length) { const b = new Float32Array(Math.max(a.length * 2, n + d.length)); b.set(a.subarray(0, n)); a = b; }
        a.set(d, n); n += d.length;
      },
      /** Removes and returns the first k samples. */
      take(k) { k = Math.min(k, n); const out = a.slice(0, k); a.copyWithin(0, k, n); n -= k; return out; },
    };
  }

  /**
   * Live dictation writes into a note the user may be typing in. Instead of rebuilding the
   * body as "text at the start + transcript" (which wiped anything typed meanwhile), the
   * transcript written last time (prev) is found and replaced by the new one (next). If the
   * user edited inside the transcript, their edits stay and only the new words (added) go
   * at the end. `blank` tells whether the body is only a placeholder that can be replaced.
   */
  function mergeDictation(body, prev, next, added, blank = false) {
    body = String(body ?? '');
    if (!next) return body;
    if (!prev) return blank || !body.trim() ? next : `${body.replace(/\s*$/, '')}\n${next}`;
    const i = body.lastIndexOf(prev);
    if (i >= 0) return body.slice(0, i) + next + body.slice(i + prev.length);
    return added ? `${body.replace(/\s*$/, '')} ${added}` : body;
  }

  /** One checklist line from model output: no bullet, number or "[ ]" in front ("2 eggs" keeps its 2). */

  return { frameLevels, splitAudio, nextCut, isSilent, phraseCut, fmtTime, sampleBuffer, mergeDictation };
});
