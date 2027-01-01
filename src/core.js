/* BlockMesh Studio core: topology, consistency, validation and blockMeshDict export.
   No DOM access, so it runs in the browser and in Node (tests). */
(function (root) {
'use strict';

const PATCH_TYPES = ['patch', 'wall', 'symmetry', 'symmetryPlane', 'empty', 'wedge', 'cyclic'];
const BOUNDARY_TYPES = ['patch', 'wall', 'symmetry', 'symmetryPlane', 'empty', 'cyclic'];
const SIDE_TYPES = ['empty', 'inout', 'symmetryPlane', 'patch', 'wall', 'cyclic'];
const DEFAULT_N = 20;
const EPS = 1e-9;

function newModel() {
  return { format: 'blockmesh-studio', version: 1, mode: 'planar', scale: 1, thickness: 0.1,
    nz: 1, sideType: 'empty', wedgeAngle: 5, points: [], blocks: [], edges: {}, patches: [],
    boundary: {}, merge: [], layers: [], obstacle: 'obstacle', zones: {}, baffles: {}, multiRegion: false, sideNames: ['inlet', 'outlet'],
    fields: {}, nextId: 1, stamp: 1 };
}

const ekey = (a, b) => a < b ? a + '_' + b : b + '_' + a;
const ends = k => k.split('_').map(Number);
const pmap = m => new Map(m.points.map(p => [p.id, p]));
const blockEdges = b => [0, 1, 2, 3].map(i => [b.v[i], b.v[(i + 1) % 4]]); // counter-clockwise
const defaultGrading = () => [[1, 1, 1]];
const flipGrading = g => g.slice().reverse().map(s => [s[0], s[1], 1 / s[2]]);
const clone = o => JSON.parse(JSON.stringify(o));

function edgeData(m, k) {
  if (!m.edges[k]) m.edges[k] = { n: DEFAULT_N, g: defaultGrading(), t: 0, curve: null };
  return m.edges[k];
}

/* Chains: sets of edges that must share cell count and grading.
   flip[k] says whether edge k (low id -> high id) runs against the chain direction. */
function chains(m) {
  const parent = new Map(), par = new Map();
  function find(k) {
    if (!parent.has(k)) { parent.set(k, k); par.set(k, 0); return [k, 0]; }
    const p = parent.get(k);
    if (p === k) return [k, 0];
    const [r, q] = find(p);
    parent.set(k, r); par.set(k, par.get(k) ^ q);
    return [r, par.get(k)];
  }
  let twisted = false;
  function union(a, b, c, d) { // directed edge a->b is parallel to c->d
    const k1 = ekey(a, b), k2 = ekey(c, d), rel = (a > b ? 1 : 0) ^ (c > d ? 1 : 0);
    const [r1, p1] = find(k1), [r2, p2] = find(k2);
    if (r1 === r2) { if ((p1 ^ p2) !== rel) twisted = true; return; }
    parent.set(r2, r1); par.set(r2, p1 ^ p2 ^ rel);
  }
  for (const bl of m.blocks) {
    const [a, b, c, d] = bl.v;
    union(a, b, d, c);
    union(a, d, b, c);
  }
  const root = {}, flip = {}, members = {};
  for (const k of parent.keys()) {
    const [r, p] = find(k);
    root[k] = r; flip[k] = p; (members[r] = members[r] || []).push(k);
  }
  return { root, flip, members, twisted };
}

/* Make every edge of a chain agree. The most recently edited edge wins;
   untouched chains keep the value of the oldest block. */
function sync(m) {
  const used = new Set();
  for (const b of m.blocks) for (const [a, c] of blockEdges(b)) used.add(ekey(a, c));
  for (const k of Object.keys(m.edges)) if (!used.has(k)) delete m.edges[k];
  for (const k of Object.keys(m.boundary)) if (!used.has(k)) delete m.boundary[k];
  const count = edgeUse(m);
  for (const k of Object.keys(m.boundary)) if (count.get(k).length > 1) delete m.boundary[k];
  for (const k of Object.keys(m.baffles)) if (!count.has(k) || count.get(k).length !== 2) delete m.baffles[k];
  const usedPts = new Set(m.blocks.flatMap(b => b.v));
  m.points = m.points.filter(p => usedPts.has(p.id));
  const ch = chains(m);
  for (const keys of Object.values(ch.members)) {
    let src = null;
    for (const k of keys) if (m.edges[k] && (!src || m.edges[k].t > m.edges[src].t)) src = k;
    const s = src ? m.edges[src] : { n: DEFAULT_N, g: defaultGrading(), t: 0 };
    const n = s.n, g = clone(s.g), t = s.t, f = src ? ch.flip[src] : 0;
    for (const k of keys) {
      const e = edgeData(m, k);
      e.n = n; e.t = t; e.g = ch.flip[k] === f ? clone(g) : flipGrading(g);
    }
  }
  return ch;
}

/* Set cells and/or grading on the whole chain of edge k. g is given along k (low -> high). */
function setDiscretisation(m, k, { n, g }) {
  const e = edgeData(m, k);
  if (n !== undefined) e.n = n;
  if (g !== undefined) e.g = clone(g);
  e.t = m.stamp++;
  sync(m);
}

function edgeUse(m) {
  const use = new Map();
  m.blocks.forEach(b => blockEdges(b).forEach(([a, c]) => {
    const k = ekey(a, c);
    if (!use.has(k)) use.set(k, []);
    use.get(k).push({ block: b, a, b: c });
  }));
  return use;
}

function addPoint(m, x, y, tol) {
  if (tol === undefined) tol = 1e-9;
  let best = null, bd = tol;
  for (const p of m.points) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= bd) { best = p; bd = d; }
  }
  if (best) return best.id;
  const id = m.nextId++;
  m.points.push({ id, x, y });
  return id;
}

/* Order four corners counter-clockwise, starting nearest the lower left. */
function orient(m, ids) {
  const P = pmap(m), pts = ids.map(i => P.get(i));
  let area = 0;
  for (let i = 0; i < 4; i++) area += pts[i].x * pts[(i + 1) % 4].y - pts[(i + 1) % 4].x * pts[i].y;
  const v = area < 0 ? ids.slice().reverse() : ids.slice();
  let s = 0;
  for (let i = 1; i < 4; i++) {
    const a = P.get(v[i]), b = P.get(v[s]);
    if (a.x + a.y < b.x + b.y - EPS) s = i;
  }
  return v.slice(s).concat(v.slice(0, s));
}

function addBlock(m, ids) {
  if (new Set(ids).size !== 4) return null;
  const set = ids.slice().sort().join();
  if (m.blocks.some(b => b.v.slice().sort().join() === set)) return null;
  const b = { id: m.nextId++, v: orient(m, ids) };
  m.blocks.push(b);
  inherit(m, b);
  sync(m);
  return b;
}

function removeBlock(m, id) {
  m.blocks = m.blocks.filter(b => b.id !== id);
  sync(m);
}

/* Weld point `from` onto point `to` (links neighbouring blocks). */
function mergePoints(m, from, to) {
  if (from === to) return false;
  if (m.blocks.some(b => b.v.includes(from) && b.v.includes(to))) return false;
  for (const table of [m.edges, m.boundary, m.baffles]) {
    for (const k of Object.keys(table)) {
      const [a, b] = ends(k);
      if (a !== from && b !== from) continue;
      const na = a === from ? to : a, nb = b === from ? to : b, nk = ekey(na, nb);
      let val = table[k];
      if (table === m.edges && na > nb) {
        val = { n: val.n, t: val.t, g: flipGrading(val.g),
          curve: val.curve && { type: val.curve.type, pts: val.curve.pts.slice().reverse() } };
      }
      delete table[k];
      if (!table[nk]) table[nk] = val;
    }
  }
  for (const b of m.blocks) b.v = b.v.map(i => i === from ? to : i);
  sync(m);
  return true;
}

/* ---------- extrusion ---------- */
/* Each block may carry its own start z, thickness and cells in z; otherwise the case values apply.
   Blocks that share a corner must agree, because they share the extruded points too. */
function extrusion(m, b) {
  if (layered(m)) return { z0: 0, h: levels(m)[m.layers.length], nz: m.layers.reduce((s, l, k) => s + (present(b, k) ? l.nz : 0), 0) };
  return { z0: b.z0 === undefined ? 0 : b.z0, h: b.h === undefined ? m.thickness : b.h,
    nz: m.mode === 'axi' || m.sideType === 'empty' ? 1 : (b.nz === undefined ? m.nz : b.nz) };
}
/* Layers along z: the drawing is repeated in each, and any block can be solid (no cells) in any layer. */
const layered = m => m.mode !== 'axi' && m.layers.length > 0;
const present = (b, k) => !(b.off || []).includes(k);
const levels = m => m.layers.reduce((z, l) => z.concat(z[z.length - 1] + l.h), [0]);
function setSolid(m, ids, k, solid) {
  for (const b of m.blocks) if (ids.includes(b.id)) {
    const off = (b.off || []).filter(i => i !== k).concat(solid ? [k] : []).sort((a, c) => a - c);
    if (off.length) b.off = off; else delete b.off;
  }
}
/* Split layer k in two (or start layering), and remove a layer, keeping the solid marks in step. */
function addLayer(m) {
  if (!m.layers.length) {
    m.layers = [{ h: m.thickness, nz: Math.max(1, m.sideType === 'empty' ? 10 : m.nz), r: 1 }];
    if (m.sideType === 'empty') m.sideType = 'inout';
  } else m.layers.push({ ...m.layers[m.layers.length - 1] });
}
function removeLayer(m, k) {
  m.layers.splice(k, 1);
  for (const b of m.blocks) if (b.off) {
    b.off = b.off.filter(i => i !== k).map(i => i > k ? i - 1 : i);
    if (!b.off.length) delete b.off;
  }
}
/* Every boundary face of a layered mesh. */
function layerFaces(m) {
  const out = [], L = m.layers.length;
  for (const [key, list] of edgeUse(m)) for (let k = 0; k < L; k++) {
    const on = list.filter(u => present(u.block, k));
    if (on.length !== 1) continue;
    const { block, a, b } = on[0];
    out.push({ side: true, edge: key, block, a, b, k, patch: list.length === 1 ? m.boundary[key] || 'unassigned' : m.obstacle });
  }
  const ends = sidePatches(m);
  for (const block of m.blocks) for (let level = 0; level <= L; level++) {
    const below = level > 0 && present(block, level - 1), above = level < L && present(block, level);
    if (below === above) continue;
    const end = level === 0 ? 'back' : level === L ? 'front' : null;
    out.push({ block, level, up: below, patch: end ? ends.find(s => s.side === end || s.side === 'both').name : m.obstacle });
  }
  return out;
}
/* Set values on these blocks and everything joined to them through corners. A null value goes back to the case value. */
function setExtrusion(m, ids, values) {
  const blocks = new Set(m.blocks.filter(b => ids.includes(b.id))), points = new Set([...blocks].flatMap(b => b.v));
  for (let grew = true; grew;) {
    grew = false;
    for (const b of m.blocks) if (!blocks.has(b) && b.v.some(v => points.has(v))) { blocks.add(b); b.v.forEach(v => points.add(v)); grew = true; }
  }
  for (const b of blocks) for (const [k, v] of Object.entries(values)) { if (v === null) delete b[k]; else b[k] = v; }
}
/* A block added onto existing ones takes their extrusion. */
function inherit(m, block) {
  const o = m.blocks.find(q => q !== block && q.v.some(v => block.v.includes(v)));
  if (o) for (const k of ['z0', 'h', 'nz']) if (o[k] !== undefined) block[k] = o[k];
}

/* ---------- shapes made of several blocks ---------- */
/* Append blocks together: addBlock would prune points that only a later block uses.
   Returns the outline edges of the new shape. */
function addShape(m, quads) {
  for (const ids of quads) { const block = { id: m.nextId++, v: orient(m, ids) }; m.blocks.push(block); inherit(m, block); }
}
function outlineOf(quads) {
  const n = {};
  for (const q of quads) for (let i = 0; i < 4; i++) { const k = ekey(q[i], q[(i + 1) % 4]); n[k] = (n[k] || 0) + 1; }
  return Object.keys(n).filter(k => n[k] === 1);
}

/* Circle as a five-block O-grid: centre square plus four curved blocks, fine towards the rim. */
function addCircle(m, cx, cy, r) {
  if (!(r > 0)) return null;
  const at = (rad, deg) => ({ x: +(cx + rad * Math.cos(deg * Math.PI / 180)).toPrecision(12), y: +(cy + rad * Math.sin(deg * Math.PI / 180)).toPrecision(12) });
  const angles = [225, 315, 45, 135];
  const id = p => addPoint(m, p.x, p.y, 1e-9 * r);
  const inner = angles.map(a => id(at(0.55 * r, a))), outer = angles.map(a => id(at(r, a)));
  const quads = [inner.slice()];
  for (let i = 0; i < 4; i++) quads.push([inner[i], outer[i], outer[(i + 1) % 4], inner[(i + 1) % 4]]);
  addShape(m, quads);
  angles.forEach((a, i) => {
    const j = (i + 1) % 4;
    edgeData(m, ekey(inner[i], inner[j])).curve = { type: 'arc', pts: [at(0.44 * r, a + 45)] };
    edgeData(m, ekey(outer[i], outer[j])).curve = { type: 'arc', pts: [at(r, a + 45)] };
  });
  sync(m);
  const set = (a, b, n, g) => setDiscretisation(m, ekey(a, b), { n, g: [[1, 1, a < b ? g : 1 / g]] });
  set(inner[0], inner[1], 10, 1); set(inner[1], inner[2], 10, 1); set(inner[0], outer[0], 8, 0.3);
  return outlineOf(quads);
}

/* Hollow circle: four curved blocks around a hole of radius r. Returns the outline and the hole edges. */
function addRing(m, cx, cy, R, r) {
  if (!(r > 0 && R > r)) return null;
  const at = (rad, deg) => ({ x: +(cx + rad * Math.cos(deg * Math.PI / 180)).toPrecision(12), y: +(cy + rad * Math.sin(deg * Math.PI / 180)).toPrecision(12) });
  const angles = [225, 315, 45, 135];
  const id = p => addPoint(m, p.x, p.y, 1e-9 * R);
  const inner = angles.map(a => id(at(r, a))), outer = angles.map(a => id(at(R, a)));
  const quads = [0, 1, 2, 3].map(i => [inner[i], outer[i], outer[(i + 1) % 4], inner[(i + 1) % 4]]);
  addShape(m, quads);
  angles.forEach((a, i) => {
    const j = (i + 1) % 4;
    edgeData(m, ekey(inner[i], inner[j])).curve = { type: 'arc', pts: [at(r, a + 45)] };
    edgeData(m, ekey(outer[i], outer[j])).curve = { type: 'arc', pts: [at(R, a + 45)] };
  });
  sync(m);
  const set = (a, b, n) => setDiscretisation(m, ekey(a, b), { n, g: [[1, 1, 1]] });
  for (let i = 0; i < 4; i++) set(inner[i], inner[(i + 1) % 4], 10);
  set(inner[0], outer[0], 8);
  return { outline: outlineOf(quads), hole: [0, 1, 2, 3].map(i => ekey(inner[i], inner[(i + 1) % 4])) };
}

/* ---------- moving whole objects ---------- */
/* The object(s) holding these blocks: everything joined through shared points or grouped together. */
function objectBlocks(m, ids) {
  const blocks = new Set(m.blocks.filter(b => ids.includes(b.id)));
  const points = new Set([...blocks].flatMap(b => b.v)), groups = new Set([...blocks].map(b => b.group).filter(Boolean));
  for (let grew = true; grew;) {
    grew = false;
    for (const b of m.blocks) if (!blocks.has(b) && ((b.group && groups.has(b.group)) || b.v.some(v => points.has(v)))) {
      blocks.add(b); b.v.forEach(v => points.add(v)); if (b.group) groups.add(b.group); grew = true;
    }
  }
  return m.blocks.filter(b => blocks.has(b));
}
const blockKeys = blocks => [...new Set(blocks.flatMap(b => blockEdges(b).map(([a, c]) => ekey(a, c))))];
/* Edges on the outside of these blocks. */
function outlineKeys(m, ids) { return outlineOf(m.blocks.filter(b => ids.includes(b.id)).map(b => b.v)); }
/* The points of some objects and of their curved edges, as live references. */
function objectPoints(m, ids) {
  const blocks = objectBlocks(m, ids);
  const points = new Set(blocks.flatMap(b => b.v));
  const out = m.points.filter(p => points.has(p.id));
  blockKeys(blocks).forEach(k => { const e = m.edges[k]; if (e && e.curve) out.push(...e.curve.pts); });
  return { ids: points, points: out };
}
function group(m, ids) {
  const id = m.nextId++;
  objectBlocks(m, ids).forEach(b => { b.group = id; });
}
function ungroup(m, ids) { objectBlocks(m, ids).forEach(b => { delete b.group; }); }
function removeBlocks(m, ids) { m.blocks = m.blocks.filter(b => !ids.includes(b.id)); sync(m); }

/* ---------- size, rotate, mirror ---------- */
/* True extents of some objects, curved edges included. */
function bounds(m, ids) {
  const pts = blockKeys(objectBlocks(m, ids)).flatMap(k => samples(m, ...ends(k), 96));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
const hasCurves = (m, ids) => blockKeys(objectBlocks(m, ids)).some(k => m.edges[k].curve);
/* Apply fn(x, y) -> [x, y] to every corner and curve point of some objects. */
function transformObjects(m, ids, fn) {
  const blocks = objectBlocks(m, ids), pts = objectPoints(m, ids).points;
  const clean = v => { const r = Math.round(v * 1e10) / 1e10; return Math.abs(v - r) < 1e-12 ? r : +v.toPrecision(12); };
  pts.forEach(p => { const [x, y] = fn(p.x, p.y); p.x = clean(x); p.y = clean(y); });
  if (m.mode === 'axi') { const low = Math.min(...pts.map(p => p.y)); if (low < 0) pts.forEach(p => { p.y = clean(p.y - low); }); }
  blocks.forEach(b => { b.v = orient(m, b.v); }); // mirroring turns blocks inside out
  sync(m);
}
function scaleObjects(m, ids, ax, ay, sx, sy) {
  if (!(sx > 0 && sy > 0)) return;
  if (hasCurves(m, ids) && Math.abs(sx - sy) > 1e-9) return; // a stretched arc is no longer an arc
  transformObjects(m, ids, (x, y) => [ax + (x - ax) * sx, ay + (y - ay) * sy]);
}
function rotateObjects(m, ids, degrees) {
  const b = bounds(m, ids), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const a = degrees * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  transformObjects(m, ids, (x, y) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
}
function mirrorObjects(m, ids, horizontal) {
  const b = bounds(m, ids);
  transformObjects(m, ids, (x, y) => horizontal ? [b.x0 + b.x1 - x, y] : [x, b.y0 + b.y1 - y]);
}

/* ---------- copy and paste ---------- */
const deep = o => JSON.parse(JSON.stringify(o));
function copyObjects(m, ids) {
  const blocks = objectBlocks(m, ids);
  if (!blocks.length) return null;
  const used = new Set(blocks.flatMap(b => b.v)), keys = blockKeys(blocks);
  const pick = table => Object.fromEntries(keys.filter(k => table[k] !== undefined).map(k => [k, table[k]]));
  return deep({ blocks, points: m.points.filter(p => used.has(p.id)), edges: pick(m.edges), boundary: pick(m.boundary), baffles: pick(m.baffles),
    patches: m.patches, zones: m.zones });
}
/* Add a copy shifted by (dx, dy). It is not joined to anything. Returns the new block ids. */
function pasteObjects(m, clip, dx, dy) {
  const c = deep(clip), point = new Map(), groups = new Map();
  const shift = p => { p.x = +(p.x + dx).toPrecision(12); p.y = +(p.y + dy).toPrecision(12); };
  // new ids in the old order, so the direction of every edge (and its grading) is kept
  c.points.slice().sort((a, b) => a.id - b.id).forEach(p => { point.set(p.id, m.nextId); p.id = m.nextId++; shift(p); m.points.push(p); });
  const key = k => { const [a, b] = ends(k); return ekey(point.get(a), point.get(b)); };
  for (const [k, e] of Object.entries(c.edges)) { if (e.curve) e.curve.pts.forEach(shift); e.t = m.stamp++; m.edges[key(k)] = e; }
  const added = c.blocks.map(b => {
    if (b.group) { if (!groups.has(b.group)) groups.set(b.group, m.nextId++); b.group = groups.get(b.group); }
    b.id = m.nextId++; b.v = b.v.map(v => point.get(v)); m.blocks.push(b);
    if (b.zone && !m.zones[b.zone]) m.zones[b.zone] = c.zones[b.zone];
    return b.id;
  });
  for (const [k, name] of Object.entries(c.boundary)) {
    m.boundary[key(k)] = name;
    if (!m.patches.some(p => p.name === name)) m.patches.push(c.patches.find(p => p.name === name));
  }
  for (const [k, name] of Object.entries(c.baffles)) m.baffles[key(k)] = name;
  sync(m);
  return added;
}

/* Join the corners of an object to any other corners it has been dropped on. */
function weld(m, ids) {
  let joined = 0;
  for (const id of ids) {
    const p = m.points.find(q => q.id === id);
    const o = p && m.points.find(q => !ids.has(q.id) && Math.hypot(q.x - p.x, q.y - p.y) < 1e-9);
    if (o && mergePoints(m, id, o.id)) joined++;
  }
  return joined;
}

/* Triangle as three blocks meeting at the centroid. */
function addTriangle(m, corners) {
  const [A, B, C] = corners;
  const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
  const size = Math.max(Math.hypot(B.x - A.x, B.y - A.y), Math.hypot(C.x - A.x, C.y - A.y), Math.hypot(C.x - B.x, C.y - B.y));
  if (!(Math.abs(area) > 1e-6 * size * size)) return null;
  const mean = list => ({ x: +(list.reduce((s, p) => s + p.x, 0) / list.length).toPrecision(12), y: +(list.reduce((s, p) => s + p.y, 0) / list.length).toPrecision(12) });
  const id = p => addPoint(m, p.x, p.y, 1e-9 * size);
  const v = corners.map(id), mid = [0, 1, 2].map(i => id(mean([corners[i], corners[(i + 1) % 3]]))), o = id(mean(corners));
  const quads = [0, 1, 2].map(i => [v[i], mid[i], o, mid[(i + 2) % 3]]);
  addShape(m, quads);
  sync(m);
  return outlineOf(quads);
}

/* ---------- geometry ---------- */
function circle(a, p, b) {
  const d = 2 * (a.x * (p.y - b.y) + p.x * (b.y - a.y) + b.x * (a.y - p.y));
  const scale = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(p.x - a.x, p.y - a.y);
  if (Math.abs(d) <= 1e-9 * scale || scale === 0) return null;
  const sq = q => q.x * q.x + q.y * q.y;
  const cx = (sq(a) * (p.y - b.y) + sq(p) * (b.y - a.y) + sq(b) * (a.y - p.y)) / d;
  const cy = (sq(a) * (b.x - p.x) + sq(p) * (a.x - b.x) + sq(b) * (p.x - a.x)) / d;
  return { cx, cy, r: Math.hypot(a.x - cx, a.y - cy) };
}

/* Polyline sample of edge a->b, including both ends. */
function samples(m, a, b, num, P) {
  P = P || pmap(m);
  const k = ekey(a, b), [lo, hi] = ends(k), A = P.get(lo), B = P.get(hi);
  const c = m.edges[k] && m.edges[k].curve;
  let out = null;
  if (c && c.type === 'arc') {
    const o = circle(A, c.pts[0], B);
    if (o) {
      const ang = q => Math.atan2(q.y - o.cy, q.x - o.cx), TAU = 2 * Math.PI;
      const t0 = ang(A), toM = (ang(c.pts[0]) - t0 + TAU * 2) % TAU, toB = (ang(B) - t0 + TAU * 2) % TAU;
      const sweep = toM <= toB ? toB : toB - TAU;
      out = [];
      for (let i = 0; i <= num; i++) {
        const t = t0 + sweep * i / num;
        out.push({ x: o.cx + o.r * Math.cos(t), y: o.cy + o.r * Math.sin(t) });
      }
    }
  } else if (c && c.type === 'spline') {
    const q = [A, ...c.pts, B], n = q.length;
    const ext = (i, j) => ({ x: 2 * q[i].x - q[j].x, y: 2 * q[i].y - q[j].y });
    const full = [ext(0, 1), ...q, ext(n - 1, n - 2)];
    const per = Math.max(2, Math.ceil(num / (n - 1)));
    out = [A];
    for (let s = 0; s < n - 1; s++) {
      const [p0, p1, p2, p3] = full.slice(s, s + 4);
      for (let i = 1; i <= per; i++) {
        const t = i / per, t2 = t * t, t3 = t2 * t;
        const f = key => 0.5 * (2 * p1[key] + (p2[key] - p0[key]) * t +
          (2 * p0[key] - 5 * p1[key] + 4 * p2[key] - p3[key]) * t2 +
          (3 * p1[key] - p0[key] - 3 * p2[key] + p3[key]) * t3);
        out.push({ x: f('x'), y: f('y') });
      }
    }
  } else if (c && c.type === 'polyLine') {
    out = [A, ...c.pts, B];
  }
  if (!out) out = [A, B];
  return a === lo ? out : out.slice().reverse();
}

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
function segCross(p1, p2, q1, q2) { // proper crossing only
  const d1 = cross(q1, q2, p1), d2 = cross(q1, q2, p2), d3 = cross(p1, p2, q1), d4 = cross(p1, p2, q2);
  const tol = 1e-12;
  return ((d1 > tol && d2 < -tol) || (d1 < -tol && d2 > tol)) &&
         ((d3 > tol && d4 < -tol) || (d3 < -tol && d4 > tol));
}
function inside(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return { d: Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy), t };
}
const outline = (m, b, P) => blockEdges(b).flatMap(([a, c]) => samples(m, a, c, 24, P).slice(0, -1));

function centre(m, b, P) {
  const mids = blockEdges(b).map(([a, c]) => { const s = samples(m, a, c, 24, P); return s.length === 2 ? { x: (s[0].x + s[1].x) / 2, y: (s[0].y + s[1].y) / 2 } : s[Math.floor(s.length / 2)]; });
  const sum = (list, k) => list.reduce((t, p) => t + p[k], 0);
  const corners = b.v.map(i => P.get(i));
  return { x: sum(mids, 'x') / 2 - sum(corners, 'x') / 4, y: sum(mids, 'y') / 2 - sum(corners, 'y') / 4 };
}

/* ---------- patches ---------- */
function sidePatches(m) {
  if (m.mode === 'axi') return [{ name: 'wedgeBack', type: 'wedge', side: 'back' },
                                { name: 'wedgeFront', type: 'wedge', side: 'front' }];
  if (m.sideType === 'empty') return [{ name: 'frontAndBack', type: 'empty', side: 'both' }];
  if (m.sideType === 'inout') return [{ name: m.sideNames[0], type: 'patch', side: 'back' }, { name: m.sideNames[1], type: 'patch', side: 'front' }];
  const cyc = m.sideType === 'cyclic';
  return [{ name: 'back', type: m.sideType, side: 'back', neighbour: cyc ? 'front' : undefined },
          { name: 'front', type: m.sideType, side: 'front', neighbour: cyc ? 'back' : undefined }];
}

function renamePatch(m, from, to) {
  for (const p of m.patches) { if (p.name === from) p.name = to; if (p.neighbour === from) p.neighbour = to; }
  for (const k in m.boundary) if (m.boundary[k] === from) m.boundary[k] = to;
  m.merge = m.merge.map(pr => pr.map(n => n === from ? to : n));
}

/* ---------- validation ---------- */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
function validate(m) {
  const errors = [], warnings = [];
  const err = (msg, ref) => errors.push({ msg, ref }), warn = (msg, ref) => warnings.push({ msg, ref });
  if (!m.blocks.length) { err('No blocks yet. Draw one with the Rectangle tool.'); return { errors, warnings }; }
  const P = pmap(m), use = edgeUse(m), ch = chains(m), axi = m.mode === 'axi';
  const no = new Map(m.blocks.map((b, i) => [b.id, i]));
  const onAxis = id => axi && Math.abs(P.get(id).y) < EPS;

  if (!(m.scale > 0)) err('Scale must be a positive number.');
  if (axi) {
    if (!(m.wedgeAngle > 0 && m.wedgeAngle < 180)) err('Wedge angle must be between 0 and 180 degrees.');
    else if (m.wedgeAngle > 5) warn('Wedge angles above about 5 degrees are unusual for axisymmetric cases.');
    for (const p of m.points) if (p.y < -EPS) err(`A vertex lies below the axis (r = ${p.y}).`, { point: p.id });
  } else {
    if (!(m.thickness > 0)) err('Extrusion thickness must be positive.');
    if (!(Number.isInteger(m.nz) && m.nz >= 1)) err('nz must be a whole number, 1 or more.');
    const at = new Map();
    let clash = null;
    if (layered(m)) {
      if (m.sideType === 'empty') err('Layers make a 3D mesh, so front and back cannot be empty. Choose inlet and outlet, wall or patch in the Case tab.');
      m.layers.forEach((l, k) => {
        if (!(l.h > 0) || !(Number.isInteger(l.nz) && l.nz >= 1) || !(l.r > 0)) err(`Layer ${k + 1} needs a length and expansion above 0 and a whole number of cells.`);
        if (m.blocks.length && !m.blocks.some(b => present(b, k))) err(`Every block is solid in layer ${k + 1}, so the layer has no cells.`);
      });
      for (const b of m.blocks) if (!m.layers.some((l, k) => present(b, k))) warn(`Block B${no.get(b.id)} is solid in every layer.`, { block: b.id });
      if (!NAME.test(m.obstacle) || sidePatches(m).some(s => s.name === m.obstacle)) err(`The solid-surface patch name "${m.obstacle}" is not valid.`);
      if (Object.keys(m.baffles).length) err('Baffles cannot be combined with layers.');
      if (m.sideType === 'cyclic' && m.blocks.some(b => present(b, 0) !== present(b, m.layers.length - 1))) err('Cyclic ends need the same blocks solid in the first and last layers.');
    } else for (const b of m.blocks) {
      const z = extrusion(m, b), key = [z.z0, z.h, z.nz].join(' ');
      if (!(z.h > 0 && isFinite(z.z0))) err(`Block B${no.get(b.id)} needs a thickness above 0.`, { block: b.id });
      if (!(Number.isInteger(z.nz) && z.nz >= 1)) err(`Block B${no.get(b.id)} needs a whole number of cells in z.`, { block: b.id });
      for (const v of b.v) { if (at.has(v) && at.get(v) !== key) clash = b; else at.set(v, key); }
    }
    if (clash) err(`Block B${no.get(clash.id)} is joined to a block with another thickness, start z or cells in z. Set them again on either block, or move the shapes apart.`, { block: clash.id });
    if (m.sideType === 'empty' && m.nz !== 1 && !layered(m)) err('A 2D case with empty front and back needs nz = 1.');
  }
  if (ch.twisted) err('The blocks form a twisted loop, so edge directions cannot be matched.');

  const polys = new Map();
  m.blocks.forEach((b, i) => {
    const q = b.v.map(id => P.get(id)), ref = { block: b.id };
    let bad = false;
    for (let j = 0; j < 4; j++) {
      const o = q[j], l = Math.hypot(q[(j + 1) % 4].x - o.x, q[(j + 1) % 4].y - o.y) *
        Math.hypot(q[(j + 3) % 4].x - o.x, q[(j + 3) % 4].y - o.y);
      if (!(cross(o, q[(j + 1) % 4], q[(j + 3) % 4]) > 1e-9 * l)) bad = true;
    }
    const curved = blockEdges(b).some(([a, c]) => m.edges[ekey(a, c)].curve);
    const poly = outline(m, b, P); polys.set(b.id, poly);
    if (bad && !curved) err(`Block ${i} is inverted, degenerate or not convex.`, ref);
    else if (bad) warn(`Block ${i} has a reflex or flat corner; check it with checkMesh.`, ref);
    for (let s = 0; s < poly.length; s++) for (let t = s + 2; t < poly.length; t++) {
      if (s === 0 && t === poly.length - 1) continue;
      if (segCross(poly[s], poly[s + 1], poly[t], poly[(t + 1) % poly.length])) {
        err(`Block ${i} has edges that cross each other.`, ref); s = t = poly.length;
      }
    }
  });

  for (const [k, list] of use) {
    if (list.length > 2) err('An edge is shared by more than two blocks.', { edge: k });
    else if (list.length === 2 && list[0].a === list[1].a)
      err(`Blocks ${no.get(list[0].block.id)} and ${no.get(list[1].block.id)} overlap along a shared edge.`, { edge: k });
    const e = m.edges[k], ref = { edge: k };
    if (!(Number.isInteger(e.n) && e.n >= 1)) err('Cell counts must be whole numbers, 1 or more.', ref);
    if (!e.g.length || e.g.some(s => s.length !== 3 || s.some(v => !(v > 0 && isFinite(v)))))
      err('Grading values must be positive numbers.', ref);
    else if (e.n < e.g.length) err('Each grading section needs at least one cell.', ref);
    if (e.curve) {
      const [lo, hi] = ends(k);
      if (onAxis(lo) && onAxis(hi)) err('An edge lying on the axis must be straight.', ref);
      if (!e.curve.pts.length) err('A curved edge needs at least one control point.', ref);
      else if (e.curve.type === 'arc' && !circle(P.get(lo), e.curve.pts[0], P.get(hi)))
        err('The arc point is in line with the edge ends.', ref);
      if (axi && samples(m, lo, hi, 48, P).some(p => p.y < -EPS)) err('A curved edge dips below the axis.', ref);
    }
  }

  // Overlapping or unconnected blocks
  for (let i = 0; i < m.blocks.length; i++) for (let j = i + 1; j < m.blocks.length; j++) {
    const A = polys.get(m.blocks[i].id), B = polys.get(m.blocks[j].id);
    // a point inside the block: the middle of its transfinite map (a plain average can fall outside a curved block)

    let hit = inside(centre(m, m.blocks[i], P), B) || inside(centre(m, m.blocks[j], P), A);
    for (let s = 0; s < A.length && !hit; s++) for (let t = 0; t < B.length; t++)
      if (segCross(A[s], A[(s + 1) % A.length], B[t], B[(t + 1) % B.length])) { hit = true; break; }
    if (hit) err(`Blocks ${i} and ${j} overlap.`, { block: m.blocks[j].id });
  }
  let size = 0;
  for (const p of m.points) for (const q of m.points) size = Math.max(size, Math.hypot(p.x - q.x, p.y - q.y));
  let loose = false;
  for (let i = 0; i < m.points.length; i++) for (let j = i + 1; j < m.points.length; j++)
    if (Math.hypot(m.points[i].x - m.points[j].x, m.points[i].y - m.points[j].y) < 1e-6 * size) loose = true;
  for (const [k, list] of use) {
    if (list.length !== 1) continue;
    const [a, b] = ends(k);
    if (m.edges[k].curve) continue;
    for (const p of m.points) {
      if (p.id === a || p.id === b) continue;
      const h = segDist(p, P.get(a), P.get(b));
      if (h.d < 1e-6 * size && h.t > 1e-6 && h.t < 1 - 1e-6) loose = true;
    }
  }
  if (loose && !m.merge.length) warn('Some blocks touch without sharing vertices. Weld the vertices, or declare a mergePatchPairs entry.');

  // Boundary
  const names = new Set(), side = sidePatches(m), reserved = new Set([...side.map(p => p.name), 'unassigned', 'defaultFaces']);
  const faces = {};
  for (const [k, name] of Object.entries(m.boundary)) {
    const [a, b] = ends(k);
    if (!layered(m) && !(onAxis(a) && onAxis(b))) faces[name] = (faces[name] || 0) + m.edges[k].n * (axi || !use.get(k) ? 1 : extrusion(m, use.get(k)[0].block).nz);
  }
  if (layered(m) && !ch.twisted) for (const f of layerFaces(m)) {
    const [c0, c1, , c3] = f.block.v, count = (p, q) => m.edges[ekey(p, q)].n;
    faces[f.patch] = (faces[f.patch] || 0) + (f.side ? count(f.a, f.b) * m.layers[f.k].nz : count(c0, c1) * count(c0, c3));
  }
  for (const p of m.patches) {
    const ref = { patch: p.name };
    if (!NAME.test(p.name)) err(`Patch name "${p.name}" must use letters, digits and underscores, and not start with a digit.`, ref);
    if (names.has(p.name)) err(`Patch name "${p.name}" is used twice.`, ref);
    if (reserved.has(p.name)) err(`Patch name "${p.name}" is reserved.`, ref);
    names.add(p.name);
    if (!BOUNDARY_TYPES.includes(p.type)) err(`Patch "${p.name}" has an unknown type.`, ref);
    if (!faces[p.name]) warn(`Patch "${p.name}" has no faces and is left out.`, ref);
    if (p.type === 'cyclic') {
      const o = m.patches.find(q => q.name === p.neighbour);
      if (!o || o === p || o.type !== 'cyclic' || o.neighbour !== p.name)
        err(`Cyclic patch "${p.name}" needs a cyclic neighbour that points back to it.`, ref);
      else if ((faces[p.name] || 0) !== (faces[o.name] || 0) || !faces[p.name])
        err(`Cyclic patches "${p.name}" and "${o.name}" need the same, non-zero number of faces.`, ref);
    }
  }
  if (m.sideType === 'inout' && !axi) {
    const [a, b] = m.sideNames;
    if (a === b || ![a, b].every(n => NAME.test(n)) || [a, b].some(n => names.has(n))) err('The inlet and outlet end patches need two valid names not used by other patches.');
  }
  const used = new Set(m.blocks.map(b => b.zone).filter(Boolean));
  for (const z of used) {
    const info = m.zones[z] || { kind: 'fluid' };
    if (!NAME.test(z)) err(`Zone name "${z}" must use letters, digits and underscores.`);
    if (info.kind === 'porous' && !(info.dp > 0 && info.eps > 0 && info.eps < 1)) err(`Porous zone "${z}" needs a particle diameter above 0 and porosity between 0 and 1.`);
    if (info.kind === 'porous' && m.multiRegion) err('Porous zones cannot yet be combined with multi-region export.');
    if (info.source && !(NAME.test(info.source.field) && isFinite(info.source.value))) err(`The source in zone "${z}" needs a field name and a number.`);
  }
  if (m.multiRegion) {
    if (m.blocks.some(b => !b.zone)) err('Multi-region export needs every block to be in a named zone.');
    if (used.size < 2) err('Multi-region export needs at least two zones.');
    if (m.merge.length) err('Multi-region export cannot be combined with mergePatchPairs here.');
  }
  const bnames = new Set(Object.values(m.baffles));
  for (const n of bnames)
    if (!NAME.test(n) || [n, n + '_a', n + '_b'].some(x => names.has(x) || reserved.has(x))) err(`Baffle name "${n}" is invalid or already used by a patch.`);
  const free = [...use].filter(([k, l]) => l.length === 1 && !m.boundary[k] && !ends(k).every(onAxis));
  if (free.length) warn(`${free.length} outer edge(s) have no patch. They are exported as "unassigned" (type patch).`, { edge: free[0][0] });
  const seen = new Set();
  for (const [a, b] of m.merge) {
    if (a === b || !faces[a] || !faces[b]) err(`mergePatchPairs (${a} ${b}) needs two different patches that have faces.`);
    if (seen.has(a) || seen.has(b)) err(`mergePatchPairs: a patch appears in more than one pair.`);
    seen.add(a); seen.add(b);
  }
  return { errors, warnings };
}

/* ---------- export ---------- */
const num = v => { const r = Number(v.toPrecision(12)); return String(Object.is(r, -0) ? 0 : r); };
const vec = c => `(${c.map(num).join(' ')})`;

function gradingText(g) {
  if (g.length === 1) return num(g[0][2]);
  return `(${g.map(vec).join(' ')})`;
}

function exportDict(m) {
  sync(m);
  const P = pmap(m), use = edgeUse(m), axi = m.mode === 'axi', n = m.points.length;
  const h = m.wedgeAngle * Math.PI / 360;
  const onAxis = id => axi && Math.abs(P.get(id).y) < EPS;
  const to3 = (p, front) => axi
    ? [p.x, Math.abs(p.y) < EPS ? 0 : p.y * Math.cos(h), Math.abs(p.y) < EPS ? 0 : (front ? 1 : -1) * p.y * Math.sin(h)]
    : [p.x, p.y, front ? height.get(p.id)[1] : height.get(p.id)[0]];
  if (layered(m)) return exportLayered(m);
  const verts = [], back = new Map(), front = new Map();
  const height = new Map();
  for (const b of m.blocks) { const z = extrusion(m, b); for (const v of b.v) height.set(v, [z.z0, z.z0 + z.h]); }
  for (const p of m.points) { back.set(p.id, verts.length); verts.push(to3(p, false)); }
  for (const p of m.points) {
    if (onAxis(p.id)) front.set(p.id, back.get(p.id));
    else { front.set(p.id, verts.length); verts.push(to3(p, true)); }
  }

  const out = dictHead(m);
  verts.forEach((v, i) => out.push(`    ${vec(v).padEnd(36)} // ${i}`));
  out.push(');', '', 'blocks', '(');
  m.blocks.forEach((b, i) => {
    const ids = [...b.v.map(x => back.get(x)), ...b.v.map(x => front.get(x))];
    const [a, c1, c, d] = b.v;
    const nx = m.edges[ekey(a, c1)].n, ny = m.edges[ekey(a, d)].n, nz = extrusion(m, b).nz;
    const along = (p, q) => { const g = m.edges[ekey(p, q)].g; return p < q ? g : flipGrading(g); };
    out.push(`    // block ${i}`,
      `    hex (${ids.join(' ')})${b.zone ? ' ' + b.zone : ''} (${nx} ${ny} ${nz}) simpleGrading (${gradingText(along(a, c1))} ${gradingText(along(a, d))} 1)`);
  });
  out.push(');', '', 'edges', '(');
  for (const [k, e] of Object.entries(m.edges)) {
    if (!e.curve) continue;
    const [lo, hi] = ends(k);
    for (const f of [false, true]) {
      const map = f ? front : back, pts = e.curve.pts.map(p => vec(to3({ x: p.x, y: p.y, id: lo }, f)));
      const head = `    ${e.curve.type} ${map.get(lo)} ${map.get(hi)} `;
      out.push(head + (e.curve.type === 'arc' ? pts[0] : `(${pts.join(' ')})`));
    }
  }
  out.push(');', '', 'boundary', '(');

  const patches = m.patches.map(p => ({ ...p, faces: [] }));
  const free = { name: 'unassigned', type: 'patch', faces: [] };
  for (const [k, list] of use) {
    if (list.length !== 1) continue;           // internal faces are never written
    const { a, b } = list[0];
    if (onAxis(a) && onAxis(b)) continue;      // zero-area faces on the axis
    const target = patches.find(p => p.name === m.boundary[k]) || free;
    target.faces.push([back.get(a), back.get(b), front.get(b), front.get(a)]);
  }
  const sides = sidePatches(m).map(s => ({ ...s, faces: [] }));
  for (const bl of m.blocks) {
    const [a, b, c, d] = bl.v;
    for (const s of sides) {
      if (s.side !== 'front') s.faces.push([a, d, c, b].map(x => back.get(x)));
      if (s.side !== 'back') s.faces.push([a, b, c, d].map(x => front.get(x)));
    }
  }
  return dictTail(m, out, [...patches, free, ...sides]);
}
function dictHead(m) {
  return ['FoamFile', '{', '    version     2.0;', '    format      ascii;', '    class       dictionary;',
    '    object      blockMeshDict;', '}', '',
    '// Generated by BlockMesh Studio. Edit the project (.json) file, not this one.', '',
    `convertToMeters ${num(m.scale)};`, '', 'vertices', '('];
}
function dictTail(m, out, patches) {
  for (const p of patches) {
    if (!p.faces.length) continue;
    out.push(`    ${p.name}`, '    {', `        type ${p.type};`);
    if (p.type === 'cyclic') out.push(`        neighbourPatch ${p.neighbour};`);
    out.push('        faces', '        (', ...p.faces.map(f => `            (${f.join(' ')})`), '        );', '    }');
  }
  out.push(');', '', 'mergePatchPairs', '(', ...m.merge.map(p => `    (${p[0]} ${p[1]})`), ');', '');
  return out.join('\n');
}
function exportLayered(m) {
  const P = pmap(m), z = levels(m), L = m.layers.length, use = edgeUse(m);
  const verts = [], id = z.map(() => new Map());
  // only the points that a block with cells touches, level by level
  z.forEach((h, level) => {
    const used = new Set(m.blocks.filter(b => (level > 0 && present(b, level - 1)) || (level < L && present(b, level))).flatMap(b => b.v));
    for (const p of m.points) if (used.has(p.id)) { id[level].set(p.id, verts.length); verts.push([p.x, p.y, h]); }
  });
  const out = dictHead(m);
  verts.forEach((v, i) => out.push(`    ${vec(v).padEnd(36)} // ${i}`));
  out.push(');', '', 'blocks', '(');
  m.layers.forEach((layer, k) => m.blocks.forEach((b, i) => {
    if (!present(b, k)) return;
    const [a, c1, , d] = b.v;
    const along = (p, q) => { const g = m.edges[ekey(p, q)].g; return p < q ? g : flipGrading(g); };
    out.push(`    // block ${i}, layer ${k + 1}`,
      `    hex (${[...b.v.map(v => id[k].get(v)), ...b.v.map(v => id[k + 1].get(v))].join(' ')})${b.zone ? ' ' + b.zone : ''} (${m.edges[ekey(a, c1)].n} ${m.edges[ekey(a, d)].n} ${layer.nz}) simpleGrading (${gradingText(along(a, c1))} ${gradingText(along(a, d))} ${num(layer.r)})`);
  }));
  out.push(');', '', 'edges', '(');
  for (const [k, e] of Object.entries(m.edges)) {
    if (!e.curve) continue;
    const [lo, hi] = ends(k), list = use.get(k);
    z.forEach((h, level) => {
      if (!list.some(u => (level > 0 && present(u.block, level - 1)) || (level < L && present(u.block, level)))) return;
      const pts = e.curve.pts.map(p => vec([p.x, p.y, h]));
      out.push(`    ${e.curve.type} ${id[level].get(lo)} ${id[level].get(hi)} ` + (e.curve.type === 'arc' ? pts[0] : `(${pts.join(' ')})`));
    });
  }
  out.push(');', '', 'boundary', '(');
  const patches = layerPatches(m).map(p => ({ ...p, faces: [] }));
  for (const f of layerFaces(m)) {
    const [a, b, c, d] = f.block.v;
    const ids = f.side ? [id[f.k].get(f.a), id[f.k].get(f.b), id[f.k + 1].get(f.b), id[f.k + 1].get(f.a)]
      : (f.up ? [a, b, c, d] : [a, d, c, b]).map(v => id[f.level].get(v));
    patches.find(p => p.name === f.patch).faces.push(ids);
  }
  return dictTail(m, out, patches);
}
/* Patches of a layered mesh that have faces, in writing order. */
function layerPatches(m) {
  const has = new Set(layerFaces(m).map(f => f.patch));
  const all = m.patches.map(p => ({ name: p.name, type: p.type, neighbour: p.neighbour }));
  if (!all.some(p => p.name === m.obstacle)) all.push({ name: m.obstacle, type: 'wall' });
  all.push({ name: 'unassigned', type: 'patch' }, ...sidePatches(m).map(s => ({ name: s.name, type: s.type, neighbour: s.neighbour })));
  return all.filter(p => has.has(p.name));
}

/* Patches that exist in the finished mesh, with their types. */
function patchList(m) {
  if (layered(m)) return layerPatches(m);
  const use = edgeUse(m), P = pmap(m), out = [], has = new Set();
  let free = false;
  for (const [k, l] of use) {
    if (l.length !== 1 || ends(k).every(i => m.mode === 'axi' && Math.abs(P.get(i).y) < EPS)) continue;
    if (m.boundary[k]) has.add(m.boundary[k]); else free = true;
  }
  for (const p of m.patches) if (has.has(p.name)) out.push({ name: p.name, type: p.type, neighbour: p.neighbour });
  if (free) out.push({ name: 'unassigned', type: 'patch' });
  for (const n of new Set(Object.values(m.baffles))) out.push({ name: n + '_a', type: 'wall' }, { name: n + '_b', type: 'wall' });
  return out.concat(sidePatches(m).map(s => ({ name: s.name, type: s.type, neighbour: s.neighbour })));
}

/* ---------- project files ---------- */
function load(text) {
  const d = JSON.parse(text);
  if (!d || d.format !== 'blockmesh-studio') throw new Error('This is not a BlockMesh Studio project file.');
  if (d.version !== 1) throw new Error('This project was saved by a different version.');
  const m = Object.assign(newModel(), d);
  const P = pmap(m);
  if (!Array.isArray(m.points) || m.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isInteger(p.id))
      || !Array.isArray(m.blocks) || m.blocks.some(b => !Array.isArray(b.v) || b.v.length !== 4 || b.v.some(i => !P.has(i)))
      || !Array.isArray(m.patches) || !Array.isArray(m.merge) || typeof m.edges !== 'object' || typeof m.boundary !== 'object')
    throw new Error('The project file is damaged.');
  if (!Array.isArray(m.layers) || m.layers.some(l => !l || !Number.isFinite(l.h))) throw new Error('The project file is damaged.');
  if (typeof m.zones !== 'object' || typeof m.baffles !== 'object' || typeof m.fields !== 'object') throw new Error('The project file is damaged.');
  sync(m);
  return m;
}

/* Cell-face positions (0..1) along an edge, following blockMesh's grading rule. */
function divisions(n, g) {
  const tl = g.reduce((s, x) => s + x[0], 0), tc = g.reduce((s, x) => s + x[1], 0);
  const counts = g.map(x => Math.max(1, Math.round(n * x[1] / tc)));
  let big = counts.indexOf(Math.max(...counts));
  counts[big] = Math.max(1, counts[big] + n - counts.reduce((s, x) => s + x, 0));
  const out = [0];
  let start = 0;
  g.forEach((sec, i) => {
    const len = sec[0] / tl, c = counts[i], q = c > 1 ? Math.pow(sec[2], 1 / (c - 1)) : 1;
    const total = Math.abs(q - 1) < 1e-12 ? c : (Math.pow(q, c) - 1) / (q - 1);
    let x = 0, w = 1;
    for (let j = 0; j < c; j++) { x += w; w *= q; out.push(start + len * x / total); }
    start += len;
  });
  return out;
}

/* ---------- near-wall sizing ---------- */
/* First-cell HEIGHT for a target y+ at the cell centre (hence the factor 2).
   flow 'plate': external flat plate, Cf = 0.027 Re^-1/7 with Re on the development length.
   flow 'duct': internal flow, Petukhov friction factor with Re on the hydraulic diameter. */
function firstCell({ U, nu, L, yPlus, flow }) {
  if (![U, nu, L, yPlus].every(v => v > 0 && isFinite(v))) return null;
  const Re = U * L / nu;
  if (Re < 3000) return { Re, laminar: true };
  const Cf = flow === 'duct' ? Math.pow(0.79 * Math.log(Re) - 1.64, -2) / 4 : 0.027 / Math.pow(Re, 1 / 7);
  const uTau = U * Math.sqrt(Cf / 2);
  return { Re, Cf, uTau, height: 2 * yPlus * nu / uTau };
}

const series = (r, n) => Math.abs(r - 1) < 1e-12 ? n : (Math.pow(r, n) - 1) / (r - 1);
/* n cells of geometric growth starting at h that exactly fill len; returns r >= 1. */
function solveRatio(h, len, n) {
  if (n * h >= len) return 1;
  let lo = 1, hi = 2;
  while (h * series(hi, n) < len) hi *= 2;
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (h * series(mid, n) < len) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

/* Cells and grading for an edge of length `length`, first cell `height` at the wall end(s),
   growth no more than `ratio`, and optionally no cell larger than about `maxSize`.
   wall: 'start' | 'end' | 'both', relative to the direction the grading is given in. */
function wallGrading({ length, height, ratio, maxSize, wall }) {
  if (![length, height, ratio].every(v => v > 0 && isFinite(v)) || ratio < 1) return null;
  const span = wall === 'both' ? length / 2 : length;
  if (height >= span / 2) return { error: 'The first cell is too tall for this edge: lower the target y+ or lengthen the block.' };
  let layer = span, k, r, core = 0;
  const limit = maxSize > 0 ? Math.max(maxSize, height) : Infinity;
  const grow = ratio > 1.0001 ? ratio : 1.0001;
  const toSpan = Math.ceil(Math.log(1 + span * (grow - 1) / height) / Math.log(grow));
  const toLimit = isFinite(limit) ? 1 + Math.ceil(Math.log(limit / height) / Math.log(grow) - 1e-9) : Infinity;
  if (toLimit < toSpan && height * series(grow, toLimit) < span) {
    k = toLimit; r = grow; layer = height * series(r, k);
    core = Math.max(1, Math.ceil((span - layer) / (height * Math.pow(r, k - 1)) - 1e-9));
  } else { k = Math.max(2, toSpan); r = solveRatio(height, span, k); }
  const half = k + core, E = Math.pow(r, k - 1);
  if (half * (wall === 'both' ? 2 : 1) > 5000) return { error: 'This needs more than 5000 cells on one edge. Raise the growth ratio or target y+.' };
  // sections listed from the wall
  let sec = core ? [[layer / span, k / half, E], [1 - layer / span, core / half, 1]] : [[1, 1, E]];
  let g = sec;
  if (wall === 'end') g = flipGrading(sec);
  if (wall === 'both') g = sec.concat(flipGrading(sec)).map(x => [x[0] / 2, x[1] / 2, x[2]]);
  return { n: wall === 'both' ? 2 * half : half, g, ratio: r, layers: k };
}

/* Which ends of edge k sit on a wall patch (relative to low -> high id). */
function wallEnds(m, k) {
  const walls = new Set(m.patches.filter(p => p.type === 'wall').map(p => p.name)), use = edgeUse(m);
  const at = id => Object.entries(m.boundary).some(([e, name]) => e !== k && walls.has(name) && ends(e).includes(id)
    && use.get(e).some(u => use.get(k).some(v => v.block === u.block)));
  const [lo, hi] = ends(k), a = at(lo), b = at(hi);
  return a && b ? 'both' : a ? 'start' : b ? 'end' : null;
}

/* ---------- preview grid (transfinite interpolation; blockMesh defines the real points) ---------- */
function along(poly, len, t) {
  const d = t * len[len.length - 1];
  let lo = 1, hi = poly.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (len[mid] < d) lo = mid + 1; else hi = mid; }
  const i = lo, f = (d - len[i - 1]) / ((len[i] - len[i - 1]) || 1);
  return { x: poly[i - 1].x + (poly[i].x - poly[i - 1].x) * f, y: poly[i - 1].y + (poly[i].y - poly[i - 1].y) * f };
}
function arcLength(poly) {
  const len = [0];
  for (let i = 1; i < poly.length; i++) len.push(len[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y));
  return len;
}
const edgeLength = (m, k) => { const [a, b] = ends(k); const l = arcLength(samples(m, a, b, 96)); return l[l.length - 1]; };
/* Node positions 0..1 along edge p->q. */
function edgeDivisions(m, p, q, cap) {
  const e = m.edges[ekey(p, q)], t = divisions(Math.min(e.n, cap || 400), e.g);
  return p < q ? t : t.map(v => 1 - v).reverse();
}
function blockGrid(m, bl, cap) {
  const [a, b, c, d] = bl.v, P = pmap(m);
  const side = (p, q) => { const pts = samples(m, p, q, 96, P); return { pts, len: arcLength(pts) }; };
  const bottom = side(a, b), top = side(d, c), left = side(a, d), right = side(b, c);
  const u0 = edgeDivisions(m, a, b, cap), u1 = edgeDivisions(m, d, c, cap), v0 = edgeDivisions(m, a, d, cap), v1 = edgeDivisions(m, b, c, cap);
  const at = (s, t) => along(s.pts, s.len, t);
  const A = P.get(a), B = P.get(b), C = P.get(c), D = P.get(d), rows = [];
  for (let i = 0; i < u0.length; i++) {
    const pb = at(bottom, u0[i]), pt = at(top, u1[i]), col = [];
    for (let j = 0; j < v0.length; j++) {
      const u = u0[i] * (1 - v0[j]) + u1[i] * v0[j], v = v0[j] * (1 - u0[i]) + v1[j] * u0[i];
      const pl = at(left, v0[j]), pr = at(right, v1[j]);
      const f = k => (1 - v) * pb[k] + v * pt[k] + (1 - u) * pl[k] + u * pr[k]
        - ((1 - u) * (1 - v) * A[k] + u * (1 - v) * B[k] + u * v * C[k] + (1 - u) * v * D[k]);
      col.push({ x: f('x'), y: f('y') });
    }
    rows.push(col);
  }
  return rows;
}

const api = { layered, present, levels, setSolid, addLayer, removeLayer, layerFaces, extrusion, setExtrusion, addCircle, addRing, bounds, hasCurves, transformObjects, scaleObjects, rotateObjects, mirrorObjects, objectBlocks, outlineKeys, objectPoints, group, ungroup, removeBlocks, copyObjects, pasteObjects, weld, addTriangle, centre, patchList, vec, num, firstCell, wallGrading, wallEnds, blockGrid, edgeDivisions, edgeLength, PATCH_TYPES, BOUNDARY_TYPES, SIDE_TYPES, newModel, ekey, ends, pmap, blockEdges, chains, sync,
  setDiscretisation, edgeData, edgeUse, addPoint, addBlock, removeBlock, mergePoints, orient, circle,
  samples, inside, segDist, sidePatches, renamePatch, validate, exportDict, load, divisions, flipGrading, clone };
if (typeof module !== 'undefined') module.exports = api; else root.BM = api;
})(this);
