/* Starter cases, built through the same operations the interface uses. */
(function (root) {
'use strict';
const BM = typeof require !== 'undefined' ? require('./core.js') : root.BM;

function builder(m) {
  const pt = (x, y) => BM.addPoint(m, x, y);
  return {
    pt,
    quad: (...c) => BM.addBlock(m, c.map(p => pt(...p))),
    rect(x0, y0, x1, y1) { return this.quad([x0, y0], [x1, y0], [x1, y1], [x0, y1]); },
    cells(a, b, n, g) {
      const i = pt(...a), j = pt(...b);
      BM.setDiscretisation(m, BM.ekey(i, j), { n, g: g && (i < j ? g : BM.flipGrading(g)) });
    },
    patch(name, type, edges, neighbour) {
      m.patches.push({ name, type, neighbour });
      for (const [a, b] of edges) m.boundary[BM.ekey(pt(...a), pt(...b))] = name;
    },
    curve(a, b, type, pts) {
      const i = pt(...a), j = pt(...b), list = pts.map(p => ({ x: p[0], y: p[1] }));
      BM.edgeData(m, BM.ekey(i, j)).curve = { type, pts: i < j ? list : list.reverse() };
    }
  };
}

const wall2 = [[1, 1, 4]], both = [[0.5, 0.5, 6], [0.5, 0.5, 1 / 6]];

const examples = {
  'Lid-driven cavity': () => {
    const m = BM.newModel(), b = builder(m); m.scale = 0.1; m.thickness = 0.1;
    b.rect(0, 0, 1, 1);
    b.cells([0, 0], [1, 0], 30, both); b.cells([0, 0], [0, 1], 30, both);
    b.patch('movingWall', 'wall', [[[0, 1], [1, 1]]]);
    b.patch('fixedWalls', 'wall', [[[0, 0], [1, 0]], [[1, 0], [1, 1]], [[0, 0], [0, 1]]]);
    return m;
  },
  'Backward-facing step': () => {
    const m = BM.newModel(), b = builder(m); m.thickness = 0.1;
    b.rect(-2, 1, 0, 2); b.rect(0, 1, 6, 2); b.rect(0, 0, 6, 1);
    b.cells([-2, 1], [0, 1], 20, [[1, 1, 0.3]]);
    b.cells([0, 1], [6, 1], 60, wall2);
    b.cells([-2, 1], [-2, 2], 20, both); b.cells([0, 0], [0, 1], 20, both);
    b.patch('inlet', 'patch', [[[-2, 1], [-2, 2]]]);
    b.patch('outlet', 'patch', [[[6, 0], [6, 1]], [[6, 1], [6, 2]]]);
    b.patch('walls', 'wall', [[[-2, 1], [0, 1]], [[0, 0], [0, 1]], [[0, 0], [6, 0]], [[-2, 2], [0, 2]], [[0, 2], [6, 2]]]);
    return m;
  },
  'Axisymmetric pipe': () => {
    const m = BM.newModel(), b = builder(m); m.mode = 'axi';
    b.rect(0, 0, 5, 0.5);
    b.cells([0, 0], [5, 0], 80); b.cells([0, 0], [0, 0.5], 20, [[1, 1, 0.2]]);
    b.patch('inlet', 'patch', [[[0, 0], [0, 0.5]]]);
    b.patch('outlet', 'patch', [[[5, 0], [5, 0.5]]]);
    b.patch('wall', 'wall', [[[0, 0.5], [5, 0.5]]]);
    return m;
  },
  'Curved channel (arcs)': () => {
    const m = BM.newModel(), b = builder(m); m.thickness = 0.1;
    const c = Math.SQRT1_2;
    b.quad([1, 0], [2, 0], [2 * c, 2 * c], [c, c]);
    b.quad([c, c], [2 * c, 2 * c], [0, 2], [0, 1]);
    const arc = (r, a0, a1) => {
      const p = a => [Math.abs(Math.cos(a)) < 1e-12 ? 0 : r * Math.cos(a), r * Math.sin(a)];
      const q = a => a === 0 ? [r, 0] : a === Math.PI / 4 ? [r * c, r * c] : [0, r];
      b.curve(q(a0), q(a1), 'arc', [p((a0 + a1) / 2)]);
    };
    for (const r of [1, 2]) { arc(r, 0, Math.PI / 4); arc(r, Math.PI / 4, Math.PI / 2); }
    b.cells([1, 0], [2, 0], 20, both); b.cells([1, 0], [c, c], 20); b.cells([c, c], [0, 1], 20);
    b.patch('inlet', 'patch', [[[1, 0], [2, 0]]]);
    b.patch('outlet', 'patch', [[[0, 1], [0, 2]]]);
    b.patch('walls', 'wall', [[[1, 0], [c, c]], [[c, c], [0, 1]], [[2, 0], [2 * c, 2 * c]], [[2 * c, 2 * c], [0, 2]]]);
    return m;
  }
};
const CH = typeof require !== 'undefined' ? require('./chem.js') : root.BMCH;
const pipe = { R: 0.05, core: 0.55, nCore: 10, nRadial: 12, nWall: 5, length: 0.5, nz: 40, grading: 0.25 };
examples['Pipe (O-grid)'] = () => CH.ogrid({ ...pipe, wallThickness: 0 });
examples['Pipe with solid wall (conjugate heat)'] = () => CH.ogrid({ ...pipe, wallThickness: 0.01 });
const channel = zones => {
  const m = BM.newModel(), b = builder(m); m.thickness = 0.05;
  b.rect(0, 0, 1, 0.1); b.rect(1, 0, 1.2, 0.1); b.rect(1.2, 0, 2.2, 0.1);
  b.cells([0, 0], [1, 0], 50); b.cells([1, 0], [1.2, 0], 20); b.cells([1.2, 0], [2.2, 0], 50); b.cells([0, 0], [0, 0.1], 10);
  b.patch('inlet', 'patch', [[[0, 0], [0, 0.1]]]); b.patch('outlet', 'patch', [[[2.2, 0], [2.2, 0.1]]]);
  b.patch('walls', 'wall', [0, 1, 1.2].flatMap((x, i) => { const x1 = [1, 1.2, 2.2][i]; return [[[x, 0], [x1, 0]], [[x, 0.1], [x1, 0.1]]]; }));
  if (zones) zones(m);
  return m;
};
examples['Porous plug in a channel'] = () => channel(m => {
  m.blocks[1].zone = 'bed'; m.zones.bed = { kind: 'porous', dp: 0.003, eps: 0.4 };
});
examples['Channel with a baffle'] = () => {
  const m = BM.newModel(), b = builder(m); m.thickness = 0.05;
  for (const x of [0, 0.5]) for (const y of [0, 0.05]) b.rect(x, y, x + 0.5, y + 0.05);
  b.cells([0, 0], [0.5, 0], 40); b.cells([0.5, 0], [1, 0], 40); b.cells([0, 0], [0, 0.05], 10); b.cells([0, 0.05], [0, 0.1], 10);
  b.patch('inlet', 'patch', [[[0, 0], [0, 0.05]], [[0, 0.05], [0, 0.1]]]);
  b.patch('outlet', 'patch', [[[1, 0], [1, 0.05]], [[1, 0.05], [1, 0.1]]]);
  b.patch('walls', 'wall', [[[0, 0], [0.5, 0]], [[0.5, 0], [1, 0]], [[0, 0.1], [0.5, 0.1]], [[0.5, 0.1], [1, 0.1]]]);
  m.baffles[BM.ekey(b.pt(0.5, 0), b.pt(0.5, 0.05))] = 'weir';
  return m;
};
const api = { examples, builder };
if (typeof module !== 'undefined') module.exports = api; else root.BMEX = api;
})(this);
