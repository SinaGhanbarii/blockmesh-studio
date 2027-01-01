module.exports = (BM, EX) => {
  const B = () => { const m = BM.newModel(); return [m, EX.builder(m)]; };
  const out = Object.entries(EX.examples).map(([name, f]) => ({ name, model: f() }));
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const sides = (b, a, c) => { b.patch('left', a, [[[0, 0], [0, 1]]], c && 'right'); b.patch('right', a, [[[1, 0], [1, 1]]], c && 'left'); };
  const rest = b => b.patch('walls', 'wall', [[[0, 0], [1, 0]], [[0, 1], [1, 1]]]);
  let m, b;
  [m, b] = B(); b.quad(...sq); sides(b, 'cyclic', true); rest(b); out.push({ name: 'cyclic', model: m, cells: 400 });
  [m, b] = B(); m.sideType = 'symmetryPlane'; m.nz = 4; b.quad(...sq); sides(b, 'patch'); rest(b); out.push({ name: 'extruded nz symmetryPlane', model: m, cells: 1600 });
  [m, b] = B(); m.sideType = 'cyclic'; m.nz = 3; b.quad(...sq); sides(b, 'symmetry'); rest(b); out.push({ name: 'cyclic front-back', model: m, cells: 1200 });
  // clockwise input, rotated neighbour, multi-grading crossing a shared edge
  [m, b] = B(); b.quad([0, 0], [0, 1], [1, 1], [1, 0]); b.quad([2, 1], [1, 1], [1, 0], [2, 0]);
  b.cells([0, 1], [0, 0], 24, [[0.2, 0.3, 4], [0.6, 0.4, 1], [0.2, 0.3, 0.25]]); b.cells([1, 0], [2, 0], 10, [[1, 1, 3]]);
  out.push({ name: 'orientation and multigrading', model: m, cells: 24 * 30, allowFree: true });
  // off-axis wedge plus axis block, spline and polyLine
  [m, b] = B(); m.mode = 'axi'; b.rect(0, 0, 1, 0.5); b.rect(0, 0.5, 1, 1); b.rect(1, 0, 2, 0.5); b.rect(1, 0.5, 2, 1);
  b.curve([0, 1], [1, 1], 'spline', [[0.33, 1.08], [0.66, 1.08]]); b.curve([1, 1], [2, 1], 'polyLine', [[1.5, 0.95]]);
  b.curve([0, 0.5], [1, 0.5], 'arc', [[0.5, 0.55]]);
  out.push({ name: 'wedge multiblock curves', model: m, cells: 1600, allowFree: true });
  // nose cone: one block with a single vertex pair on the axis plus sloped wall
  [m, b] = B(); m.mode = 'axi'; b.quad([0, 0], [1, 0], [1, 0.6], [0, 0.3]); b.quad([0, 0.3], [1, 0.6], [1, 1], [0, 1]);
  out.push({ name: 'wedge sloped', model: m, cells: 800, allowFree: true });
  // non-conforming interface stitched with mergePatchPairs
  [m, b] = B(); b.rect(0, 0, 1, 1); b.rect(1, 0, 2, 1);
  m.blocks = []; m.points = []; m.edges = {}; 
  const ids = l => l.map(p => { const id = m.nextId++; m.points.push({ id, x: p[0], y: p[1] }); return id; });
  const L = ids(sq); BM.addBlock(m, L); const R = ids([[1, 0], [2, 0], [2, 1], [1, 1]]); BM.addBlock(m, R);
  m.patches.push({ name: 'masterSide', type: 'patch' }, { name: 'slaveSide', type: 'patch' });
  m.boundary[BM.ekey(L[1], L[2])] = 'masterSide'; m.boundary[BM.ekey(R[0], R[3])] = 'slaveSide';
  m.merge.push(['masterSide', 'slaveSide']);
  out.push({ name: 'mergePatchPairs', model: m, cells: 800, allowFree: true });
  // y+ sizing: wall at both ends with a capped core, and wall at one end
  for (const [name, at, maxSize] of [['wall sizing both ends, capped', 'both', 0.02], ['wall sizing one end', 'start', 0]]) {
    [m, b] = B(); b.rect(0, 0, 1, 0.1);
    const fc = BM.firstCell({ U: 10, nu: 1.5e-5, L: 0.1, yPlus: 1, flow: 'duct' });
    const r = BM.wallGrading({ length: 0.1, height: fc.height, ratio: 1.2, maxSize, wall: at });
    b.cells([0, 0], [0, 0.1], r.n, r.g);
    out.push({ name, model: m, cells: 20 * r.n, allowFree: true, firstCell: fc.height, wall: at });
  }
  // circle and triangle tools, away from the origin, next to other blocks
  [m, b] = B(); BM.addCircle(m, 3, 2, 0.7); out.push({ name: 'circle tool', model: m, allowFree: true });
  [m, b] = B(); BM.addTriangle(m, [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 3 }]); out.push({ name: 'triangle tool', model: m, cells: 1200, allowFree: true });
  [m, b] = B(); b.rect(0, 0, 1, 1); BM.addCircle(m, 3, 0.5, 0.5); BM.addTriangle(m, [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0.5, y: 2 }]);
  out.push({ name: 'rectangle circle triangle', model: m, allowFree: true });
  // hollow circle, and a rectangle with a hole made of four blocks
  [m, b] = B(); BM.addRing(m, 2, 2, 1, 0.5); out.push({ name: 'ring tool', model: m, cells: 320, allowFree: true });
  // pasted copies keep curves, grading and patches
  [m, b] = B(); b.rect(0, 0, 1, 1); BM.addRing(m, 3, 0.5, 0.8, 0.4); BM.pasteObjects(m, BM.copyObjects(m, m.blocks.map(x => x.id)), 0, 3); BM.sync(m);
  out.push({ name: 'copied shapes', model: m, allowFree: true });
  // rotated and mirrored shapes
  [m, b] = B(); BM.addTriangle(m, [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }]); BM.mirrorObjects(m, [m.blocks[0].id], true); BM.rotateObjects(m, [m.blocks[0].id], 37);
  BM.addRing(m, 5, 0, 1, 0.5); BM.mirrorObjects(m, [m.blocks[3].id], false); out.push({ name: 'rotated mirrored', model: m, allowFree: true });
  // separate shapes with their own extrusion: a cube inside a hollow cylinder
  [m, b] = B(); m.sideType = 'wall';
  BM.addRing(m, 0, 0, 1, 0.6); BM.setExtrusion(m, [m.blocks[0].id], { h: 2, nz: 20 });
  b.rect(-0.25, -0.25, 0.25, 0.25); BM.setExtrusion(m, [m.blocks[m.blocks.length - 1].id], { z0: 0.75, h: 0.5, nz: 5 });
  out.push({ name: 'cube in hollow cylinder', model: m, cells: 320 * 20 + m.edges[Object.keys(m.edges).pop()].n ** 2 * 5, allowFree: true,
    zRange: [0, 2] });
  // joined blocks must agree
  [m, b] = B(); b.rect(0, 0, 1, 1); b.rect(1, 0, 2, 1); m.blocks[1].h = 0.4;
  out.push({ name: 'joined blocks with different thickness', model: m, expectError: /another thickness/ });
  // a cube inside a round pipe, fluid all around it: three layers, centre block solid in the middle one
  const CH = require('../src/chem.js');
  m = CH.bodyInPipe({ R: 0.05, length: 0.3, width: 0.03, height: 0.03, bodyLength: 0.03, start: 0.1, cell: 0.003 });
  out.push({ name: 'cube in a pipe', model: m, cells: BM.layerFaces(m) && CH.cellCount(m), zRange: [0, 0.3], regions: 1,
    volume: Math.PI * 0.05 ** 2 * 0.3 - 0.03 ** 3, bodyArea: 6 * 0.03 ** 2 });
  m = BM.load(JSON.stringify(m)); BM.removeLayer(m, 0);
  out.push({ name: 'body touching the inlet', model: m, cells: CH.cellCount(m), zRange: [0, 0.2], regions: 1, volume: Math.PI * 0.05 ** 2 * 0.2 - 0.03 ** 3, bodyArea: 5 * 0.03 ** 2 });
  m = BM.load(JSON.stringify(m)); m.blocks.forEach(b => { b.off = [0]; });
  out.push({ name: 'a layer with no cells', model: m, expectError: /layer has no cells/ });
  // guardrails
  [m, b] = B(); b.quad([0, 0], [1, 0], [0.2, 0.2], [0, 1]); out.push({ name: 'non-convex', model: m, expectError: /convex/ });
  [m, b] = B(); b.rect(0, 0, 1, 1); b.rect(0.5, 0.5, 1.5, 1.5); out.push({ name: 'overlap', model: m, expectError: /overlap/ });
  [m, b] = B(); m.mode = 'axi'; b.rect(0, -1, 1, 1); out.push({ name: 'below axis', model: m, expectError: /below the axis/ });
  [m, b] = B(); b.quad(...sq); b.patch('a', 'cyclic', [[[0, 0], [0, 1]]]); out.push({ name: 'lonely cyclic', model: m, expectError: /neighbour/ });
  return out;
};
