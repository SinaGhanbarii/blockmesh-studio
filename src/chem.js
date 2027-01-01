/* Chemical engineering helpers: layer sizing, case files, grid study, templates, zip. */
(function (root) {
'use strict';
const BM = typeof require !== 'undefined' ? require('./core.js') : root.BM;
const { vec, num } = BM;

/* ---------- correlations ---------- */
/* First cell height resolving velocity and, when asked, the thinner thermal / species layers. */
function layerHeight(o) {
  const r = BM.firstCell(o);
  if (!r) return null;
  const thin = x => x > 1 ? Math.pow(x, -1 / 3) : 1;
  const factor = Math.min(o.resolve === 'heat' || o.resolve === 'both' ? thin(o.Pr) : 1,
                          o.resolve === 'species' || o.resolve === 'both' ? thin(o.Sc) : 1);
  if (r.laminar) { // boundary layer thickness split into about 10 cells
    const delta = o.flow === 'duct' ? o.L / 2 : 5 * o.L / Math.sqrt(r.Re);
    return { Re: r.Re, laminar: true, factor, delta, height: delta * factor / 10 };
  }
  const resolved = o.yPlus <= 5;
  return { ...r, factor: resolved ? factor : 1, wallFunctions: !resolved, height: r.height * (resolved ? factor : 1) };
}
/* OpenFOAM DarcyForchheimer coefficients equivalent to the Ergun equation (superficial velocity). */
function ergun(dp, eps) {
  return { d: 150 * (1 - eps) ** 2 / (eps ** 3 * dp * dp), f: 3.5 * (1 - eps) / (eps ** 3 * dp) };
}
function turbulence({ U, nu, L }) {
  const Re = U * L / nu, I = 0.16 * Math.pow(Re, -1 / 8), l = 0.07 * L, k = 1.5 * (U * I) ** 2, C = Math.pow(0.09, 0.25);
  return { Re, I, l, k, epsilon: C ** 3 * k ** 1.5 / l, omega: Math.sqrt(k) / (C * l) };
}
function numbers({ U, nu, L, alpha, D, kr }) {
  const Re = U * L / nu, out = { Re };
  if (alpha > 0) { out.Pr = nu / alpha; out.PeHeat = U * L / alpha; }
  if (D > 0) { out.Sc = nu / D; out.PeMass = U * L / D; }
  if (kr > 0) { out.DaI = kr * L / U; if (D > 0) out.DaII = kr * L * L / D; }
  return out;
}

/* ---------- a rectangular body inside a round pipe ---------- */
function bodyInPipe({ R, length, width, height, start, bodyLength, cell }) {
  const half = Math.hypot(width, height) / 2, end = length - start - bodyLength;
  if (!([R, length, width, height, bodyLength, cell].every(v => v > 0) && half < 0.9 * R && start >= 0 && end > -1e-9 * length)) return null;
  const m = BM.newModel();
  const g = m.nextId++, count = s => Math.max(2, Math.round(s / cell));
  m.sideType = 'inout'; m.thickness = length; m.obstacle = 'body';
  const a = Math.atan2(height, width), angles = [Math.PI + a, 2 * Math.PI - a, a, Math.PI - a];
  const at = (r, t) => [+(r * Math.cos(t)).toPrecision(12), +(r * Math.sin(t)).toPrecision(12)];
  const id = p => BM.addPoint(m, p[0], p[1], 1e-9 * R);
  const inner = angles.map(t => id(at(half, t))), outer = angles.map(t => id(at(R, t)));
  const block = ids => { m.blocks.push({ id: m.nextId++, v: BM.orient(m, ids), group: g }); return m.blocks[m.blocks.length - 1]; };
  const core = block(inner.slice());
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    block([inner[i], outer[i], outer[j], inner[j]]);
    const mid = at(R, angles[i] + ((angles[j] - angles[i] + 2 * Math.PI) % (2 * Math.PI)) / 2);
    BM.edgeData(m, BM.ekey(outer[i], outer[j])).curve = { type: 'arc', pts: [{ x: mid[0], y: mid[1] }] };
  }
  BM.sync(m);
  const set = (i, j, n) => BM.setDiscretisation(m, BM.ekey(i, j), { n, g: [[1, 1, 1]] });
  set(inner[0], inner[1], count(width)); set(inner[1], inner[2], count(height)); set(inner[0], outer[0], count(R - half));
  const parts = [start, bodyLength, Math.max(0, end)];
  parts.forEach((h, i) => { if (h > 1e-9 * length) m.layers.push({ h: +h.toPrecision(12), nz: count(h), r: 1 }); });
  core.off = [start > 1e-9 * length ? 1 : 0];
  m.patches.push({ name: 'pipeWall', type: 'wall' });
  for (let i = 0; i < 4; i++) m.boundary[BM.ekey(outer[i], outer[(i + 1) % 4])] = 'pipeWall';
  BM.sync(m);
  return m;
}

/* ---------- grid independence ---------- */
function refine(m, factor) {
  const r = BM.clone(m);
  for (const e of Object.values(r.edges)) e.n = Math.max(e.g.length, Math.round(e.n * factor));
  r.layers.forEach(l => { l.nz = Math.max(1, Math.round(l.nz * factor)); });
  if (r.mode !== 'axi' && r.sideType !== 'empty') {
    r.nz = Math.max(1, Math.round(r.nz * factor));
    r.blocks.forEach(b => { if (b.nz !== undefined) b.nz = Math.max(1, Math.round(b.nz * factor)); });
  }
  return r;
}
function cellCount(m) {
  return m.blocks.reduce((s, b) => {
    const [a, c, , d] = b.v;
    return s + m.edges[BM.ekey(a, c)].n * m.edges[BM.ekey(a, d)].n * BM.extrusion(m, b).nz;
  }, 0);
}
/* Grid Convergence Index after Celik et al. (2008). Index 1 is the finest mesh. */
function gci({ N1, N2, N3, f1, f2, f3, dim }) {
  if (![N1, N2, N3, f1, f2, f3].every(Number.isFinite) || !(N1 > N2 && N2 > N3 && N3 > 0)) return { error: 'Enter three values and cell counts with fine > medium > coarse.' };
  const r21 = Math.pow(N1 / N2, 1 / dim), r32 = Math.pow(N2 / N3, 1 / dim), e21 = f2 - f1, e32 = f3 - f2;
  if (e21 === 0 || e32 === 0) return { error: 'Two meshes give the same value, so an order cannot be computed.' };
  const s = Math.sign(e32 / e21);
  let p = Math.abs(Math.log(Math.abs(e32 / e21))) / Math.log(r21), ok = false;
  for (let i = 0; i < 200; i++) {
    const q = Math.log((r21 ** p - s) / (r32 ** p - s));
    const next = Math.abs(Math.log(Math.abs(e32 / e21)) + q) / Math.log(r21);
    if (!Number.isFinite(next)) break;
    if (Math.abs(next - p) < 1e-10) { p = next; ok = true; break; }
    p = 0.5 * (p + next);
  }
  if (!ok || !(p > 0)) return { error: 'The order of convergence did not settle. Check the values or use more different meshes.' };
  const k = r21 ** p - 1;
  return { r21, r32, p, extrapolated: (r21 ** p * f1 - f2) / k, gci: f1 !== 0 ? 125 * Math.abs((f1 - f2) / f1) / k : NaN, oscillatory: s < 0 };
}

/* ---------- case files ---------- */
const header = (cls, object) => `FoamFile\n{\n    version     2.0;\n    format      ascii;\n    class       ${cls};\n    object      ${object};\n}\n\n`;

function baffleSTL(m, name) {
  const P = BM.pmap(m), axi = m.mode === 'axi', out = [`solid ${name}`];
  const h = m.wedgeAngle * Math.PI / 360 * 1.2, use = BM.edgeUse(m);
  let z = null;
  const at = (q, side) => (axi ? [q.x, q.y * Math.cos(side * h), q.y * Math.sin(side * h)] : [q.x, q.y, z.z0 + (side < 0 ? -0.1 : 1.1) * z.h]).map(v => v * m.scale);
  const tri = (a, b, c) => out.push('facet normal 0 0 0', 'outer loop', ...[a, b, c].map(v => `vertex ${v.map(num).join(' ')}`), 'endloop', 'endfacet');
  for (const [k, n] of Object.entries(m.baffles)) {
    if (n !== name) continue;
    z = BM.extrusion(m, use.get(k)[0].block);
    const [a, b] = BM.ends(k), pts = BM.samples(m, a, b, m.edges[k].curve ? 200 : 1, P);
    for (let i = 0; i < pts.length - 1; i++) {
      tri(at(pts[i], -1), at(pts[i + 1], -1), at(pts[i + 1], 1));
      tri(at(pts[i], -1), at(pts[i + 1], 1), at(pts[i], 1));
    }
  }
  out.push(`endsolid ${name}`, '');
  return out.join('\n');
}

function fvOptions(m, zones) {
  let out = header('dictionary', 'fvOptions');
  for (const z of zones) {
    const info = m.zones[z];
    if (info.kind === 'porous') {
      const c = ergun(info.dp, info.eps);
      out += `// Ergun: particle diameter ${num(info.dp)} m, porosity ${num(info.eps)}\n${z}_porosity\n{\n    type            explicitPorositySource;\n    active          true;\n    explicitPorositySourceCoeffs\n    {\n        selectionMode   cellZone;\n        cellZone        ${z};\n        type            DarcyForchheimer;\n        d               ${vec([c.d, c.d, c.d])};\n        f               ${vec([c.f, c.f, c.f])};\n        coordinateSystem\n        {\n            origin      (0 0 0);\n            e1          (1 0 0);\n            e2          (0 1 0);\n        }\n    }\n}\n\n`;
    }
    if (info.source) {
      out += `// Source per unit volume, in the units of the ${info.source.field} equation\n${z}_source\n{\n    type            scalarSemiImplicitSource;\n    active          true;\n    scalarSemiImplicitSourceCoeffs\n    {\n        selectionMode   cellZone;\n        cellZone        ${z};\n        volumeMode      specific;\n        injectionRateSuSp\n        {\n            ${info.source.field.padEnd(12)}(${num(info.source.value)} 0);\n        }\n    }\n}\n\n`;
    }
  }
  return out;
}

const FIELDS = {
  U: { cls: 'volVectorField', dim: '[0 1 -1 0 0 0 0]', init: '(0 0 0)' },
  p: { cls: 'volScalarField', dim: '[0 2 -2 0 0 0 0]', init: '0' },
  T: { cls: 'volScalarField', dim: '[0 0 0 1 0 0 0]', init: '300' },
  C: { cls: 'volScalarField', dim: '[0 0 0 0 0 0 0]', init: '0' },
  k: { cls: 'volScalarField', dim: '[0 2 -2 0 0 0 0]', init: '0.01' },
  epsilon: { cls: 'volScalarField', dim: '[0 2 -3 0 0 0 0]', init: '0.01' },
  omega: { cls: 'volScalarField', dim: '[0 0 -1 0 0 0 0]', init: '1' },
  nut: { cls: 'volScalarField', dim: '[0 2 -1 0 0 0 0]', init: '0' }
};
const CONSTRAINT = ['empty', 'wedge', 'symmetry', 'symmetryPlane', 'cyclic'];
const WALL_FUNCTION = { k: 'kqRWallFunction', epsilon: 'epsilonWallFunction', omega: 'omegaWallFunction', nut: 'nutkWallFunction' };
const BC_CHOICES = ['fixedValue', 'zeroGradient', 'fixedGradient', 'inletOutlet', 'noSlip', 'calculated', 'wallFunction'];

/* Suggested condition before the user edits it. */
function defaultBC(field, patch, data) {
  const inlet = /^inlet/i.test(patch.name), outlet = /^outlet/i.test(patch.name), wall = patch.type === 'wall';
  const v = data.init;
  if (field === 'nut') return wall ? { type: 'wallFunction', value: '0' } : { type: 'calculated', value: '0' };
  if (field === 'p') return outlet ? { type: 'fixedValue', value: '0' } : { type: 'zeroGradient', value: v };
  if (wall && field === 'U') return { type: 'noSlip', value: v };
  if (wall && WALL_FUNCTION[field]) return { type: 'wallFunction', value: v };
  return inlet ? { type: 'fixedValue', value: v } : { type: 'zeroGradient', value: v };
}
const fieldInit = (m, f) => (m.fields[f] && m.fields[f].init) || FIELDS[f].init;
function bcFor(m, field, patch) {
  const set = m.fields[field] && m.fields[field].bc[patch.name];
  return set || defaultBC(field, patch, { init: fieldInit(m, field) });
}
const VALUE = /^(-?[0-9.]+([eE][-+]?[0-9]+)?|\( *-?[0-9.eE+-]+ +-?[0-9.eE+-]+ +-?[0-9.eE+-]+ *\))$/;

function fieldFile(m, field) {
  const d = FIELDS[field], init = fieldInit(m, field);
  let out = header(d.cls, field) + `// Incompressible-solver units. Check against your solver.\ndimensions      ${d.dim};\n\ninternalField   uniform ${init};\n\nboundaryField\n{\n`;
  for (const p of BM.patchList(m)) {
    const lines = [];
    if (CONSTRAINT.includes(p.type)) lines.push(`type            ${p.type};`);
    else {
      const bc = bcFor(m, field, p);
      if (bc.type === 'wallFunction') lines.push(`type            ${WALL_FUNCTION[field] || 'zeroGradient'};`, ...(WALL_FUNCTION[field] ? [`value           uniform ${bc.value};`] : []));
      else if (bc.type === 'fixedValue' || bc.type === 'calculated') lines.push(`type            ${bc.type};`, `value           uniform ${bc.value};`);
      else if (bc.type === 'fixedGradient') lines.push('type            fixedGradient;', `gradient        uniform ${bc.value};`);
      else if (bc.type === 'inletOutlet') lines.push('type            inletOutlet;', `inletValue      uniform ${bc.value};`, `value           uniform ${bc.value};`);
      else lines.push(`type            ${bc.type};`);
    }
    out += `    ${p.name}\n    {\n${lines.map(l => '        ' + l).join('\n')}\n    }\n`;
  }
  return out + '}\n';
}

function fieldErrors(m) {
  const bad = [];
  for (const f of Object.keys(m.fields)) {
    if (!FIELDS[f]) { bad.push('Unknown field ' + f); continue; }
    if (!VALUE.test(fieldInit(m, f))) bad.push(`${f}: the initial value is not a number or (x y z) vector.`);
    for (const p of BM.patchList(m)) if (!CONSTRAINT.includes(p.type)) {
      const bc = bcFor(m, f, p);
      if (!BC_CHOICES.includes(bc.type) || !VALUE.test(bc.value)) bad.push(`${f} on ${p.name}: the value is not a number or (x y z) vector.`);
    }
  }
  return bad;
}

/* Every file the project describes, as [{path, text}]. */
function caseFiles(m) {
  const files = [{ path: 'system/blockMeshDict', text: BM.exportDict(m) }], run = ['blockMesh'];
  const zones = [...new Set(m.blocks.map(b => b.zone).filter(Boolean))];
  const baffles = [...new Set(Object.values(m.baffles))];
  if (baffles.length) {
    let d = header('dictionary', 'createBafflesDict') + 'internalFacesOnly true;\n\nbaffles\n{\n';
    for (const n of baffles) {
      files.push({ path: `constant/triSurface/${n}.stl`, text: baffleSTL(m, n) });
      d += `    ${n}\n    {\n        type        searchableSurface;\n        surface     triSurfaceMesh;\n        name        ${n}.stl;\n        patches\n        {\n            master { name ${n}_a; type wall; }\n            slave  { name ${n}_b; type wall; }\n        }\n    }\n`;
    }
    files.push({ path: 'system/createBafflesDict', text: d + '}\n' });
    run.push('createBaffles -overwrite');
  }
  const withOptions = zones.filter(z => m.zones[z] && (m.zones[z].kind === 'porous' || m.zones[z].source));
  if (m.multiRegion) {
    const solid = zones.filter(z => m.zones[z] && m.zones[z].kind === 'solid'), fluid = zones.filter(z => !solid.includes(z));
    files.push({ path: 'constant/regionProperties', text: header('dictionary', 'regionProperties') + `regions\n(\n    fluid       (${fluid.join(' ')})\n    solid       (${solid.join(' ')})\n);\n` });
    for (const z of withOptions) files.push({ path: `system/${z}/fvOptions`, text: fvOptions(m, [z]) });
    run.push('splitMeshRegions -cellZones -overwrite');
  } else {
    if (withOptions.length) files.push({ path: 'system/fvOptions', text: fvOptions(m, withOptions) });
    for (const f of Object.keys(m.fields)) files.push({ path: '0/' + f, text: fieldFile(m, f) });
  }
  if (m.multiRegion) run.push(...zones.map(z => 'checkMesh -region ' + z)); else run.push('checkMesh');
  files.push({ path: 'Allmesh', text: '#!/bin/sh\n# Run from the case folder (needs system/controlDict, fvSchemes, fvSolution).\nset -e\n' + run.join('\n') + '\n' });
  return files;
}

/* Uncompressed zip archive. */
function zip(files) {
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const record = (size, fields) => { const v = new DataView(new ArrayBuffer(size)); let o = 0; for (const [n, val] of fields) { if (n === 2) v.setUint16(o, val, true); else v.setUint32(o, val, true); o += n; } return new Uint8Array(v.buffer); };
  for (const f of files) {
    const name = enc.encode(f.path), data = enc.encode(f.text), sum = crc(data);
    const common = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 0x21], [4, sum], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    parts.push(record(30, [[4, 0x04034b50], ...common]), name, data);
    const mode = f.path === 'Allmesh' ? 0o100755 : 0o100644;
    central.push(record(46, [[4, 0x02014b50], [2, 0x0314], ...common, [2, 0], [2, 0], [2, 0], [4, (mode << 16) >>> 0], [4, offset]]), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const all = [...parts, ...central, record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

/* ---------- O-grid template ---------- */
function ogrid({ R, core, nCore, nRadial, wallThickness, nWall, length, nz, grading }) {
  if (!(R > 0 && core > 0.2 && core < 0.8 && length > 0 && [nCore, nRadial, nz].every(v => v >= 1) && wallThickness >= 0 && grading > 0)) return null;
  const m = BM.newModel(), solid = wallThickness > 0;
  m.sideType = 'inout'; m.thickness = length; m.nz = Math.round(nz);
  const angles = [225, 315, 45, 135];
  const at = (r, deg) => [+(r * Math.cos(deg * Math.PI / 180)).toPrecision(12), +(r * Math.sin(deg * Math.PI / 180)).toPrecision(12)];
  const id = p => BM.addPoint(m, p[0], p[1], 1e-9 * R);
  const curve = (i, j, mid) => { BM.edgeData(m, BM.ekey(i, j)).curve = { type: 'arc', pts: [{ x: mid[0], y: mid[1] }] }; };
  // pushed directly: BM.addBlock would prune the ring points that no block uses yet
  const block = (ids, zone) => { m.blocks.push({ id: m.nextId++, v: BM.orient(m, ids), ...(zone ? { zone } : {}) }); };
  const radii = [core * R, R].concat(solid ? [R + wallThickness] : []);
  const ring = radii.map(r => angles.map(a => id(at(r, a))));
  block(ring[0].slice(), solid ? 'fluid' : null);
  for (let s = 0; s < radii.length - 1; s++) for (let q = 0; q < 4; q++) {
    const n = (q + 1) % 4;
    block([ring[s][q], ring[s + 1][q], ring[s + 1][n], ring[s][n]], solid ? (s === 0 ? 'fluid' : 'solidWall') : null);
  }
  radii.forEach((r, s) => angles.forEach((a, q) => curve(ring[s][q], ring[s][(q + 1) % 4], at(s === 0 ? r * 0.8 : r, a + 45))));
  const set = (i, j, n, g) => BM.setDiscretisation(m, BM.ekey(i, j), { n: Math.round(n), g: [[1, 1, i < j ? g : 1 / g]] });
  set(ring[0][0], ring[0][1], nCore, 1); set(ring[0][1], ring[0][2], nCore, 1);
  set(ring[0][0], ring[1][0], nRadial, grading);
  if (solid) { set(ring[1][0], ring[2][0], Math.max(1, nWall), 1); m.zones = { fluid: { kind: 'fluid' }, solidWall: { kind: 'solid' } }; m.multiRegion = true; }
  const name = solid ? 'outerWall' : 'wall', outer = ring[radii.length - 1];
  m.patches.push({ name, type: 'wall' });
  for (let q = 0; q < 4; q++) m.boundary[BM.ekey(outer[q], outer[(q + 1) % 4])] = name;
  BM.sync(m);
  return m;
}

const api = { layerHeight, ergun, turbulence, numbers, refine, cellCount, gci, caseFiles, fieldFile, fieldErrors, bcFor, fieldInit, zip, ogrid, bodyInPipe, FIELDS, BC_CHOICES, CONSTRAINT };
if (typeof module !== 'undefined') module.exports = api; else root.BMCH = api;
})(this);
