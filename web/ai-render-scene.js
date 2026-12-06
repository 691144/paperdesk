/* PaperDesk AI helpers, part "scene": 3D concept scenes: specs and templates.
   No browser APIs (tested in Node). ai-render.js joins the parts into PDAIRender. */
(function (root, factory) {
  // dep(part): another part's helpers (in Node through require, in the browser the part loaded before this one)
  if (typeof module === 'object' && module.exports) module.exports = factory((p) => require(`./ai-render-${p}.js`));
  else (root.PDAIRenderParts = root.PDAIRenderParts || {}).scene = factory((p) => root.PDAIRenderParts[p]);
})(typeof self !== 'undefined' ? self : this, function (dep) {
  'use strict';
  const { num } = dep('chart');
  const { colorOf } = dep('ink');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ------------------------------------------------------------ 3D concept scenes */
  const PRIMS = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'plane', 'pyramid'];
  const PRIM_ALIAS = { cube: 'box', cuboid: 'box', block: 'box', ball: 'sphere', globe: 'sphere', tube: 'cylinder', pipe: 'cylinder', disc: 'cylinder', disk: 'cylinder', ring: 'torus', donut: 'torus', pill: 'capsule', floor: 'plane', ground: 'plane' };
  const PALETTE3D = ['#C9A27E', '#6F8FAF', '#B8B8B8', '#7FA36B', '#D9734E', '#E8D6B0', '#8B6F5A', '#4F6D8F'];
  function vec3(v, d) {
    if (Array.isArray(v)) return [0, 1, 2].map((i) => (Number.isFinite(num(v[i])) && v[i] != null ? num(v[i]) : d[i]));
    if (v && typeof v === 'object') return [num(v.x ?? d[0]), num(v.y ?? d[1]), num(v.z ?? d[2])];
    if (v != null && Number.isFinite(num(v))) return [num(v), num(v), num(v)];
    return d.slice();
  }
  function normalizeScene(spec, { maxCopies = 4 } = {}) {
    spec = spec && typeof spec === 'object' ? spec : {};
    const list = Array.isArray(spec.parts) ? spec.parts : Array.isArray(spec.objects) ? spec.objects : Array.isArray(spec.shapes) ? spec.shapes : [];
    // Small models sometimes repeat one part over and over: keep at most 4 copies of any part.
    const copies = new Map();
    const kept = list.filter((p) => {
      if (!p || typeof p !== 'object') return false;
      const k = JSON.stringify([p.shape || p.type, p.size, p.color, p.rotation]);
      copies.set(k, (copies.get(k) || 0) + 1);
      return copies.get(k) <= maxCopies;
    });
    const parts = kept.slice(0, 80).map((p, i) => {
      const k = String(p.shape || p.type || p.kind || 'box').toLowerCase();
      const shape = PRIMS.includes(k) ? k : PRIM_ALIAS[k] || 'box';
      const size = vec3(p.size ?? p.scale ?? p.dimensions, [1, 1, 1]).map((v) => clamp(Math.abs(v) || 1, 0.02, 40));
      if (p.radius != null && shape !== 'box') size[0] = size[2] = clamp(num(p.radius) * 2, 0.02, 40);
      if (p.height != null && shape !== 'sphere') size[1] = clamp(num(p.height), 0.02, 40);
      return {
        name: String(p.name || p.label || `${shape} ${i + 1}`).slice(0, 40), shape, size,
        position: vec3(p.position ?? p.pos ?? p.at, [0, 0, 0]).map((v) => clamp(v, -60, 60)),
        rotation: vec3(p.rotation ?? p.rot, [0, 0, 0]).map((v) => clamp(v, -720, 720)),
        color: colorOf(p.color, '') || (/^#[0-9a-f]{3}$/i.test(p.color || '') ? p.color : PALETTE3D[i % PALETTE3D.length]),
        metal: clamp(num(p.metalness ?? p.metal ?? 0), 0, 1), rough: clamp(num(p.roughness ?? 0.6) || 0.6, 0.05, 1),
      };
    });
    return { title: String(spec.title || spec.name || '3D concept'), parts };
  }

  /* Ready-made concept models for common objects: instant, and better proportioned than a
     small language model's guess. Colours come from the words in the request (English or Greek). */
  // English colour words match whole words (with a few endings), so "covered" is not red;
  // Greek ones are word beginnings, so every ending matches (κόκκινο, κόκκινη...).
  // Requests are compared without accents and in lower case, so Greek in capitals works too.
  const COLOR_WORDS = [['red(dish)?', '#C0392B'], ['κοκκιν', '#C0392B', 1], ['blue', '#2E6DB4'], ['μπλε', '#2E6DB4', 1], ['green', '#3E8E41'], ['πρασιν', '#3E8E41', 1], ['yellow', '#E5B92B'], ['κιτριν', '#E5B92B', 1], ['black', '#2A2A2A'], ['μαυρ', '#2A2A2A', 1], ['white', '#F2F2F2'], ['λευκ', '#F2F2F2', 1], ['ασπρ', '#F2F2F2', 1], ['gr[ae]y', '#8A8A8A'], ['γκρι', '#8A8A8A', 1], ['orange', '#E07B2E'], ['πορτοκαλ', '#E07B2E', 1], ['purple', '#7B4FA6'], ['μωβ', '#7B4FA6', 1], ['pink', '#E58FB0'], ['ροζ', '#E58FB0', 1], ['brown', '#8B5A2B'], ['καφε', '#8B5A2B', 1], ['wood(en)?', '#A0703C'], ['ξυλ', '#A0703C', 1], ['silver', '#B8BCC2'], ['metal(lic)?', '#B8BCC2'], ['μεταλλ', '#B8BCC2', 1], ['gold(en)?', '#C9A227'], ['χρυσ', '#C9A227', 1]]
    .map(([w, hex, stem]) => [new RegExp(`(?<!\\p{L})${w}${stem ? '' : '(?!\\p{L})'}`, 'u'), hex]);
  const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const shade = (hex, k) => '#' + [1, 3, 5].map((i) => Math.round(clamp(parseInt(hex.slice(i, i + 2), 16) * (1 + k), 0, 255)).toString(16).padStart(2, '0')).join('');
  const P3 = (name, shape, size, position, color, rotation = [0, 0, 0]) => ({ name, shape, size, position, rotation, color });
  const corners = (x, z) => [[-x, -z], [x, -z], [-x, z], [x, z]];
  const TEMPLATES = [
    { re: /\bchair\b|\bstool\b|καρέκλ|σκαμπό/, title: 'Chair', make: (c = '#A0703C') => [
      ...corners(0.2, 0.2).map(([x, z]) => P3('leg', 'box', [0.05, 0.45, 0.05], [x, 0.225, z], shade(c, -0.25))),
      P3('seat', 'box', [0.48, 0.05, 0.48], [0, 0.47, 0], c), P3('back', 'box', [0.48, 0.5, 0.05], [0, 0.745, -0.215], c)] },
    { re: /\btable\b|\bdesk\b|τραπέζ|γραφεί/, title: 'Table', make: (c = '#A0703C') => [
      P3('top', 'box', [1.2, 0.05, 0.7], [0, 0.745, 0], c), ...corners(0.54, 0.29).map(([x, z]) => P3('leg', 'box', [0.06, 0.72, 0.06], [x, 0.36, z], shade(c, -0.25)))] },
    { re: /\blamp\b|λάμπα|φωτιστικ|πορτατίφ/, title: 'Desk lamp', make: (c = '#2E6DB4') => [
      P3('base', 'cylinder', [0.22, 0.03, 0.22], [0, 0.015, 0], shade(c, -0.3)), P3('stand', 'cylinder', [0.025, 0.38, 0.025], [0, 0.2, 0], '#B8BCC2'),
      P3('arm', 'cylinder', [0.025, 0.3, 0.025], [0.11, 0.48, 0], '#B8BCC2', [0, 0, -50]), P3('shade', 'cone', [0.2, 0.16, 0.2], [0.24, 0.52, 0], c, [0, 0, 150]),
      P3('bulb', 'sphere', [0.06, 0.06, 0.06], [0.215, 0.47, 0], '#FFE38A')] },
    { re: /\btree\b|δέντρ/, title: 'Tree', make: (c = '#3E8E41') => [
      P3('trunk', 'cylinder', [0.25, 1.2, 0.25], [0, 0.6, 0], '#7A4B26'), P3('crown', 'sphere', [1.2, 1.1, 1.2], [0, 1.6, 0], c),
      P3('crown', 'sphere', [0.8, 0.75, 0.8], [0.4, 1.35, 0.2], shade(c, 0.12)), P3('crown', 'sphere', [0.8, 0.75, 0.8], [-0.35, 1.4, -0.2], shade(c, -0.12))] },
    { re: /\bhouse\b|\bhome\b|σπίτι/, title: 'House', make: (c = '#E8D6B0') => [
      P3('walls', 'box', [2, 1.5, 1.6], [0, 0.75, 0], c), P3('roof', 'pyramid', [2.3, 1, 1.9], [0, 2, 0], '#B5432F'),
      P3('door', 'box', [0.4, 0.8, 0.05], [0, 0.4, 0.81], '#7A4B26'), P3('window', 'box', [0.4, 0.35, 0.05], [-0.6, 0.95, 0.81], '#9CC3E6'),
      P3('window', 'box', [0.4, 0.35, 0.05], [0.6, 0.95, 0.81], '#9CC3E6'), P3('chimney', 'box', [0.22, 0.6, 0.22], [0.55, 2.05, -0.3], '#8A8A8A')] },
    { re: /\bmug\b|\bcup\b|κούπα|φλιτζάν/, title: 'Mug', make: (c = '#F2F2F2') => [
      P3('body', 'cylinder', [0.09, 0.1, 0.09], [0, 0.05, 0], c), P3('coffee', 'cylinder', [0.08, 0.002, 0.08], [0, 0.09, 0], '#4A2C17'),
      P3('handle', 'torus', [0.06, 0.06, 0.012], [0.055, 0.052, 0], c)] },
    { re: /\bcar\b|αυτοκίνητ|αμάξι/, title: 'Car', make: (c = '#C0392B') => [
      P3('body', 'box', [1.8, 0.45, 0.85], [0, 0.45, 0], c), P3('cabin', 'box', [1, 0.4, 0.8], [-0.1, 0.87, 0], shade(c, 0.1)),
      P3('windscreen', 'box', [0.04, 0.32, 0.72], [0.41, 0.87, 0], '#9CC3E6'),
      ...corners(0.6, 0.45).map(([x, z]) => P3('wheel', 'cylinder', [0.4, 0.15, 0.4], [x, 0.2, z], '#2A2A2A', [90, 0, 0]))] },
    { re: /\bbook ?(shelf|case)\b|\bshel(f|ves)\b|βιβλιοθήκ|ράφι/, title: 'Bookshelf', make: (c = '#A0703C') => [
      P3('side', 'box', [0.03, 1.8, 0.3], [-0.4, 0.9, 0], c), P3('side', 'box', [0.03, 1.8, 0.3], [0.4, 0.9, 0], c), P3('back', 'box', [0.83, 1.8, 0.01], [0, 0.9, -0.145], shade(c, -0.2)),
      ...[0.015, 0.45, 0.9, 1.35, 1.785].map((y) => P3('shelf', 'box', [0.8, 0.03, 0.3], [0, y, 0], c)),
      P3('books', 'box', [0.3, 0.3, 0.22], [-0.2, 0.62, 0], '#2E6DB4'), P3('books', 'box', [0.25, 0.28, 0.22], [0.15, 1.06, 0], '#C0392B'), P3('books', 'box', [0.35, 0.3, 0.22], [0, 1.52, 0], '#3E8E41')] },
    { re: /\bbed\b|κρεβάτ/, title: 'Bed', make: (c = '#8B5A2B') => [
      P3('frame', 'box', [1.6, 0.3, 2.1], [0, 0.25, 0], c), P3('mattress', 'box', [1.5, 0.2, 2], [0, 0.5, 0], '#F2F2F2'),
      P3('headboard', 'box', [1.6, 0.8, 0.08], [0, 0.6, -1.04], c), P3('blanket', 'box', [1.52, 0.04, 1.2], [0, 0.61, 0.38], '#2E6DB4'),
      P3('pillow', 'box', [0.6, 0.12, 0.35], [-0.38, 0.66, -0.75], '#FFFFFF'), P3('pillow', 'box', [0.6, 0.12, 0.35], [0.38, 0.66, -0.75], '#FFFFFF')] },
    { re: /\brocket\b|πύραυλ/, title: 'Rocket', make: (c = '#C0392B') => [
      P3('body', 'cylinder', [0.4, 1.6, 0.4], [0, 0.9, 0], '#F2F2F2'), P3('nose', 'cone', [0.4, 0.5, 0.4], [0, 1.95, 0], c),
      P3('window', 'sphere', [0.15, 0.15, 0.15], [0, 1.3, 0.19], '#9CC3E6'),
      P3('fin', 'box', [0.05, 0.4, 0.35], [0.22, 0.3, 0], c), P3('fin', 'box', [0.05, 0.4, 0.35], [-0.22, 0.3, 0], c), P3('fin', 'box', [0.35, 0.4, 0.05], [0, 0.3, 0.22], c), P3('fin', 'box', [0.35, 0.4, 0.05], [0, 0.3, -0.22], c)] },
  ];
  /** A ready-made scene when the request is a short description of a common object, else null. */
  function sceneTemplate(q) {
    const s = plain(q);
    if (s.split(/\s+/).filter(Boolean).length > 12) return null;
    const t = TEMPLATES.find((x) => (x.plainRe ||= new RegExp(plain(x.re.source))).test(s));
    if (!t) return null;
    const col = COLOR_WORDS.find(([re]) => re.test(s))?.[1];
    return normalizeScene({ title: t.title, parts: col ? t.make(col) : t.make() }, { maxCopies: Infinity });
  }

  return { sceneTemplate, normalizeScene, PRIMS };
});
