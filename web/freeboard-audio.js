/* PaperDesk Freeboard: audio: playing memos and files, recording, the reminder chime.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, $$, clamp, save, findNote, renderAll, toast
  } = App;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    playAlarmChime: { get: () => playAlarmChime },
    togglePlayMedia: { get: () => togglePlayMedia },
    toggleVoiceRecording: { get: () => toggleVoiceRecording },
  });

  /* ------------------------------------------------------------------
     2. Audio: playback of recorded memos and files, recording with MediaRecorder, the reminder chime
     ------------------------------------------------------------------ */
  const audioPlayers = new Map(); // noteId -> HTMLAudioElement
  const activeRecorders = new Map(); // noteId -> { recorder, stream, timer, chunks, startTime, live }
  let audioCtx = null;

  function getAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playSynthNote(freq = 440, dur = 0.25, type = 'sine', gainVal = 0.08) {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      gain.gain.setValueAtTime(gainVal, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch { /* ignore audio errors */ }
  }

  function playAlarmChime() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      setTimeout(() => playSynthNote(f, 0.32, 'triangle', 0.14), idx * 140);
    });
  }

  function formatDurationSec(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function togglePlayMedia(note, seekRatio = null) {
    if (!note) return;
    // Videos play in their own element on the card (it is kept across redraws, so playback is not interrupted).
    if (note.type === 'video') {
      const id = CSS.escape(note.id);
      const v = document.querySelector(`[data-vnote="${id}"] video`) || document.querySelector(`.note[data-id="${id}"] video`);
      if (!v) { toast('This video is not stored on this device, so it cannot be played.'); return; }
      const btn = v.parentElement?.querySelector('[data-play]');
      v.controls = true;
      v.onplay = () => { if (btn) btn.hidden = true; };
      v.onpause = v.onended = () => { if (btn) btn.hidden = false; };
      if (v.paused) v.play().catch(() => toast('The video could not be played')); else v.pause();
      return;
    }
    const src = note.meta?.dataUrl || note.meta?.audioDataUrl || (note.url && /^(blob:|data:|https?:)/i.test(note.url) ? note.url : '');
    if (src && (note.type === 'voice' || note.type === 'audio')) {
      let el = audioPlayers.get(note.id);
      if (!el || el.src !== src) {
        el?.pause();
        el = new Audio(src);
        audioPlayers.set(note.id, el);
        el.addEventListener('timeupdate', () => {
          if (el.duration && isFinite(el.duration)) {
            note.progress = el.currentTime / el.duration;
            note.meta.elapsed = formatDurationSec(el.currentTime);
            note.meta.duration = formatDurationSec(el.duration);
            updateNotePlayerDom(note);
          }
        });
        el.addEventListener('ended', () => {
          note.playing = false;
          note.progress = 0;
          note.meta.elapsed = '00:00';
          renderAll();
        });
      }
      if (seekRatio !== null) {
        if (el.duration && isFinite(el.duration)) el.currentTime = clamp(seekRatio, 0, 1) * el.duration;
        note.progress = clamp(seekRatio, 0, 1);
        if (!note.playing) { note.playing = true; el.play().catch(() => {}); }
        renderAll();
        return;
      }
      if (note.playing) {
        el.pause();
        note.playing = false;
      } else {
        note.playing = true;
        el.play().catch(() => {});
      }
      renderAll();
      return;
    }

    // No recorded audio to play (an empty voice note, or a file kept only by name): say so instead of pretending.
    note.playing = false;
    toast(note.type === 'voice' ? 'This voice memo has no recording yet. Press Rec to record.' : 'This file is not stored on this device, so it cannot be played.');
  }

  function updateNotePlayerDom(note) {
    const card = $(`.note[data-id="${note.id}"]`);
    if (card) {
      const bars = $$('.pd-wave-scrub i', card);
      const played = Math.round(bars.length * (note.progress || 0));
      bars.forEach((b, i) => b.classList.toggle('on', i < played));
      const tl = $('.pd-time-lbl', card);
      if (tl) tl.textContent = `${note.meta?.elapsed || '00:00'} / ${note.meta?.duration || '00:30'}`;
    }
  }

  async function toggleVoiceRecording(note) {
    if (!note) return;
    // Callbacks below run later: they look the note up again, because undo or a sync replaces note objects.
    const cur = () => findNote(note.id);
    if (activeRecorders.has(note.id)) {
      const rec = activeRecorders.get(note.id);
      clearInterval(rec.timer);
      try { rec.live?.stop(); } catch {}
      try { rec.recorder?.stop(); } catch {}
      try { rec.stream?.getTracks().forEach((t) => t.stop()); } catch {}
      activeRecorders.delete(note.id);
      if (cur()) cur().recording = false;
      renderAll();
      toast('Voice memo saved to note');
      return;
    }

    // Try real microphone recording via MediaRecorder
    if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const recorder = new MediaRecorder(stream);
        const startTime = Date.now();
        note.recording = true;
        note.playing = false;
        note.meta = note.meta || {};
        note.meta.duration = '00:00';

        // Live transcript with Whisper on this device, when the speech model is set up.
        // (The browser's own speech recognition is not used: in Chrome it sends the audio to Google.)
        const live = window.PaperDeskAI?.startLive?.(note, stream) || null;
        recorder.ondataavailable = (ev) => { if (ev.data?.size > 0) chunks.push(ev.data); };
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const reader = new FileReader();
          reader.onload = () => {
            const target = cur();
            if (!target) { toast('The note was removed while recording, so the memo was not kept'); return; }
            target.meta = target.meta || {};
            target.meta.audioDataUrl = reader.result;
            if (!target.body || target.body === 'Recording voice memo…') {
              target.body = `Recorded voice memo (${target.meta.duration || note.meta.duration})`;
            }
            save();
            renderAll();
          };
          reader.readAsDataURL(blob);
        };

        recorder.start(200);
        const timer = setInterval(() => {
          const n = cur();
          if (!n) {   // the note was deleted: stop listening
            clearInterval(timer); activeRecorders.delete(note.id);
            try { recorder.stop(); } catch {}
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const sec = Math.floor((Date.now() - startTime) / 1000);
          n.meta.duration = formatDurationSec(sec);
          n.meta.elapsed = n.meta.duration;
          n.progress = (sec % 20) / 20;
          updateNotePlayerDom(n);
        }, 300);

        activeRecorders.set(note.id, { recorder, stream, timer, chunks, startTime, live });
        if (!note.body || note.body === 'Transcript will appear here.') note.body = 'Recording voice memo…';
        renderAll();
        toast('Recording microphone… Click Stop when finished');
        return;
      } catch {
        note.recording = false;
        toast('Could not use the microphone. Allow microphone access for this site and try again.');
        return;
      }
    }
    toast('This browser cannot record audio.');
  }
})();
