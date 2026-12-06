/* Reading a recording piece by piece, so an hour-long voice memo is never held decoded in memory at once.
 *
 * open(bytes) finds the audio track in a WebM (MediaRecorder in Chrome, Edge), Ogg (Firefox), MP4 (Safari, also
 * fragmented) or WAV file and lists its compressed frames; the browser's AudioDecoder (WebCodecs) decodes them a few
 * seconds at a time, and makeResampler turns each batch into 16 kHz mono for speech recognition. Formats it does not
 * know (MP3, AIFF...) give null, and the caller decodes the file whole as before.
 * No DOM: this file is also run by the tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PDAudioStream = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ascii = (b, p, n) => String.fromCharCode(...b.subarray(p, p + n));
  const u16 = (b, p) => (b[p] << 8) | b[p + 1];
  const u32 = (b, p) => ((b[p] << 24) >>> 0) + ((b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]);
  const u64 = (b, p) => u32(b, p) * 4294967296 + u32(b, p + 4);
  const le16 = (b, p) => b[p] | (b[p + 1] << 8);
  const le32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)) + (b[p + 3] << 24 >>> 0);

  /** Which container the bytes are: 'webm', 'ogg', 'mp4', 'wav' or ''. */
  function sniff(b) {
    if (b.length < 12) return '';
    if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return 'webm';
    if (ascii(b, 0, 4) === 'OggS') return 'ogg';
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'wav';
    if (['ftyp', 'moov', 'moof', 'styp', 'free', 'mdat'].includes(ascii(b, 4, 4))) return 'mp4';
    return '';
  }

  /** How long one Opus packet plays, in microseconds (from its first byte, RFC 6716 §3.1). */
  function opusDuration(pkt) {
    if (!pkt || !pkt.length) return 0;
    const toc = pkt[0], config = toc >> 3;
    const ms = config < 12 ? [10, 20, 40, 60][config & 3] : config < 16 ? [10, 20][config & 1] : [2.5, 5, 10, 20][config & 3];
    const c = toc & 3, frames = c === 0 ? 1 : c < 3 ? 2 : (pkt[1] || 0) & 0x3F;
    return ms * frames * 1000;
  }

  /* ------------------------------------------------------------------ WebM / Matroska */
  // EBML numbers: the first byte says how many bytes follow. IDs keep their length marker; sizes do not.
  function vint(b, p, isId) {
    const first = b[p];
    if (first === undefined || first === 0) return null;
    let len = 1, mask = 0x80;
    while (!(first & mask)) { len++; mask >>= 1; }
    if (p + len > b.length) return null;
    let v = isId ? first : first & (mask - 1), ones = (first & (mask - 1)) === mask - 1;
    for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xFF) ones = false; }
    return { v, len, unknown: !isId && ones };
  }
  const uint = (b, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; };
  // Elements whose content is read as more elements. Live recordings give Segment and Cluster an unknown size,
  // which this flat reading handles: it simply goes on into the children.
  const MASTER = new Set([0x18538067, 0x1F43B675, 0x1654AE6B, 0xAE, 0xE1, 0x1549A966, 0xA0]);
  const WEBM_CODECS = { A_OPUS: 'opus', A_VORBIS: 'vorbis' };

  /** Frames of a laced block: [[offset, length], ...] (Matroska lacing: none, Xiph, fixed or EBML). */
  function laceFrames(b, p, end, lacing) {
    if (!lacing) return [[p, end - p]];
    const count = b[p] + 1; p++;
    const sizes = [];
    if (lacing === 1) {   // Xiph
      for (let i = 0; i < count - 1; i++) { let s = 0, x; do { x = b[p++]; s += x; } while (x === 255 && p < end); sizes.push(s); }
    } else if (lacing === 3) {   // EBML: first size, then signed differences
      let r = vint(b, p, false); if (!r) return []; let s = r.v; p += r.len; sizes.push(s);
      for (let i = 1; i < count - 1; i++) { r = vint(b, p, false); if (!r) return []; s += r.v - (2 ** (7 * r.len - 1) - 1); p += r.len; sizes.push(s); }
    } else {   // fixed
      const each = Math.floor((end - p) / count);
      for (let i = 0; i < count - 1; i++) sizes.push(each);
    }
    const out = [];
    for (const s of sizes) { out.push([p, s]); p += s; }
    out.push([p, end - p]);
    return out.filter(([, n]) => n > 0 && n <= end);
  }

  function openWebm(b) {
    const tracks = []; let track = null, scale = 1000000, clusterTc = 0;
    const off = [], len = [], ts = [];
    let p = 0;
    while (p < b.length) {
      const id = vint(b, p, true); if (!id) break;
      const sz = vint(b, p + id.len, false); if (!sz) break;
      const start = p + id.len + sz.len;
      if (MASTER.has(id.v)) {
        if (id.v === 0xAE) { track = { number: 0, codec: '', priv: null, rate: 48000, channels: 1 }; tracks.push(track); }
        p = start; continue;
      }
      if (sz.unknown) break;
      const end = Math.min(b.length, start + sz.v);
      switch (id.v) {
        case 0x2AD7B1: scale = uint(b, start, end - start) || scale; break;   // TimecodeScale (ns per tick)
        case 0xE7: clusterTc = uint(b, start, end - start); break;           // Cluster Timecode
        case 0xD7: if (track) track.number = uint(b, start, end - start); break;
        case 0x86: if (track) track.codec = ascii(b, start, end - start).replace(/\0+$/, ''); break;
        case 0x63A2: if (track) track.priv = b.slice(start, end); break;
        case 0x9F: if (track) track.channels = uint(b, start, end - start) || 1; break;
        case 0xB5: if (track) { const dv = new DataView(b.buffer, b.byteOffset + start, end - start); track.rate = Math.round(end - start === 4 ? dv.getFloat32(0) : dv.getFloat64(0)); } break;
        case 0xA3: case 0xA1: {   // SimpleBlock, Block
          const audio = tracks.find((t) => WEBM_CODECS[t.codec]);
          const tn = vint(b, start, false);
          if (audio && tn && tn.v === audio.number) {
            const q = start + tn.len, rel = (b[q] << 24 >> 16) | b[q + 1], lacing = (b[q + 2] >> 1) & 3;
            const t0 = ((clusterTc + rel) * scale) / 1000;
            let t = t0;
            for (const [o, n] of laceFrames(b, q + 3, end, lacing)) { off.push(o); len.push(n); ts.push(t); t += audio.codec === 'A_OPUS' ? opusDuration(b.subarray(o, o + 2)) : 0; }
          }
          break;
        }
        default: break;
      }
      p = end;
    }
    const a = tracks.find((t) => WEBM_CODECS[t.codec]);
    if (!a || !off.length) return null;
    return encoded({ codec: WEBM_CODECS[a.codec], sampleRate: a.rate, numberOfChannels: a.channels, description: a.priv || undefined }, b, off, len, ts);
  }

  /* ------------------------------------------------------------------ Ogg (Opus) */
  function openOgg(b) {
    const packets = []; let cur = [], serial = null;
    for (let p = 0; p + 27 <= b.length && ascii(b, p, 4) === 'OggS';) {
      const sn = le32(b, p + 14), nseg = b[p + 26], table = p + 27;
      let q = table + nseg;
      if (serial === null) serial = sn;
      for (let i = 0; i < nseg; i++) {
        const n = b[table + i];
        if (sn === serial) cur.push(b.subarray(q, q + n));
        q += n;
        if (n < 255 && sn === serial) { packets.push(cur); cur = []; }
      }
      p = q;
    }
    const join = (parts) => { if (parts.length === 1) return parts[0]; const n = parts.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let k = 0; for (const x of parts) { o.set(x, k); k += x.length; } return o; };
    if (packets.length < 3) return null;
    const head = join(packets[0]);
    if (ascii(head, 0, 8) !== 'OpusHead') return null;
    const frames = packets.slice(2).map(join).filter((x) => x.length);
    let t = 0; const ts = frames.map((f) => { const x = t; t += opusDuration(f); return x; });
    return { kind: 'encoded', config: { codec: 'opus', sampleRate: 48000, numberOfChannels: head[9] || 1, description: head }, count: frames.length, frame: (i) => ({ data: frames[i], timestamp: Math.round(ts[i]), duration: Math.round(opusDuration(frames[i])) }) };
  }

  /* ------------------------------------------------------------------ MP4 (AAC), plain and fragmented */
  function boxes(b, start, end) {
    const out = [];
    for (let p = start; p + 8 <= end;) {
      let size = u32(b, p), head = 8; const type = ascii(b, p + 4, 4);
      if (size === 1) { size = u64(b, p + 8); head = 16; } else if (size === 0) size = end - p;
      if (size < head || p + size > end) break;
      out.push({ type, start: p, data: p + head, end: p + size });
      p += size;
    }
    return out;
  }
  const child = (b, box, type) => boxes(b, box.data, box.end).find((x) => x.type === type);
  const path = (b, box, ...types) => types.reduce((x, t) => x && child(b, x, t), box);
  // MPEG-4 descriptors: a tag, then a length in 1 to 4 bytes of 7 bits each
  function descriptor(b, p) {
    const tag = b[p]; let n = 0, i = 1, x;
    do { x = b[p + i]; n = (n << 7) | (x & 0x7F); i++; } while (x & 0x80 && i < 5);
    return { tag, data: p + i, end: p + i + n };
  }
  function aacConfig(b, esds) {
    let d = descriptor(b, esds.data + 4);
    if (d.tag !== 3) return null;
    let p = d.data + 2; const flags = b[p++];
    if (flags & 0x80) p += 2; if (flags & 0x40) p += 1 + b[p]; if (flags & 0x20) p += 2;
    d = descriptor(b, p); if (d.tag !== 4) return null;
    const oti = b[d.data];
    const dsi = descriptor(b, d.data + 13); if (dsi.tag !== 5) return null;
    const asc = b.slice(dsi.data, dsi.end);
    let aot = asc[0] >> 3; if (aot === 31) aot = 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5));
    return { codec: oti === 0x40 ? `mp4a.40.${aot}` : `mp4a.${oti.toString(16)}`, description: asc };
  }
  function openMp4(b) {
    const top = boxes(b, 0, b.length);
    const moov = top.find((x) => x.type === 'moov'); if (!moov) return null;
    const trak = boxes(b, moov.data, moov.end).filter((x) => x.type === 'trak').find((t) => { const h = path(b, t, 'mdia', 'hdlr'); return h && ascii(b, h.data + 8, 4) === 'soun'; });
    if (!trak) return null;
    const tkhd = child(b, trak, 'tkhd'), trackId = tkhd ? u32(b, tkhd.data + (b[tkhd.data] === 1 ? 20 : 12)) : 1;
    const mdhd = path(b, trak, 'mdia', 'mdhd'), timescale = mdhd ? u32(b, mdhd.data + (b[mdhd.data] === 1 ? 20 : 12)) : 1000;
    const stbl = path(b, trak, 'mdia', 'minf', 'stbl'); if (!stbl) return null;
    const stsd = child(b, stbl, 'stsd'); if (!stsd) return null;
    const entry = boxes(b, stsd.data + 8, stsd.end)[0]; if (!entry || entry.type !== 'mp4a') return null;
    const ver = u16(b, entry.data + 8), channels = u16(b, entry.data + 16) || 1, rate = u16(b, entry.data + 24) || timescale;
    const esdsAt = entry.data + 28 + (ver === 1 ? 16 : ver === 2 ? 36 : 0);
    const esds = boxes(b, esdsAt, entry.end).find((x) => x.type === 'esds'); if (!esds) return null;
    const cfg = aacConfig(b, esds); if (!cfg) return null;
    const off = [], len = [], ts = [];
    // plain file: sample tables
    const stsz = child(b, stbl, 'stsz'), stsc = child(b, stbl, 'stsc'), stco = child(b, stbl, 'stco') || child(b, stbl, 'co64'), stts = child(b, stbl, 'stts');
    const count = stsz ? u32(b, stsz.data + 8) : 0;
    if (count && stsc && stco) {
      const fixed = u32(b, stsz.data + 4), size = (i) => fixed || u32(b, stsz.data + 12 + i * 4);
      const big = stco.type === 'co64', chunks = u32(b, stco.data + 4), chunkOff = (i) => (big ? u64(b, stco.data + 8 + i * 8) : u32(b, stco.data + 8 + i * 4));
      const runs = []; for (let i = 0, n = u32(b, stsc.data + 4); i < n; i++) runs.push([u32(b, stsc.data + 8 + i * 12) - 1, u32(b, stsc.data + 12 + i * 12)]);
      const deltas = []; if (stts) for (let i = 0, n = u32(b, stts.data + 4); i < n; i++) deltas.push([u32(b, stts.data + 8 + i * 8), u32(b, stts.data + 12 + i * 8)]);
      let s = 0, t = 0, di = 0, dn = 0;
      for (let c = 0; c < chunks && s < count; c++) {
        let per = 0; for (const [first, n] of runs) if (c >= first) per = n;
        let o = chunkOff(c);
        for (let k = 0; k < per && s < count; k++, s++) {
          const n = size(s); off.push(o); len.push(n); ts.push((t / timescale) * 1e6); o += n;
          const d = deltas[di]; t += d ? d[1] : 1024; if (d && ++dn >= d[0]) { di++; dn = 0; }
        }
      }
    }
    // fragmented file (MediaRecorder): moof boxes with their own runs
    const trex = boxes(b, (child(b, moov, 'mvex') || { data: 0, end: 0 }).data, (child(b, moov, 'mvex') || { end: 0 }).end).find((x) => x.type === 'trex' && u32(b, x.data + 4) === trackId);
    const defDur = trex ? u32(b, trex.data + 12) : 1024, defSize = trex ? u32(b, trex.data + 16) : 0;
    let t = ts.length ? ts[ts.length - 1] * timescale / 1e6 + defDur : 0;
    for (const moof of top.filter((x) => x.type === 'moof')) {
      for (const traf of boxes(b, moof.data, moof.end).filter((x) => x.type === 'traf')) {
        const tfhd = child(b, traf, 'tfhd'); if (!tfhd || u32(b, tfhd.data + 4) !== trackId) continue;
        const ff = u32(b, tfhd.data) & 0xFFFFFF; let q = tfhd.data + 8;
        let base = moof.start; if (ff & 1) { base = u64(b, q); q += 8; } if (ff & 2) q += 4;
        let dur = defDur, size = defSize; if (ff & 8) { dur = u32(b, q); q += 4; } if (ff & 0x10) { size = u32(b, q); q += 4; }
        const tfdt = child(b, traf, 'tfdt'); if (tfdt) t = b[tfdt.data] === 1 ? u64(b, tfdt.data + 4) : u32(b, tfdt.data + 4);
        for (const trun of boxes(b, traf.data, traf.end).filter((x) => x.type === 'trun')) {
          const rf = u32(b, trun.data) & 0xFFFFFF, n = u32(b, trun.data + 4); let r = trun.data + 8;
          let o = base; if (rf & 1) { o = base + (u32(b, r) | 0); r += 4; } if (rf & 4) r += 4;
          for (let i = 0; i < n; i++) {
            let d = dur, sz = size;
            if (rf & 0x100) { d = u32(b, r); r += 4; } if (rf & 0x200) { sz = u32(b, r); r += 4; } if (rf & 0x400) r += 4; if (rf & 0x800) r += 4;
            if (o + sz > b.length) break;
            off.push(o); len.push(sz); ts.push((t / timescale) * 1e6); o += sz; t += d;
          }
        }
      }
    }
    if (!off.length) return null;
    return encoded({ codec: cfg.codec, sampleRate: rate, numberOfChannels: channels, description: cfg.description }, b, off, len, ts);
  }

  /* ------------------------------------------------------------------ WAV (PCM, already decoded) */
  function openWav(b) {
    let fmt = null, data = null;
    for (let p = 12; p + 8 <= b.length;) {
      const id = ascii(b, p, 4), n = le32(b, p + 4);
      if (id === 'fmt ') fmt = { tag: le16(b, p + 8), channels: le16(b, p + 10), rate: le32(b, p + 12), bits: le16(b, p + 22), sub: n >= 40 ? le16(b, p + 32) : 0 };
      else if (id === 'data') { data = { start: p + 8, end: Math.min(b.length, p + 8 + n) }; break; }
      p += 8 + n + (n & 1);
    }
    if (!fmt || !data) return null;
    const tag = fmt.tag === 0xFFFE ? fmt.sub : fmt.tag, bytes = fmt.bits / 8, ch = fmt.channels || 1;
    if (!((tag === 1 && [8, 16, 24, 32].includes(fmt.bits)) || (tag === 3 && fmt.bits === 32))) return null;
    const frameBytes = bytes * ch, frames = Math.floor((data.end - data.start) / frameBytes);
    const dv = new DataView(b.buffer, b.byteOffset);
    const sample = (o) => (tag === 3 ? dv.getFloat32(o, true) : bytes === 2 ? dv.getInt16(o, true) / 32768 : bytes === 1 ? (b[o] - 128) / 128
      : bytes === 3 ? ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) << 8 >> 8) / 8388608 : dv.getInt32(o, true) / 2147483648);
    return {
      kind: 'pcm', sampleRate: fmt.rate, channels: ch, frames,
      /** frames [from, from + count) mixed to mono */
      read(from, count) {
        const n = Math.max(0, Math.min(count, frames - from)), out = new Float32Array(n);
        for (let i = 0; i < n; i++) { let s = 0, o = data.start + (from + i) * frameBytes; for (let c = 0; c < ch; c++, o += bytes) s += sample(o); out[i] = s / ch; }
        return out;
      },
    };
  }

  function encoded(config, b, off, len, ts) {
    return { kind: 'encoded', config, count: off.length, frame: (i) => ({ data: b.subarray(off[i], off[i] + len[i]), timestamp: Math.round(ts[i] || 0), duration: Math.round(((ts[i + 1] ?? ts[i]) - ts[i]) || 0) }) };
  }

  /** The audio track of a file, or null when this format is not read here. */
  function open(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try {
      switch (sniff(b)) {
        case 'webm': return openWebm(b);
        case 'ogg': return openOgg(b);
        case 'mp4': return openMp4(b);
        case 'wav': return openWav(b);
        default: return null;
      }
    } catch { return null; }
  }

  /* ------------------------------------------------------------------ resampling */
  /**
   * A streaming resampler (windowed sinc, low-passed below the new Nyquist frequency, so nothing above 8 kHz folds
   * back into speech). push(samples) returns what is ready; end() returns the rest.
   */
  function makeResampler(inRate, outRate, { taps = 16, phases = 256 } = {}) {
    const step = inRate / outRate, fc = Math.min(1, outRate / inRate) * 0.92;
    const half = Math.ceil(taps / fc), width = 2 * half;
    // table[p * width + j]: weight of input (floor(pos) - half + 1 + j) when pos has fraction p / phases
    const table = new Float32Array((phases + 1) * width);
    for (let p = 0; p <= phases; p++) {
      const frac = p / phases; let sum = 0;
      for (let j = 0; j < width; j++) {
        const d = frac - (j - half + 1), x = fc * d;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        const w = Math.abs(d) >= half ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / half);
        table[p * width + j] = fc * sinc * w; sum += fc * sinc * w;
      }
      for (let j = 0; j < width; j++) table[p * width + j] /= sum || 1;   // unity gain for speech levels
    }
    let hist = new Float32Array(half), pos = half;   // silence before the first sample, which is at index half
    function run(x) {
      const buf = new Float32Array(hist.length + x.length); buf.set(hist); buf.set(x, hist.length);
      const out = new Float32Array(Math.max(0, Math.ceil((buf.length - half - pos) / step) + 1));
      let n = 0;
      while (pos + half < buf.length) {
        const c = Math.floor(pos), row = Math.round((pos - c) * phases) * width, k0 = c - half + 1;
        let s = 0; for (let j = 0; j < width; j++) s += buf[k0 + j] * table[row + j];
        out[n++] = s; pos += step;
      }
      const drop = Math.max(0, Math.floor(pos) - half);
      hist = buf.slice(drop); pos -= drop;
      return out.subarray(0, n);
    }
    return { push: run, end: () => run(new Float32Array(half + 1)) };
  }

  return { sniff, open, opusDuration, makeResampler };
});
