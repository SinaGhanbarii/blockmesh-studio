(function () {
'use strict';
const $ = id => document.getElementById(id);
const cv = $('cv'), g = cv.getContext('2d');
const KEY = 'blockmesh-studio-project';
let m, tool = 'select', sel = null, view = { x: 0.5, y: 0.5, s: 300 };
let undo = [], redo = [], drag = null, pending = [], ringStart = null, mouse = null, clip = null, tab = 'shape', hover = false, report = { errors: [], warnings: [] };

const view3d = BMView3D($('cv3'), () => m, () => !report.errors.length);

/* ---------- state ---------- */
const snapshot = () => JSON.stringify(m);
function store() { try { localStorage.setItem(KEY, snapshot()); } catch (e) { /* storage unavailable */ } }
function remember(before) { undo.push(before); if (undo.length > 200) undo.shift(); redo = []; }
function commit(fn) {
  const before = snapshot();
  fn(); BM.sync(m);
  if (snapshot() !== before) remember(before);
  refresh();
}
function cleanSelection() {
  if (!sel) return;
  if (sel.type === 'block' && !m.blocks.some(b => b.id === sel.id)) sel = null;
  else if (sel.type === 'objects') { sel.ids = sel.ids.filter(id => m.blocks.some(b => b.id === id)); if (!sel.ids.length) sel = null; }
  else if (sel.type === 'point' && !m.points.some(p => p.id === sel.id)) sel = null;
  else if (sel.type === 'edge') { sel.keys = sel.keys.filter(k => m.edges[k]); if (!sel.keys.length) sel = null; }
}
function refresh() {
  cleanSelection();
  report = BM.validate(m);
  renderSide(); renderLegend(); draw(); store(); view3d.update();
  $('bUndo').disabled = !undo.length; $('bRedo').disabled = !redo.length;
  const e = report.errors.length, w = report.warnings.length;
  $('status').textContent = e ? `${e} error(s)` : w ? `Exportable, ${w} warning(s)` : 'Ready to export';
  $('status').style.color = e ? 'var(--bad)' : w ? 'var(--warn)' : '';
}
function replace(model, keepHistory) {
  if (keepHistory && m) remember(snapshot());
  m = model; sel = null; pending = []; ringStart = null; fit(); refresh();
}
function step(from, to) {
  if (!from.length) return;
  to.push(snapshot()); m = JSON.parse(from.pop()); pending = []; ringStart = null; refresh();
}

/* ---------- view ---------- */
const size = () => ({ w: cv.clientWidth, h: cv.clientHeight });
const toScreen = p => { const { w, h } = size(); return { x: w / 2 + (p.x - view.x) * view.s, y: h / 2 - (p.y - view.y) * view.s }; };
const toWorld = p => { const { w, h } = size(); return { x: view.x + (p.x - w / 2) / view.s, y: view.y - (p.y - h / 2) / view.s }; };
function fit() {
  const pts = m.blocks.length ? m.blocks.flatMap(b => BM.blockEdges(b).flatMap(([a, c]) => BM.samples(m, a, c, 16))) : [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const { w, h } = size();
  view = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: 0.82 * Math.min((w || 600) / ((x1 - x0) || 1), (h || 400) / ((y1 - y0) || 1)) };
}
function snapped(w) {
  const tol = 10 / view.s;
  let best = null, bd = tol;
  for (const p of m.points) {
    if (drag && drag.type === 'point' && p.id === drag.id) continue;
    const d = Math.hypot(p.x - w.x, p.y - w.y);
    if (d < bd) { bd = d; best = p; }
  }
  if (best) return { x: best.x, y: best.y };
  const s = parseFloat($('snap').value);
  const q = s > 0 ? { x: +(Math.round(w.x / s) * s).toPrecision(12), y: +(Math.round(w.y / s) * s).toPrecision(12) } : { x: w.x, y: w.y };
  if (m.mode === 'axi' && Math.abs(q.y) * view.s < 10) q.y = 0;
  return q;
}

/* ---------- drawing ---------- */
const PATCH_COLOURS = ['#1f77d0', '#d1495b', '#2a9d5c', '#8e5bd0', '#c77d08', '#0f93a8', '#b0478f', '#6b7a1f'];
const patchColour = name => PATCH_COLOURS[Math.max(0, m.patches.findIndex(p => p.name === name)) % PATCH_COLOURS.length];
const zoneColour = (z, a) => `hsla(${[30, 140, 275, 190, 340, 80][Math.max(0, Object.keys(m.zones).indexOf(z)) % 6]},65%,50%,${a})`;
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function path(pts, move) { pts.forEach((p, i) => { const s = toScreen(p); if (i === 0 && move) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y); }); }
function along(poly, t) { // point at arc-length fraction t
  const len = [0];
  for (let i = 1; i < poly.length; i++) len.push(len[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y));
  const d = t * len[len.length - 1];
  let i = 1; while (i < poly.length - 1 && len[i] < d) i++;
  const f = (d - len[i - 1]) / ((len[i] - len[i - 1]) || 1);
  return { x: poly[i - 1].x + (poly[i].x - poly[i - 1].x) * f, y: poly[i - 1].y + (poly[i].y - poly[i - 1].y) * f };
}
/* Interior grid lines. A preview only. */
function meshLines(b) {
  const rows = BM.blockGrid(m, b), nx = rows.length - 1, ny = rows[0].length - 1;
  const si = Math.max(1, Math.ceil(nx / 150)), sj = Math.max(1, Math.ceil(ny / 150));
  const seq = (n, s) => { const r = []; for (let i = 0; i < n; i += s) r.push(i); r.push(n); return r; };
  g.beginPath();
  for (const i of seq(nx, si)) path(rows[i], true);
  for (const j of seq(ny, sj)) path(rows.map(c => c[j]), true);
  g.stroke();
}
function draw() {
  const { w, h } = size(), r = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
  const C = { grid: css('--grid'), ink: css('--ink'), dim: css('--dim'), acc: css('--acc'), sel: css('--sel'), bad: css('--bad'), block: css('--block'), mesh: css('--mesh'), panel: css('--panel') };
  let gs = parseFloat($('snap').value) || 0.1;
  while (gs * view.s < 14) gs *= (String(gs.toExponential())[0] === '2' ? 2.5 : 2);
  while (gs * view.s > 120) gs /= 2;
  const lo = toWorld({ x: 0, y: h }), hi = toWorld({ x: w, y: 0 });
  g.strokeStyle = C.grid; g.lineWidth = 1; g.beginPath();
  for (let x = Math.ceil(lo.x / gs) * gs; x <= hi.x; x += gs) { const s = toScreen({ x, y: 0 }).x; g.moveTo(s, 0); g.lineTo(s, h); }
  for (let y = Math.ceil(lo.y / gs) * gs; y <= hi.y; y += gs) { const s = toScreen({ x: 0, y }).y; g.moveTo(0, s); g.lineTo(w, s); }
  g.stroke();
  const o = toScreen({ x: 0, y: 0 });
  g.strokeStyle = C.dim; g.setLineDash(m.mode === 'axi' ? [10, 4, 2, 4] : []); g.beginPath();
  g.moveTo(0, o.y); g.lineTo(w, o.y); if (m.mode !== 'axi') { g.moveTo(o.x, 0); g.lineTo(o.x, h); } g.stroke(); g.setLineDash([]);
  g.fillStyle = C.dim; g.font = '12px system-ui';
  g.fillText(m.mode === 'axi' ? 'axis (x)  ·  r upwards' : 'x →  y ↑', 8, 16);

  const bad = new Set(report.errors.map(e => e.ref && e.ref.block).filter(Boolean));
  m.blocks.forEach(b => {
    g.beginPath();
    BM.blockEdges(b).forEach(([a, c], i) => path(BM.samples(m, a, c, 48), i === 0));
    g.closePath();
    g.fillStyle = b.zone ? zoneColour(b.zone, 0.28) : C.block; g.fill();
    if (sel && ((sel.type === 'block' && sel.id === b.id) || (sel.type === 'objects' && sel.ids.includes(b.id)))) { g.fillStyle = C.block; g.fill(); g.fill(); }
    if (bad.has(b.id)) { g.strokeStyle = C.bad; g.lineWidth = 5; g.stroke(); }
    if ($('showMesh').checked && !bad.has(b.id)) { g.strokeStyle = C.mesh; g.lineWidth = 0.6; meshLines(b); }
  });

  const use = BM.edgeUse(m), ch = BM.chains(m);
  const selKeys = new Set(sel && sel.type === 'edge' ? sel.keys : []);
  const linked = new Set([...selKeys].flatMap(k => ch.members[ch.root[k]] || []));
  for (const [k, list] of use) {
    const [a, b] = BM.ends(k), pts = BM.samples(m, a, b, 64), outer = list.length === 1;
    g.beginPath(); path(pts, true);
    const own = m.boundary[k];
    g.strokeStyle = selKeys.has(k) ? C.sel : own ? patchColour(own) : C.ink; g.lineWidth = selKeys.has(k) || own ? 4 : outer ? 2 : 1; g.stroke();
    if (linked.has(k) && !selKeys.has(k)) { g.setLineDash([6, 4]); g.strokeStyle = C.sel; g.lineWidth = 3; g.stroke(); g.setLineDash([]); }
    if (m.baffles[k]) { g.beginPath(); path(pts, true); g.strokeStyle = C.bad; g.lineWidth = 4; g.stroke(); }
    const tag = m.boundary[k] || m.baffles[k];
    const mid = toScreen(along(pts, 0.5)), label = (tag ? tag + ' · ' : '') + m.edges[k].n;
    g.font = '12px system-ui'; const tw = g.measureText(label).width;
    const first = toScreen(pts[0]), last = toScreen(pts[pts.length - 1]);
    if (Math.hypot(last.x - first.x, last.y - first.y) < tw + 22 && !selKeys.has(k) && !linked.has(k)) continue; // no room: zoom in or select to see it
    g.fillStyle = C.panel; g.fillRect(mid.x - tw / 2 - 3, mid.y - 8, tw + 6, 16);
    g.fillStyle = m.boundary[k] ? patchColour(m.boundary[k]) : C.dim; g.textAlign = 'center'; g.fillText(label, mid.x, mid.y + 4); g.textAlign = 'left';
  }
  m.blocks.forEach((b, i) => {
    const c = toScreen(BM.centre(m, b, BM.pmap(m))), corners = b.v.map(id => toScreen(BM.pmap(m).get(id)));
    const span = Math.max(Math.abs(corners[2].x - corners[0].x), Math.abs(corners[2].y - corners[0].y), Math.abs(corners[3].x - corners[1].x), Math.abs(corners[3].y - corners[1].y));
    if (span < 44) return;
    g.fillStyle = C.acc; g.font = 'bold 13px system-ui'; g.textAlign = 'center'; const solid = BM.layered(m) ? (b.off || []).map(k => k + 1) : [];
    g.fillText('B' + i + (b.zone ? ' · ' + b.zone : '') + (solid.length ? ' · solid ' + solid.join(',') : ''), c.x, c.y + 4); g.textAlign = 'left';
  });
  if (sel && sel.type === 'objects') for (const k of BM.outlineKeys(m, sel.ids)) {
    const [a, b] = BM.ends(k); g.beginPath(); path(BM.samples(m, a, b, 64), true); g.strokeStyle = C.sel; g.lineWidth = 3; g.stroke();
  }
  const dot = (p, r, col) => { const s = toScreen(p); g.beginPath(); g.arc(s.x, s.y, r, 0, 7); g.fillStyle = col; g.fill(); };
  for (const p of m.points) dot(p, sel && sel.type === 'point' && sel.id === p.id ? 7 : 4, sel && sel.type === 'point' && sel.id === p.id ? C.sel : C.ink);
  if (selKeys.size === 1) { // arrow: direction in which this edge's grading is measured
    const [a, b] = BM.ends([...selKeys][0]), pts = BM.samples(m, a, b, 64);
    const p = toScreen(along(pts, 0.68)), q = toScreen(along(pts, 0.72)), t = Math.atan2(q.y - p.y, q.x - p.x);
    g.beginPath(); g.moveTo(q.x + 7 * Math.cos(t), q.y + 7 * Math.sin(t));
    for (const d of [2.5, -2.5]) g.lineTo(q.x + 9 * Math.cos(t + d), q.y + 9 * Math.sin(t + d));
    g.closePath(); g.fillStyle = C.sel; g.fill();
  }
  for (const k of selKeys) { const c = m.edges[k].curve; if (c) c.pts.forEach(p => { dot(p, 6, C.sel); dot(p, 2.5, C.panel); }); }

  for (const k of handles()) { g.fillStyle = C.panel; g.strokeStyle = C.sel; g.lineWidth = 2; g.fillRect(k.sx - 4, k.sy - 4, 8, 8); g.strokeRect(k.sx - 4, k.sy - 4, 8, 8); }

  // drawing previews
  g.strokeStyle = C.sel; g.lineWidth = 2; g.setLineDash([5, 4]);
  if (drag && drag.type === 'box') { const p = toScreen(drag.a), q = toScreen(drag.b); g.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y); }
  if (drag && drag.type === 'rect') { g.beginPath(); path([drag.a, { x: drag.b.x, y: drag.a.y }, drag.b, { x: drag.a.x, y: drag.b.y }, drag.a], true); g.stroke(); }
  if (drag && drag.type === 'circle' && drag.r > 0) { const c = toScreen(drag.a); g.beginPath(); g.arc(c.x, c.y, drag.r * view.s, 0, 2 * Math.PI); g.stroke(); }
  if (tool === 'ring' && ringStart) {
    const c = toScreen(ringStart.c), r = mouse ? radiusTo(ringStart.c, mouse) : 0;
    for (const rad of [ringStart.R, r < ringStart.R ? r : 0]) if (rad > 0) { g.beginPath(); g.arc(c.x, c.y, rad * view.s, 0, 2 * Math.PI); g.stroke(); }
  }
  if (drag && drag.type === 'extrude') { g.beginPath(); path(extrudeCorners(drag), true); g.closePath(); g.stroke(); }
  if (pending.length) { g.beginPath(); path(pending.concat(mouse ? [snapped(mouse)] : []), true); g.stroke(); }
  g.setLineDash([]);
  pending.forEach(p => dot(p, 4, C.sel));
  const hints = {
    select: 'Drag a shape to move it. Shift-click adds shapes, Shift-drag on empty space boxes them. Drag a corner to reshape. Drag empty space to pan.',
    rect: 'Drag from one corner to the opposite corner. Corners snap to existing vertices, which links blocks.',
    quad: `Click four corners in order (${pending.length}/4). Esc cancels.`,
    circle: `Drag from the centre outwards.${drag && drag.type === 'circle' ? ' Radius ' + drag.r : ''}`,
    ring: ringStart ? 'Now click inside the circle to set the hole size. Esc cancels.' : `Drag from the centre to set the outer radius.${drag && drag.ring ? ' Radius ' + drag.r : ''}`,
    triangle: `Click three corners (${pending.length}/3). Esc cancels.`,
    extrude: 'Drag an outer edge outwards to grow a neighbouring block.'
  };
  if (!$('wrap').classList.contains('three')) $('hint').textContent = hints[tool] + (mouse ? `   (${snapped(mouse).x}, ${snapped(mouse).y})` : '');
}

/* ---------- picking and pointer input ---------- */
function pick(s) {
  const P = BM.pmap(m), near = p => { const q = toScreen(p); return Math.hypot(q.x - s.x, q.y - s.y); };
  if (sel && sel.type === 'edge') for (const k of sel.keys) {
    const c = m.edges[k].curve;
    if (c) for (let i = 0; i < c.pts.length; i++) if (near(c.pts[i]) < 9) return { type: 'control', key: k, i };
  }
  for (const p of m.points) if (near(p) < 9) return { type: 'point', id: p.id };
  for (const k of Object.keys(m.edges)) {
    const [a, b] = BM.ends(k), pts = BM.samples(m, a, b, 48, P).map(toScreen);
    for (let i = 1; i < pts.length; i++) if (BM.segDist(s, pts[i - 1], pts[i]).d < 6) return { type: 'edge', key: k };
  }
  const w = toWorld(s);
  for (const b of m.blocks) if (BM.inside(w, BM.blockEdges(b).flatMap(([a, c]) => BM.samples(m, a, c, 24, P)))) return { type: 'block', id: b.id };
  return null;
}
function extrudeCorners(d) {
  const P = BM.pmap(m), A = P.get(d.a), B = P.get(d.b);
  const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy), nx = dy / l, ny = -dx / l; // outward normal
  let dist = (d.to.x - (A.x + B.x) / 2) * nx + (d.to.y - (A.y + B.y) / 2) * ny;
  const s = parseFloat($('snap').value); if (s > 0) dist = Math.round(dist / s) * s;
  dist = Math.max(0, dist);
  const shift = p => ({ x: +(p.x + nx * dist).toPrecision(12), y: +(p.y + ny * dist).toPrecision(12) });
  return [{ x: A.x, y: A.y }, shift(A), shift(B), { x: B.x, y: B.y }];
}
const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
function makeBlock(corners) {
  commit(() => {
    const ids = corners.map(p => BM.addPoint(m, p.x, p.y, 1e-6 / Math.max(1, view.s)));
    const b = BM.addBlock(m, ids);
    if (b) sel = { type: 'block', id: b.id };
  });
}
/* Drag a whole object. It follows the mouse however coarse the snap is: the offset settles on a snap step
   only when close to one, and a corner that comes near another corner jumps onto it. */
function moveObject(d, s) {
  if (!d.moved && Math.hypot(s.x - d.s.x, s.y - d.s.y) <= 3) return;
  if (!d.start) {
    const part = BM.objectPoints(m, d.ids);
    d.pointIds = part.ids; d.points = part.points; d.start = d.points.map(p => ({ x: p.x, y: p.y }));
  }
  d.moved = true;
  const step = parseFloat($('snap').value), fine = 10 ** Math.floor(Math.log10(4 / view.s));
  // prefer a whole number of snap steps (a circle keeps its alignment), then a first corner on the grid
  // (a shape that went off the grid can come back), else follow the mouse
  const settle = (from, v) => {
    if (step > 0) for (const near of [Math.round(v / step) * step, Math.round((from + v) / step) * step - from])
      if (Math.abs(near - v) * view.s <= 8) return near;
    return Math.round(v / fine) * fine;
  };
  let dx = settle(d.start[0].x, mouse.x - d.from.x), dy = settle(d.start[0].y, mouse.y - d.from.y);
  let best = 10 / view.s, magnet = null;
  const still = m.points.filter(q => !d.pointIds.has(q.id));
  d.points.forEach((p, i) => {
    if (p.id === undefined) return; // curve points are not corners
    for (const q of still) {
      const gap = Math.hypot(d.start[i].x + dx - q.x, d.start[i].y + dy - q.y);
      if (gap < best) { best = gap; magnet = { x: q.x - d.start[i].x, y: q.y - d.start[i].y }; }
    }
  });
  if (magnet) { dx = magnet.x; dy = magnet.y; }
  if (m.mode === 'axi') dy = Math.max(dy, -Math.min(...d.start.map(p => p.y))); // never below the axis
  d.points.forEach((p, i) => { p.x = +(d.start[i].x + dx).toPrecision(12); p.y = +(d.start[i].y + dy).toPrecision(12); });
  report = BM.validate(m);
}
/* After drawing one shape, go back to Select so that it can be dragged straight away. */
function drawn(keepTool) { if (!keepTool) setTool('select'); }

/* ---------- whole-object actions ---------- */
const selectedBlocks = () => !sel ? [] : sel.type === 'objects' ? sel.ids : sel.type === 'block' ? [sel.id] : [];
function toggleObject(id) {
  const part = BM.objectBlocks(m, [id]).map(b => b.id);
  const now = selectedBlocks().length ? BM.objectBlocks(m, selectedBlocks()).map(b => b.id) : [];
  const ids = now.includes(id) ? now.filter(i => !part.includes(i)) : now.concat(part);
  sel = ids.length ? { type: 'objects', ids } : null;
}
function copySelection() {
  if (!selectedBlocks().length) return false;
  clip = BM.copyObjects(m, selectedBlocks()); refresh(); return true;
}
/* Paste at the given place, or else to the right of the whole drawing, where it overlaps nothing. */
function paste(at) {
  if (!clip) return;
  const box = pts => ({ x0: Math.min(...pts.map(p => p.x)), x1: Math.max(...pts.map(p => p.x)), y0: Math.min(...pts.map(p => p.y)), y1: Math.max(...pts.map(p => p.y)) });
  const own = box(clip.points.concat(...Object.values(clip.edges).map(e => e.curve ? e.curve.pts : [])));
  const s = parseFloat($('snap').value), round = v => s > 0 ? Math.round(v / s) * s : v, gap = s > 0 ? s : 0.1 * (own.x1 - own.x0);
  let dx, dy = 0;
  if (at) { dx = round(at.x - (own.x0 + own.x1) / 2); dy = round(at.y - (own.y0 + own.y1) / 2); }
  else {
    const all = m.points.length ? box(m.points.concat(...Object.values(m.edges).map(e => e.curve ? e.curve.pts : []))) : own;
    dx = (s > 0 ? Math.ceil((all.x1 - own.x0 + gap) / s - 1e-9) * s : all.x1 - own.x0 + gap);
  }
  if (m.mode === 'axi') dy = Math.max(dy, -own.y0);
  commit(() => { sel = { type: 'objects', ids: BM.pasteObjects(m, clip, +dx.toPrecision(12), +dy.toPrecision(12)) }; });
}
function duplicate() {
  if (!selectedBlocks().length) return;
  copySelection(); paste(null);
}
const groupSelection = () => { if (selectedBlocks().length) commit(() => BM.group(m, selectedBlocks())); };
const ungroupSelection = () => { if (selectedBlocks().length) commit(() => BM.ungroup(m, selectedBlocks())); };
function deleteSelection() {
  if (sel && sel.type === 'block') commit(() => { BM.removeBlock(m, sel.id); });
  else if (sel && sel.type === 'objects') commit(() => { BM.removeBlocks(m, sel.ids); });
}
/* Which layers the selected blocks are solid in. */
function solidControls(ids) {
  if (!BM.layered(m)) return null;
  const z = BM.levels(m), list = m.blocks.filter(b => ids.includes(b.id));
  return el('div', {}, el('h3', {}, 'Solid (no cells) in'), ...m.layers.map((l, k) => {
    const box = el('input', { type: 'checkbox', checked: list.every(b => !BM.present(b, k)), onchange: e => commit(() => BM.setSolid(m, ids, k, e.target.checked)) });
    return el('label', { className: 'note', style: 'display:block' }, box, ` layer ${k + 1}  (z = ${+z[k].toPrecision(6)} to ${+z[k + 1].toPrecision(6)})`);
  }));
}
/* Layers along z, listed in the Case tab. */
function layerControls() {
  if (!BM.layered(m)) return el('div', {}, el('h3', {}, 'Layers along z'),
    el('p', { className: 'note' }, 'For a body inside a pipe or duct: split the length into layers, then mark blocks as solid in some of them.'),
    el('div', { className: 'actions' }, el('button', { id: 'bLayers', onclick: () => commit(() => { BM.addLayer(m); BM.addLayer(m); BM.addLayer(m); }) }, 'Split into 3 layers')));
  const field = (k, key, label, value) => numberInput(value, v => { m.layers[k][key] = key === 'nz' ? Math.max(1, Math.round(v)) : v; }, { title: label, 'aria-label': `Layer ${k + 1} ${label}` });
  return el('div', {}, el('h3', {}, 'Layers along z'),
    el('div', { className: 'layer note' }, el('span', {}, '#'), el('span', {}, 'length'), el('span', {}, 'cells'), el('span', {}, 'expansion'), el('span', {})),
    ...m.layers.map((l, k) => el('div', { className: 'layer' }, el('span', {}, String(k + 1)), field(k, 'h', 'length', l.h), field(k, 'nz', 'cells', l.nz), field(k, 'r', 'expansion', l.r),
      el('button', { title: 'Delete layer', onclick: () => commit(() => BM.removeLayer(m, k)) }, '×'))),
    el('div', { className: 'actions' }, el('button', { onclick: () => commit(() => BM.addLayer(m)) }, 'Add layer')),
    row('Solid surfaces patch', el('input', { value: m.obstacle, onchange: e => commit(() => { m.obstacle = e.target.value.trim(); }) })),
    el('p', { className: 'note' }, 'Select a block to make it solid in a layer (Shape tab). Expansion is the last cell divided by the first, along z.'));
}
/* Thickness of this shape alone (and of anything joined to it). */
function extrusionControls(ids) {
  const first = m.blocks.find(b => b.id === ids[0]), z = BM.extrusion(m, first);
  const own = m.blocks.some(b => ids.includes(b.id) && (b.z0 !== undefined || b.h !== undefined || b.nz !== undefined));
  const set = values => BM.setExtrusion(m, ids, values);
  return el('div', {}, el('h3', {}, 'Extrusion of this shape'),
    row(m.sideType === 'inout' ? 'Shape length' : 'Shape thickness', numberInput(z.h, v => set({ h: v }))),
    row('Start z', numberInput(z.z0, v => set({ z0: v }))),
    m.sideType === 'empty' ? el('p', { className: 'note' }, 'Cells in z: 1, because front and back are empty (2D). Change Front/back in the Case tab for more.')
      : row('Cells in z', numberInput(z.nz, v => set({ nz: Math.max(1, Math.round(v)) }), { min: 1, step: 1 })),
    own ? el('div', { className: 'actions' }, el('button', { onclick: () => commit(() => set({ z0: null, h: null, nz: null })) }, 'Use the case values')) : null);
}
/* Exact position and size, rotation and mirroring. */
function sizeControls() {
  const ids = selectedBlocks(), b = BM.bounds(m, ids), w = b.x1 - b.x0, h = b.y1 - b.y0, locked = BM.hasCurves(m, ids);
  const short = v => +v.toPrecision(8);
  const field = (label, value, apply) => row(label, numberInput(short(value), apply));
  const resize = (sx, sy) => BM.scaleObjects(m, ids, b.x0, b.y0, locked ? (sx !== 1 ? sx : sy) : sx, locked ? (sx !== 1 ? sx : sy) : sy);
  return el('div', {},
    field('Left x', b.x0, v => BM.transformObjects(m, ids, (x, y) => [x + v - b.x0, y])),
    field(m.mode === 'axi' ? 'Bottom r' : 'Bottom y', b.y0, v => BM.transformObjects(m, ids, (x, y) => [x, y + v - b.y0])),
    field('Width', w, v => resize(v / w, 1)), field('Height', h, v => resize(1, v / h)),
    locked ? el('p', { className: 'note' }, 'Curved shapes keep their proportions.') : null,
    field('Rotate by (°)', 0, v => { if (v) BM.rotateObjects(m, ids, v); }),
    el('div', { className: 'actions' },
      el('button', { onclick: () => commit(() => BM.rotateObjects(m, ids, 90)) }, 'Rotate 90°'),
      el('button', { onclick: () => commit(() => BM.mirrorObjects(m, ids, true)) }, 'Mirror ↔'),
      el('button', { onclick: () => commit(() => BM.mirrorObjects(m, ids, false)) }, 'Mirror ↕')),
    m.mode === 'axi' || BM.layered(m) ? null : extrusionControls(ids));
}

/* ---------- resize handles and right-click menu ---------- */
const HANDLE = 13; // px outside the corner, clear of the vertex dots
function handles() {
  const ids = selectedBlocks();
  if (tool !== 'select' || !ids.length) return [];
  const b = BM.bounds(m, ids);
  return [[b.x0, b.y0, -1, 1], [b.x1, b.y0, 1, 1], [b.x1, b.y1, 1, -1], [b.x0, b.y1, -1, -1]].map(([x, y, ox, oy]) => {
    const p = toScreen({ x, y });
    return { x, y, sx: p.x + ox * HANDLE, sy: p.y + oy * HANDLE, off: { x: ox * HANDLE / view.s, y: -oy * HANDLE / view.s },
      anchor: { x: x === b.x0 ? b.x1 : b.x0, y: y === b.y0 ? b.y1 : b.y0 } };
  });
}
function resizeTo(d, shift) {
  const target = snapped({ x: mouse.x - d.h.off.x, y: mouse.y - d.h.off.y });
  let sx = (target.x - d.h.anchor.x) / (d.h.x - d.h.anchor.x), sy = (target.y - d.h.anchor.y) / (d.h.y - d.h.anchor.y);
  m = JSON.parse(d.before);
  if (d.locked || shift) sx = sy = Math.max(sx, sy);
  if (sx > 0.02 && sy > 0.02) BM.scaleObjects(m, d.ids, d.h.anchor.x, d.h.anchor.y, sx, sy);
  report = BM.validate(m);
}
function closeMenu() { $('menu').hidden = true; }
function openMenu(s) {
  const h = pick(s);
  if (h && (h.type === 'block' || h.type === 'edge')) {
    const already = h.type === 'block' ? selectedBlocks().includes(h.id) : sel && sel.type === 'edge' && sel.keys.includes(h.key);
    if (!already) { sel = h.type === 'block' ? { type: 'block', id: h.id } : { type: 'edge', keys: [h.key] }; refresh(); }
  }
  const items = [], add = (label, fn, off) => items.push(el('button', { role: 'menuitem', disabled: off || null, onclick: () => { closeMenu(); fn(); } }, label));
  const blocks = selectedBlocks();
  const edges = sel && sel.type === 'edge' ? sel.keys : blocks.length ? BM.outlineKeys(m, sel.type === 'block' ? BM.objectBlocks(m, blocks).map(b => b.id) : blocks) : [];
  if (blocks.length) {
    add('Copy', copySelection); add('Duplicate', duplicate);
    add('Group', groupSelection); add('Ungroup', ungroupSelection, !BM.objectBlocks(m, blocks).some(b => b.group));
    add('Rotate 90°', () => commit(() => BM.rotateObjects(m, blocks, 90)));
    add('Mirror ↔', () => commit(() => BM.mirrorObjects(m, blocks, true)));
    add('Mirror ↕', () => commit(() => BM.mirrorObjects(m, blocks, false)));
    add('Delete', deleteSelection);
  }
  add('Paste', () => paste(toWorld(s)), !clip);
  if (edges.length) {
    items.push(el('div', { className: 'menuhead' }, blocks.length ? 'Patch for the outline' : 'Patch'));
    const assign = name => commit(() => { const use = BM.edgeUse(m), n = name || newPatch(); edges.forEach(k => { if (use.get(k).length === 1) m.boundary[k] = n; }); });
    m.patches.forEach(p => add(p.name + ' (' + p.type + ')', () => assign(p.name)));
    add('New patch', () => assign(null));
  }
  const menu = $('menu'); menu.replaceChildren(...items); menu.hidden = false;
  const box = $('wrap');
  menu.style.left = Math.max(0, Math.min(s.x, box.clientWidth - menu.offsetWidth - 4)) + 'px';
  menu.style.top = Math.max(0, Math.min(s.y, box.clientHeight - menu.offsetHeight - 4)) + 'px';
}

function objectButtons() {
  const button = (text, title, onclick, disabled) => el('button', { title, onclick, disabled: disabled || null }, text);
  const grouped = BM.objectBlocks(m, selectedBlocks()).some(b => b.group);
  return el('div', { className: 'actions' },
    button('Copy', 'Ctrl+C', copySelection), button('Paste', 'Ctrl+V', () => paste(null), !clip), button('Duplicate', 'Ctrl+D', duplicate),
    button('Group', 'Ctrl+G', groupSelection), button('Ungroup', 'Ctrl+Shift+G', ungroupSelection, !grouped), sizeControls());
}
function radiusTo(c, w) {
  const d = Math.hypot(w.x - c.x, w.y - c.y), s = parseFloat($('snap').value);
  return s > 0 ? +(Math.round(d / s) * s).toPrecision(12) : d;
}
/* Add a multi-block shape and leave its outline selected, ready for a patch. */
function makeShape(add, failure) {
  let keys = null;
  commit(() => {
    const before = m.blocks.length;
    keys = add();
    if (keys) sel = { type: 'objects', ids: m.blocks.slice(before).map(b => b.id) };
  });
  if (!keys && failure) alertLine(failure);
}
cv.addEventListener('pointerdown', e => {
  closeMenu();
  const grip = e.button === 0 && handles().find(k => Math.hypot(k.sx - pos(e).x, k.sy - pos(e).y) < 8);
  if (grip) {
    cv.setPointerCapture(e.pointerId);
    drag = { type: 'resize', h: grip, ids: selectedBlocks().slice(), before: snapshot(), locked: BM.hasCurves(m, selectedBlocks()) };
    return;
  }
  if (e.button === 0 && tool === 'select' && tab !== 'mesh' && pick(pos(e))) tab = 'shape';
  cv.focus(); cv.setPointerCapture(e.pointerId);
  const s = pos(e), w = toWorld(s); mouse = w;
  if (e.button === 1 || e.button === 2) { drag = { type: 'pan', s, v: { ...view }, menu: e.button === 2 }; return; }
  if (tool === 'rect') { const a = snapped(w); drag = { type: 'rect', a, b: a }; }
  else if (tool === 'circle') { const a = snapped(w); drag = { type: 'circle', a, r: 0 }; }
  else if (tool === 'ring') {
    if (!ringStart) { const a = snapped(w); drag = { type: 'circle', ring: true, a, r: 0 }; }
    else {
      const { c, R } = ringStart, r = radiusTo(c, w);
      if (!(r > 0 && r < R)) alertLine('Click inside the circle, away from its centre, to set the hole size.');
      else { ringStart = null; makeShape(() => BM.addRing(m, c.x, c.y, R, r)); drawn(e.shiftKey); }
    }
  }
  else if (tool === 'triangle') {
    const p = snapped(w);
    if (!pending.some(q => q.x === p.x && q.y === p.y)) pending.push(p);
    if (pending.length === 3) { const c = pending; pending = []; makeShape(() => BM.addTriangle(m, c), 'Those three points are in a line.'); drawn(e.shiftKey); }
  }
  else if (tool === 'quad') {
    const p = snapped(w);
    if (!pending.some(q => q.x === p.x && q.y === p.y)) pending.push(p);
    if (pending.length === 4) { const c = pending; pending = []; makeBlock(c); drawn(e.shiftKey); }
  } else if (tool === 'extrude') {
    const h = pick(s);
    if (h && h.type === 'edge') {
      const list = BM.edgeUse(m).get(h.key);
      if (list.length === 1) drag = { type: 'extrude', a: list[0].a, b: list[0].b, to: w };
    }
  } else {
    const h = pick(s);
    if (!h) {
      if (e.shiftKey) drag = { type: 'box', a: w, b: w };
      else { sel = null; drag = { type: 'pan', s, v: { ...view } }; refresh(); return; }
    } else if (h.type === 'control') drag = { type: 'control', key: h.key, i: h.i, before: snapshot() };
    else if (h.type === 'point') {
      sel = { type: 'point', id: h.id }; drag = { type: 'point', id: h.id, s, before: snapshot(), moved: false }; refresh();
    } else if (h.type === 'edge' && e.shiftKey && sel && sel.type === 'edge') {
      sel = { type: 'edge', keys: sel.keys.includes(h.key) ? sel.keys.filter(k => k !== h.key) : sel.keys.concat(h.key) }; refresh();
    } else if (h.type === 'block' && e.shiftKey) { toggleObject(h.id); refresh(); }
    else {
      const id = h.type === 'block' ? h.id : BM.edgeUse(m).get(h.key)[0].block.id;
      const inSelection = sel && sel.type === 'objects' && sel.ids.includes(id);
      // what to select if this turns out to be a click rather than a drag
      const click = h.type === 'block' ? { type: 'block', id } : { type: 'edge', keys: [h.key] };
      drag = { type: 'object', ids: inSelection ? sel.ids.slice() : [id], s, from: w, before: snapshot(), moved: false, click };
      if (!inSelection) { sel = click; refresh(); }
    }
  }
  draw();
});
cv.addEventListener('pointermove', e => {
  const s = pos(e); mouse = toWorld(s);
  if (drag) {
    if (drag.type === 'pan') { view.x = drag.v.x - (s.x - drag.s.x) / view.s; view.y = drag.v.y + (s.y - drag.s.y) / view.s; }
    else if (drag.type === 'rect') drag.b = snapped(mouse);
    else if (drag.type === 'circle') drag.r = radiusTo(drag.a, mouse);
    else if (drag.type === 'extrude') drag.to = mouse;
    else if (drag.type === 'object') moveObject(drag, s);
    else if (drag.type === 'box') drag.b = mouse;
    else if (drag.type === 'resize') resizeTo(drag, e.shiftKey);
    else if (drag.type === 'point') {
      if (drag.moved || Math.hypot(s.x - drag.s.x, s.y - drag.s.y) > 3) {
        drag.moved = true;
        const p = m.points.find(q => q.id === drag.id), q = snapped(mouse); p.x = q.x; p.y = q.y;
        report = BM.validate(m);
      }
    } else if (drag.type === 'control') { const q = snapped(mouse); m.edges[drag.key].curve.pts[drag.i] = q; report = BM.validate(m); }
  }
  if (!drag) hover = tool === 'select' ? pick(s) : null;
  cv.style.cursor = drag && drag.type === 'object' ? 'move' : tool !== 'select' ? 'crosshair' : !hover ? 'default' : hover.type === 'block' || hover.type === 'edge' ? 'move' : 'pointer';
  draw();
});
cv.addEventListener('pointerup', e => {
  const keepTool = e.shiftKey;
  const d = drag; drag = null;
  if (!d) return;
  if (d.menu && Math.hypot(pos(e).x - d.s.x, pos(e).y - d.s.y) <= 3) { openMenu(d.s); draw(); return; }
  if (d.type === 'resize') { if (snapshot() !== d.before) remember(d.before); refresh(); return; }
  if (d.type === 'object') {
    if (!d.moved) { sel = d.click; refresh(); }
    else if (snapshot() !== d.before) { BM.weld(m, d.pointIds); BM.sync(m); remember(d.before); refresh(); }
  } else if (d.type === 'box') {
    const x = [d.a.x, d.b.x].sort((p, q) => p - q), y = [d.a.y, d.b.y].sort((p, q) => p - q), P = BM.pmap(m);
    const hit = m.blocks.filter(b => { const c = BM.centre(m, b, P); return c.x >= x[0] && c.x <= x[1] && c.y >= y[0] && c.y <= y[1]; }).map(b => b.id);
    const ids = BM.objectBlocks(m, hit).map(b => b.id);
    sel = ids.length ? { type: 'objects', ids } : null; refresh();
  } else if (d.type === 'circle' && d.ring) {
    if (d.r > 0) {
      if (m.mode === 'axi' && d.a.y - d.r <= 0) alertLine('In axisymmetric mode the circle must stay above the axis.');
      else ringStart = { c: d.a, R: d.r };
    }
  } else if (d.type === 'rect') {
    if (d.a.x !== d.b.x && d.a.y !== d.b.y) { makeBlock([d.a, { x: d.b.x, y: d.a.y }, d.b, { x: d.a.x, y: d.b.y }]); drawn(keepTool); }
  } else if (d.type === 'circle') {
    if (d.r > 0) {
      if (m.mode === 'axi' && d.a.y - d.r <= 0) alertLine('In axisymmetric mode the circle must stay above the axis.');
      else { makeShape(() => BM.addCircle(m, d.a.x, d.a.y, d.r)); drawn(keepTool); }
    }
  } else if (d.type === 'extrude') {
    const c = extrudeCorners(d);
    if (Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) > 0) { makeBlock(c); drawn(keepTool); }
  } else if (d.type === 'point' && d.moved) {
    const p = m.points.find(q => q.id === d.id);
    const o = m.points.find(q => q.id !== d.id && Math.hypot(q.x - p.x, q.y - p.y) < 1e-9);
    if (o && BM.mergePoints(m, d.id, o.id)) sel = { type: 'point', id: o.id };
    remember(d.before); refresh();
  } else if (d.type === 'control') { if (snapshot() !== d.before) remember(d.before); refresh(); }
  draw();
});
cv.addEventListener('pointercancel', () => { drag = null; refresh(); });
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('pointerleave', () => { mouse = null; draw(); });
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const s = pos(e), before = toWorld(s);
  view.s *= Math.exp(-e.deltaY * 0.0012);
  const after = toWorld(s); view.x += before.x - after.x; view.y += before.y - after.y;
  draw();
}, { passive: false });

/* ---------- side panel ---------- */
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const k in attrs || {}) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), attrs[k]);
    else if (k in n && k !== 'list') n[k] = attrs[k]; else n.setAttribute(k, attrs[k]);
  }
  n.append(...kids.filter(x => x !== null && x !== undefined && x !== false));
  return n;
}
const row = (label, ctl) => { ctl.setAttribute('aria-label', label); return el('label', { className: 'row' }, el('span', {}, label), ctl); };
const card = (title, ...kids) => el('div', { className: 'card' }, el('h2', {}, title), ...kids);
const numberInput = (value, on, attrs) => el('input', Object.assign({ type: 'number', step: 'any', value,
  onchange: e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) commit(() => on(v)); else refresh(); } }, attrs));
const select = (options, value, on) => {
  const s = el('select', { onchange: e => on(e.target.value) }, ...options.map(o => Array.isArray(o) ? el('option', { value: o[0] }, o[1]) : el('option', { value: o }, o)));
  s.value = value; return s;
};
const yName = () => m.mode === 'axi' ? 'r' : 'y';

function newPatch() {
  let i = 1; while (m.patches.some(p => p.name === 'patch' + i)) i++;
  m.patches.push({ name: 'patch' + i, type: 'wall' });
  return 'patch' + i;
}

function selectionCard() {
  if (!sel) return card('Selection', el('p', { className: 'note' }, 'Nothing selected. Click a shape, or drag it to move it.'),
    clip && el('div', { className: 'actions' }, el('button', { title: 'Ctrl+V', onclick: () => paste(null) }, 'Paste')));
  if (sel.type === 'objects') return card('Selected shapes', el('p', { className: 'note' }, `${sel.ids.length} block(s). Drag to move.`), objectButtons(),
    el('div', { className: 'actions' }, el('button', { onclick: () => { sel = { type: 'edge', keys: BM.outlineKeys(m, sel.ids) }; refresh(); } }, 'Select outline edges (for patches)'),
      el('button', { onclick: deleteSelection }, 'Delete')));
  if (sel.type === 'point') {
    const p = m.points.find(q => q.id === sel.id);
    return card('Vertex', row('x', numberInput(p.x, v => { p.x = v; })), row(yName(), numberInput(p.y, v => { p.y = v; })),
      el('p', { className: 'note' }, 'Drag it onto another vertex to weld them.'));
  }
  if (sel.type === 'block') {
    const i = m.blocks.findIndex(b => b.id === sel.id), b = m.blocks[i];
    const [a, bb, , d] = b.v, kx = BM.ekey(a, bb), ky = BM.ekey(a, d);
    const count = (k, label) => row(label, numberInput(m.edges[k].n, v => BM.setDiscretisation(m, k, { n: Math.max(1, Math.round(v)) }), { min: 1, step: 1 }));
    return card('Block B' + i,
      count(kx, 'nx (x1)'), count(ky, 'ny (x2)'),
      el('p', { className: 'note' }, 'x1 starts along the lower-left edge. Counts carry through every linked block. Select an edge to set grading.'),
      el('div', { className: 'pair' }, el('button', { onclick: () => { sel = { type: 'edge', keys: [kx] }; refresh(); } }, 'Grade x1'),
        el('button', { onclick: () => { sel = { type: 'edge', keys: [ky] }; refresh(); } }, 'Grade x2')),
      row('Zone', select([['', '(none)'], ...Object.keys(m.zones).map(z => [z, z]), ['\u0000new', 'New zone…']], b.zone || '', v => commit(() => {
        const z = v === '\u0000new' ? newZone() : v;
        if (z) b.zone = z; else delete b.zone;
      }))),
      solidControls([b.id]),
      el('button', { onclick: () => commit(() => { BM.removeBlock(m, b.id); }) }, 'Delete block'),
      objectButtons());
  }
  const use = BM.edgeUse(m), keys = sel.keys, k = keys[0], e = m.edges[k];
  const outer = keys.filter(x => use.get(x).length === 1);
  const kids = [];
  if (outer.length) {
    const opts = [['', '(none)'], ...m.patches.map(p => [p.name, p.name]), ['\u0000new', 'New patch…']];
    const cur = outer.every(x => m.boundary[x] === m.boundary[outer[0]]) ? m.boundary[outer[0]] || '' : '';
    kids.push(row('Patch', select(opts, cur, v => commit(() => {
      const name = v === '\u0000new' ? newPatch() : v;
      for (const x of outer) if (name) m.boundary[x] = name; else delete m.boundary[x];
    }))));
  } else {
    kids.push(el('p', { className: 'note' }, 'Internal face: never written to the boundary.'));
    if (keys.length === 1) kids.push(row('Baffle name', el('input', { value: m.baffles[k] || '', placeholder: 'none', title: 'Makes this edge a thin wall (membrane, plate, weir) using createBaffles',
      onchange: ev => commit(() => { const v = ev.target.value.trim(); if (v) m.baffles[k] = v; else delete m.baffles[k]; }) })));
  }
  if (keys.length > 1) return card(`${keys.length} edges`, ...kids);

  const [lo, hi] = BM.ends(k), P = BM.pmap(m), A = P.get(lo), B = P.get(hi);
  const fmt = p => `(${+p.x.toPrecision(5)}, ${+p.y.toPrecision(5)})`;
  kids.push(el('p', { className: 'note' }, `From ${fmt(A)} to ${fmt(B)}. The arrow shows the grading direction. Dashed edges share its cells and grading.`));
  kids.push(row('Cells', numberInput(e.n, v => BM.setDiscretisation(m, k, { n: Math.max(1, Math.round(v)) }), { min: 1, step: 1 })));
  if (e.g.length === 1) kids.push(row('Expansion', numberInput(+e.g[0][2].toPrecision(8), v => BM.setDiscretisation(m, k, { g: [[1, 1, v]] }), { title: 'Last cell size / first cell size, measured in the direction shown above' })));
  const text = e.g.map(s => s.map(v => +v.toPrecision(8)).join(' ')).join('\n');
  kids.push(el('div', { className: 'note' }, 'Grading sections, one per line: length, cells, expansion'),
    el('textarea', { rows: Math.max(2, e.g.length + 1), value: text, 'aria-label': 'Grading sections', onchange: ev => {
      const sec = ev.target.value.trim().split('\n').map(l => l.trim().split(/\s+/).map(Number));
      if (sec.every(s => s.length === 3 && s.every(v => v > 0))) commit(() => BM.setDiscretisation(m, k, { g: sec }));
      else alertLine('Each line needs three positive numbers.');
    } }),
    el('div', { className: 'pair' },
      el('button', { onclick: () => commit(() => BM.setDiscretisation(m, k, { g: BM.flipGrading(e.g) })) }, 'Reverse'),
      el('button', { onclick: () => commit(() => BM.setDiscretisation(m, k, { g: [[0.5, 0.5, 4], [0.5, 0.5, 0.25]] })) }, 'Fine at both ends')));
  kids.push(row('Shape', select([['', 'straight'], 'arc', 'spline', 'polyLine'], e.curve ? e.curve.type : '', v => commit(() => {
    if (!v) { e.curve = null; return; }
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, ox = -(B.y - A.y) * 0.15, oy = (B.x - A.x) * 0.15;
    const user = [...use.get(k)][0], s = user.a === lo ? -1 : 1; // bulge out of the block
    const keep = e.curve && e.curve.pts.length;
    e.curve = { type: v, pts: keep ? (v === 'arc' ? [e.curve.pts[0]] : e.curve.pts) : [{ x: mx + s * ox, y: my + s * oy }] };
  }))));
  if (e.curve) {
    e.curve.pts.forEach((p, i) => kids.push(el('div', { className: 'pair' },
      numberInput(+p.x.toPrecision(10), v => { p.x = v; }, { 'aria-label': 'control x' }),
      numberInput(+p.y.toPrecision(10), v => { p.y = v; }, { 'aria-label': 'control ' + yName() }),
      e.curve.type !== 'arc' && el('button', { title: 'Remove point', onclick: () => commit(() => { e.curve.pts.splice(i, 1); if (!e.curve.pts.length) e.curve = null; }) }, '×'))));
    if (e.curve.type !== 'arc') kids.push(el('button', { onclick: () => commit(() => {
      const last = e.curve.pts[e.curve.pts.length - 1];
      e.curve.pts.push({ x: (last.x + B.x) / 2, y: (last.y + B.y) / 2 });
    }) }, 'Add control point'));
  }
  return card('Edge', ...kids);
}

const PRESETS = {
  ke: ['k-epsilon, wall functions', 50, '30 to 300'],
  sstLow: ['k-omega SST, resolved wall', 0.2, '0.2 or less'],
  sstWF: ['k-omega SST, wall functions', 50, '30 to 300'],
  kwLow: ['k-omega, resolved wall', 0.2, '0.2 or less'],
  keLow: ['low-Re k-epsilon, resolved wall', 1, 'about 1'],
  custom: ['custom y+', 30, 'your choice']
};
const wall = { model: 'sstLow', resolve: 'velocity', Pr: 0.71, Sc: 1, yPlus: 0.2, flow: 'duct', U: 1, nu: 1.5e-5, L: 1, ratio: 1.2, maxSize: 0, at: 'auto' };
try { Object.assign(wall, JSON.parse(localStorage.getItem(KEY + '-wall') || '{}')); } catch (e) { /* defaults */ }
if (!PRESETS[wall.model]) wall.model = 'sstLow';

function wallCard() {
  const set = (key, v) => { wall[key] = v; try { localStorage.setItem(KEY + '-wall', JSON.stringify(wall)); } catch (e) { /* ignore */ } renderSide(); };
  const field = (key, label, title) => row(label, el('input', { type: 'number', step: 'any', min: 0, value: wall[key], title: title || '',
    onchange: e => { const v = parseFloat(e.target.value); set(key, Number.isFinite(v) && v >= 0 ? v : wall[key]); } }));
  const r = BMCH.layerHeight(wall);
  const kids = [
    row('Approach', select(Object.entries(PRESETS).map(([k, v]) => [k, v[0]]), wall.model, v => { wall.yPlus = PRESETS[v][1]; set('model', v); })),
    field('yPlus', 'Target y+', 'Usual range: ' + PRESETS[wall.model][2]),
    row('Flow', select([['duct', 'internal (pipe, duct)'], ['plate', 'external (flat plate)']], wall.flow, v => set('flow', v))),
    field('U', 'U (m/s)'), field('nu', 'nu (m\u00b2/s)', 'Kinematic viscosity: air about 1.5e-5, water about 1e-6'),
    field('L', 'Re length (m)', 'Hydraulic diameter for internal flow; distance along the plate for external flow'),
    row('Resolve', select([['velocity', 'velocity layer'], ['heat', 'velocity + thermal'], ['species', 'velocity + species'], ['both', 'all three']], wall.resolve, v => set('resolve', v))),
    wall.resolve === 'heat' || wall.resolve === 'both' ? field('Pr', 'Prandtl no.') : null,
    wall.resolve === 'species' || wall.resolve === 'both' ? field('Sc', 'Schmidt no.') : null,
    field('ratio', 'Growth ratio', 'Largest size ratio of neighbouring cells'),
    field('maxSize', 'Max cell (m)', '0 = keep growing to the far end')];
  if (!r) kids.push(el('p', { className: 'note' }, 'Enter positive values.'));
  else {
    kids.push(el('p', { className: 'note', id: 'wallResult' }, (r.laminar
      ? `Re = ${Math.round(r.Re)}: treated as laminar (10 cells across the thinnest layer). `
      : `Re = ${r.Re.toExponential(2)}. `) + `First cell height about ${r.height.toExponential(3)} m.` +
      (r.factor < 1 ? ` Thinned by ${r.factor.toFixed(3)} for heat or species.` : '') +
      (r.wallFunctions && wall.resolve !== 'velocity' ? ' With wall functions, Pr and Sc do not change the cell; choose a resolved-wall approach to resolve those layers.' : '')));
    const k = sel && sel.type === 'edge' && sel.keys.length === 1 ? sel.keys[0] : null;
    if (!k) kids.push(el('p', { className: 'note' }, 'Select one edge that runs away from a wall, then apply.'));
    else {
      const found = BM.wallEnds(m, k), at = wall.at === 'auto' ? found : wall.at;
      kids.push(row('Wall at', select([['auto', 'auto (' + ({ start: 'arrow tail', end: 'arrow head', both: 'both ends' }[found] || 'none found') + ')'],
        ['start', 'arrow tail'], ['end', 'arrow head'], ['both', 'both ends']], wall.at, v => set('at', v))));
      const res = at && BM.wallGrading({ length: BM.edgeLength(m, k) * m.scale, height: r.height, ratio: wall.ratio, maxSize: wall.maxSize, wall: at });
      if (!at) kids.push(el('p', { className: 'note' }, 'No wall patch touches this edge. Assign one, or choose the end.'));
      else if (!res) kids.push(el('p', { className: 'note' }, 'The growth ratio must be 1 or more.'));
      else if (res.error) kids.push(el('p', { className: 'note' }, res.error));
      else {
        // grading is relative, so linked edges of other lengths get a different first cell
        const ch = BM.chains(m), lens = ch.members[ch.root[k]].map(x => BM.edgeLength(m, x)), own = BM.edgeLength(m, k);
        const lo = Math.min(...lens) / own, hi = Math.max(...lens) / own;
        kids.push(el('p', { className: 'note' }, `${res.n} cells, growth ${res.ratio.toFixed(3)}.` +
          (hi - lo > 0.01 ? ` Linked edges differ in length, so y+ on them ranges from about ${(wall.yPlus * lo).toPrecision(2)} to ${(wall.yPlus * hi).toPrecision(2)}.` : '')));
        kids.push(el('button', { id: 'bWall', onclick: () => commit(() => BM.setDiscretisation(m, k, { n: res.n, g: res.g })) }, 'Apply to selected edge'));
      }
    }
  }
  if (wall.model === 'sstLow' || wall.model === 'kwLow') kids.push(el('p', { className: 'note' }, 'In pipe tests on OpenFOAM v1912, k-omega friction was about 6 to 7 % low with y+ 1 and within 2 % with y+ 0.2.'));
  kids.push(el('p', { className: 'note' }, 'A flat-plate or pipe estimate. Check the real y+ after solving.'));
  return card('Near-wall sizing (y+)', ...kids);
}

function newZone() {
  let i = 1; while (m.zones['zone' + i]) i++;
  m.zones['zone' + i] = { kind: 'fluid' };
  return 'zone' + i;
}
function zonesCard() {
  const kids = Object.entries(m.zones).map(([z, info]) => {
    const name = el('input', { value: z, 'aria-label': 'Zone name', onchange: e => commit(() => {
      const to = e.target.value.trim();
      if (!to || m.zones[to]) return;
      m.zones[to] = info; delete m.zones[z];
      for (const b of m.blocks) if (b.zone === z) b.zone = to;
    }) });
    const num2 = (label, key, obj) => row(label, numberInput(obj[key], v => { obj[key] = v; }));
    return el('div', {}, el('div', { className: 'pair' }, name,
      select(['fluid', 'porous', 'solid'], info.kind, v => commit(() => { info.kind = v; if (v === 'porous' && !info.dp) { info.dp = 0.003; info.eps = 0.4; } })),
      el('button', { title: 'Delete zone', onclick: () => commit(() => { delete m.zones[z]; for (const b of m.blocks) if (b.zone === z) delete b.zone; }) }, '×')),
      info.kind === 'porous' ? num2('dp (m)', 'dp', info) : null,
      info.kind === 'porous' ? num2('Porosity', 'eps', info) : null,
      el('label', { className: 'note' }, el('input', { type: 'checkbox', checked: !!info.source, onchange: e => commit(() => { if (e.target.checked) info.source = { field: 'T', value: 1 }; else delete info.source; }) }), ' volume source'),
      info.source ? row('Field', el('input', { value: info.source.field, onchange: e => commit(() => { info.source.field = e.target.value.trim(); }) })) : null,
      info.source ? num2('Per m³', 'value', info.source) : null);
  });
  kids.push(el('button', { onclick: () => commit(() => { newZone(); }) }, 'Add zone'));
  kids.push(el('label', { className: 'note', style: 'display:block' }, el('input', { type: 'checkbox', checked: m.multiRegion, onchange: e => commit(() => { m.multiRegion = e.target.checked; }) }), ' Multi-region (conjugate heat)'));
  kids.push(el('p', { className: 'note' }, 'Select a block to put it in a zone.'));
  return card('Zones', ...kids);
}

function patchesCard() {
  const kids = m.patches.map(p => {
    const name = el('input', { value: p.name, 'aria-label': 'Patch name', onchange: e => commit(() => BM.renamePatch(m, p.name, e.target.value.trim())) });
    const line = el('div', { className: 'pair' }, name,
      select(BM.BOUNDARY_TYPES, p.type, v => commit(() => { p.type = v; if (v !== 'cyclic') delete p.neighbour; })),
      el('button', { title: 'Delete patch', onclick: () => commit(() => {
        m.patches = m.patches.filter(q => q !== p);
        for (const k in m.boundary) if (m.boundary[k] === p.name) delete m.boundary[k];
        m.merge = m.merge.filter(pr => !pr.includes(p.name));
      }) }, '×'));
    if (p.type !== 'cyclic') return line;
    return el('div', {}, line, row('neighbour', select([['', '(choose)'], ...m.patches.filter(q => q !== p).map(q => [q.name, q.name])], p.neighbour || '', v => commit(() => {
      p.neighbour = v || undefined;
      const o = m.patches.find(q => q.name === v);
      if (o) { o.type = 'cyclic'; o.neighbour = p.name; }
    }))));
  });
  kids.push(el('button', { onclick: () => commit(() => { newPatch(); }) }, 'Add patch'));
  kids.push(el('p', { className: 'note' }, m.mode === 'axi' ? 'wedgeFront and wedgeBack are added for you.'
    : 'Front and back faces are added for you (set their type under Case).'));
  const names = m.patches.map(p => p.name);
  kids.push(el('h2', {}, 'mergePatchPairs'));
  m.merge.forEach((pr, i) => kids.push(el('div', { className: 'pair' },
    select(names, pr[0], v => commit(() => { pr[0] = v; })), select(names, pr[1], v => commit(() => { pr[1] = v; })),
    el('button', { title: 'Remove pair', onclick: () => commit(() => { m.merge.splice(i, 1); }) }, '×'))));
  kids.push(el('button', { disabled: names.length < 2, onclick: () => commit(() => { m.merge.push([names[0], names[1]]); }) }, 'Add merge pair'));
  return card('Patches', ...kids);
}

function caseCard() {
  const kids = [row('Type', select([['planar', '2D / extruded'], ['axi', 'Axisymmetric wedge']], m.mode, v => commit(() => { m.mode = v; }))),
    row('Scale', numberInput(m.scale, v => { m.scale = v; }, { title: 'convertToMeters' }))];
  if (m.mode === 'axi') kids.push(row('Wedge angle', numberInput(m.wedgeAngle, v => { m.wedgeAngle = v; })),
    el('p', { className: 'note' }, 'x is the axis and y is the radius. Vertices at y = 0 are collapsed.'));
  else if (!BM.layered(m)) kids.push(m.blocks.some(b => b.h !== undefined) ? el('p', { className: 'note' }, 'Some shapes have their own thickness (Shape tab). The value here is for the others.') : null,
    row(m.sideType === 'inout' ? 'Length' : 'Thickness', numberInput(m.thickness, v => { m.thickness = v; })),
    row('Front/back', select(BM.SIDE_TYPES.map(t => [t, t === 'inout' ? 'inlet and outlet (pipe)' : t]), m.sideType, v => commit(() => { m.sideType = v; if (v === 'empty') m.nz = 1; }))),
    m.sideType === 'inout' && el('div', { className: 'pair' }, ...[0, 1].map(i => el('input', { value: m.sideNames[i], 'aria-label': i ? 'Front patch name' : 'Back patch name', onchange: e => commit(() => { m.sideNames[i] = e.target.value.trim(); }) }))),
    m.sideType !== 'empty' && row('nz', numberInput(m.nz, v => { m.nz = Math.max(1, Math.round(v)); }, { min: 1, step: 1 })), layerControls());
  else kids.push(row('Ends', select(BM.SIDE_TYPES.filter(t => t !== 'empty').map(t => [t, t === 'inout' ? 'inlet and outlet (pipe)' : t]), m.sideType, v => commit(() => { m.sideType = v; }))),
    m.sideType === 'inout' && el('div', { className: 'pair' }, ...[0, 1].map(i => el('input', { value: m.sideNames[i], 'aria-label': i ? 'Outlet patch name' : 'Inlet patch name', onchange: e => commit(() => { m.sideNames[i] = e.target.value.trim(); }) }))),
    layerControls());
  return card('Case', ...kids);
}

/* Select what a check complains about and bring it to the middle of the view. */
function showProblem(r) {
  if (r.patch) { tab = 'bounds'; refresh(); return; }
  const P = BM.pmap(m);
  let at = null;
  if (r.block) { const b = m.blocks.find(q => q.id === r.block); if (b) { sel = { type: 'block', id: r.block }; at = BM.centre(m, b, P); } }
  else if (r.point && P.get(r.point)) { sel = { type: 'point', id: r.point }; at = P.get(r.point); }
  else if (r.edge && m.edges[r.edge]) { sel = { type: 'edge', keys: [r.edge] }; const [a, b] = BM.ends(r.edge); at = along(BM.samples(m, a, b, 32), 0.5); }
  else return;
  tab = 'shape'; setTool('select'); view.x = at.x; view.y = at.y; refresh();
}
function problemsCard() {
  const item = (cls, label) => p => el('button', { className: 'issue ' + cls, onclick: () => {
    showProblem(p.ref || {});
  } }, label + ': ' + p.msg);
  const all = [...report.errors.map(item('e', 'Error')), ...report.warnings.map(item('w', 'Warning'))];
  return card('Checks', ...(all.length ? all : [el('p', { className: 'note' }, 'No topology problems found. Still run checkMesh.')]));
}

const TABS = [['shape', 'Shape'], ['bounds', 'Boundaries'], ['mesh', 'Mesh'], ['case', 'Case']];
function showTab(name) { tab = name; renderSide(); $('side').scrollTop = 0; }
function renderLegend() {
  const used = m.patches.map(p => ({ p, keys: Object.keys(m.boundary).filter(k => m.boundary[k] === p.name) })).filter(u => u.keys.length);
  $('patchkey').replaceChildren(...used.map(({ p, keys }) => el('button', { title: 'Select the edges of this patch', onclick: () => { sel = { type: 'edge', keys }; tab = 'shape'; setTool('select'); refresh(); } },
    el('i', { style: 'background:' + patchColour(p.name) }), `${p.name} (${p.type})`)));
}
function renderSide() {
  const top = $('side').scrollTop;
  const bar = el('div', { id: 'sidetabs', role: 'tablist' }, ...TABS.map(([id, label]) =>
    el('button', { role: 'tab', 'data-side': id, 'aria-selected': String(tab === id), onclick: () => showTab(id) }, label)));
  const cards = { shape: () => [selectionCard()], bounds: () => [patchesCard()], mesh: () => [wallCard(), zonesCard()], case: () => [caseCard()] }[tab]();
  const checks = tab === 'shape' || report.errors.length || report.warnings.length ? [problemsCard()] : [];
  $('side').replaceChildren(bar, ...cards, ...checks);
  $('side').scrollTop = top;
}

/* ---------- files ---------- */
let flashTimer;
function alertLine(t) { $('status').textContent = t; $('status').style.color = 'var(--bad)'; clearTimeout(flashTimer); flashTimer = setTimeout(refresh, 3500); }
let downloads; // Claude artifact capability, when the page runs as one
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { downloads = d; });
async function save(filename, data) {
  if (window.claude && window.claude.use) {
    if (!downloads) return alertLine('Downloading is unavailable here. Use Copy instead.');
    try { await downloads.save({ filename: filename.includes('.') ? filename : filename + '.txt', data }); }
    catch (e) { if (e.code !== 'declined') alertLine('Could not save the file.'); }
    return;
  }
  const a = el('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' })), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('bSave').onclick = () => save('blockmesh-project.json', JSON.stringify(m, null, 1));
$('bOpen').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { replace(BM.load(await f.text()), true); } catch (err) { alertLine(err.message); }
};
/* ---------- start screen and help ---------- */
function thumbnail(model) {
  const c = el('canvas', { width: 180, height: 110 }), t = c.getContext('2d');
  const lines = Object.keys(model.edges).map(k => BM.samples(model, ...BM.ends(k), 24));
  const all = lines.flat(), xs = all.map(p => p.x), ys = all.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min(164 / ((x1 - x0) || 1), 94 / ((y1 - y0) || 1));
  t.strokeStyle = css('--ink'); t.lineWidth = 1.2;
  for (const line of lines) { t.beginPath(); line.forEach((p, i) => t[i ? 'lineTo' : 'moveTo'](90 + (p.x - (x0 + x1) / 2) * k, 55 - (p.y - (y0 + y1) / 2) * k)); t.stroke(); }
  return c;
}
function openStart() {
  const pickModel = make => () => { $('start').close(); if (make) replace(make(), true); setTool('select'); };
  $('cards').replaceChildren(
    el('button', { id: 'bBlank', onclick: pickModel(() => BM.newModel()) }, el('b', {}, 'Blank drawing'), el('span', {}, 'Start from nothing')),
    el('button', { onclick: () => { $('start').close(); $('file').click(); } }, el('b', {}, 'Open project'), el('span', {}, 'A saved .json file')),
    ...Object.entries(BMEX.examples).map(([name, make]) => el('button', { className: 'example', onclick: pickModel(make) }, thumbnail(make()), el('span', {}, name))));
  $('start').showModal();
}
$('bNew').onclick = openStart;
$('bStartClose').onclick = () => $('start').close();
const VERSION = '0.2.0';
$('version').textContent = VERSION; document.querySelectorAll('.ver').forEach(n => { n.textContent = VERSION; });
$('bAbout').onclick = () => $('about').showModal();
$('bAboutClose').onclick = () => $('about').close();
$('bHelp').onclick = () => $('help').showModal();
$('bHelpClose').onclick = () => $('help').close();
for (const name in BMEX.examples) $('examples').append(el('option', { value: name }, name));
$('examples').onchange = e => { if (e.target.value) replace(BMEX.examples[e.target.value](), true); e.target.value = ''; };
$('bDict').onclick = () => {
  const ok = !report.errors.length;
  $('dict').textContent = ok ? BM.exportDict(m) : 'Fix these errors first:\n\n' + report.errors.map(e => '- ' + e.msg).join('\n');
  $('bCopy').disabled = $('bDown').disabled = !ok;
  $('bCopy').textContent = 'Copy';
  $('dlg').showModal();
};
$('bCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('dict').textContent); $('bCopy').textContent = 'Copied'; }
  catch (e) { const r = document.createRange(); r.selectNodeContents($('dict')); getSelection().removeAllRanges(); getSelection().addRange(r); $('bCopy').textContent = 'Press Ctrl+C'; }
};
$('bDown').onclick = () => { $('dlg').close(); save('blockMeshDict', $('dict').textContent); };
$('bClose').onclick = () => $('dlg').close();

/* ---------- toolbar and keys ---------- */
function setTool(t) {
  tool = t; pending = []; ringStart = null; drag = null;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  draw();
}
document.querySelectorAll('[data-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.tool); });
$('bUndo').onclick = () => step(undo, redo);
$('bRedo').onclick = () => step(redo, undo);
$('bFit').onclick = () => { fit(); draw(); };
$('showMesh').onchange = draw; $('snap').onchange = draw;
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo); }
  else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); step(redo, undo); }
  else if ((e.ctrlKey || e.metaKey) && k === 'c') { if (!String(getSelection()) && copySelection()) e.preventDefault(); }
  else if ((e.ctrlKey || e.metaKey) && k === 'v') { if (clip) { e.preventDefault(); paste(cv.matches(':hover') ? mouse : null); } }
  else if ((e.ctrlKey || e.metaKey) && k === 'x') { if (copySelection()) { e.preventDefault(); const ids = BM.objectBlocks(m, selectedBlocks()).map(b => b.id); commit(() => BM.removeBlocks(m, ids)); } }
  else if ((e.ctrlKey || e.metaKey) && k === 'd') { if (selectedBlocks().length) { e.preventDefault(); duplicate(); } }
  else if ((e.ctrlKey || e.metaKey) && k === 'g') { e.preventDefault(); if (e.shiftKey) ungroupSelection(); else groupSelection(); }
  else if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); if (m.blocks.length) { sel = { type: 'objects', ids: m.blocks.map(b => b.id) }; refresh(); } }
  else if (e.ctrlKey || e.metaKey) return;
  else if (k === 'v') setTool('select'); else if (k === 'r') setTool('rect'); else if (k === 'q') setTool('quad'); else if (k === 'e') setTool('extrude'); else if (k === 'c') setTool('circle'); else if (k === 't') setTool('triangle'); else if (k === 'h') setTool('ring');
  else if (k === 'f') { fit(); draw(); }
  else if (e.key === '?') $('help').showModal();
  else if (k === 'escape') { closeMenu(); pending = []; ringStart = null; drag = null; sel = null; refresh(); }
  else if ((k === 'delete' || k === 'backspace') && sel && (sel.type === 'block' || sel.type === 'objects')) { e.preventDefault(); deleteSelection(); }
});
new ResizeObserver(() => { if (m) draw(); }).observe($('wrap'));

/* ---------- 2D / 3D ---------- */
function show3D(on) {
  $('wrap').classList.toggle('three', on); $('b3d').classList.toggle('on', on); $('b2d').classList.toggle('on', !on);
  view3d.show(on); if (!on) draw(); else $('hint').textContent = 'Drag to rotate, Shift-drag to pan, scroll to zoom. Edit in 2D; this view follows. Cells are a preview.';
}
$('b2d').onclick = () => show3D(false);
$('b3d').onclick = () => show3D(true);
document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => show3D(false)));

BMTools({ model: () => m, commit, replace, save, el, select, report: () => report });

/* ---------- start ---------- */
let start;
try { const t = localStorage.getItem(KEY); if (t) start = BM.load(t); } catch (e) { /* no saved work */ }
m = start || BMEX.examples['Backward-facing step']();
setTool('select'); fit(); refresh();
if (!start) openStart(); // first visit
})();
