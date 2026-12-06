/* PaperDesk AI helpers that need no browser APIs (tested in Node): reading model output, charts as SVG, sketches and
   diagrams as ink strokes, 3D scene specs, finding pauses in audio for transcription, and cloud model formats.
   Each topic is its own file (ai-render-*.js, loaded before this one); this file joins them into PDAIRender. */
(function (root) {
  'use strict';
  const PARTS = ['text', 'chart', 'ink', 'scene', 'audio', 'cloud'];
  if (typeof module === 'object' && module.exports) { module.exports = Object.assign({}, ...PARTS.map((p) => require(`./ai-render-${p}.js`))); return; }
  const got = root.PDAIRenderParts || {};
  root.PDAIRender = Object.assign({}, ...PARTS.map((p) => got[p] || {}));
})(typeof self !== 'undefined' ? self : this);
