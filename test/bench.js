/* Solved benchmarks: meshes built with the app's own code, run in OpenFOAM, compared with published results.
   Usage: node test/bench.js [workDir]   (set FOAM_BASHRC for your version). Pass marks are fixed below. */
const BM = require('../src/core.js'), EX = require('../src/examples.js');
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const bashrc = process.env.FOAM_BASHRC || '/usr/share/openfoam/etc/bashrc';
const root = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'bms-bench-'));

const head = (cls, obj) => `FoamFile { version 2.0; format ascii; class ${cls}; object ${obj}; }\n`;
const put = (d, f, t) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); };
const dict = (d, f, t) => put(d, f, head('dictionary', path.basename(f)) + t + '\n');
const field = (d, name, cls, dims, inner, patches) => put(d, '0/' + name, head(cls, name) + `dimensions ${dims};\ninternalField uniform ${inner};\nboundaryField {\n` +
  Object.entries(patches).map(([p, v]) => `  ${p} { ${v} }`).join('\n') + '\n}\n');
const run = (d, cmd) => execFileSync('bash', ['-c', `b="$1"; d="$2"; set --; source "$b" >/dev/null 2>&1; cd "$d" && ${cmd} > log.${cmd.split(' ')[0]} 2>&1`, '_', bashrc, d]);
function latest(d) { return fs.readdirSync(d).filter(n => /^[0-9.]+$/.test(n) && n !== '0').sort((a, b) => b - a)[0]; }
function values(d, name) { // internal field of the last time step
  const t = fs.readFileSync(path.join(d, latest(d), name), 'utf8');
  const m = /internalField\s+nonuniform\s+List<\w+>\s*(\d+)\s*\(([\s\S]*?)\n\)\s*;/.exec(t);
  return m[2].trim().split('\n').map(l => l.startsWith('(') ? l.slice(1, -1).split(' ').map(Number) : Number(l));
}
const points = d => fs.readFileSync(path.join(d, 'constant/polyMesh/points'), 'utf8').match(/^\([-\d.e+]+ [-\d.e+]+ [-\d.e+]+\)$/gm).map(l => l.slice(1, -1).split(' ').map(Number));
const unique = v => v.sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 1e-7);
const interp = (xs, ys, x) => { let i = 1; while (i < xs.length - 1 && xs[i] < x) i++; return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]); };

const control = (app, end, dt, every) => `application ${app}; startFrom startTime; startTime 0; stopAt endTime; endTime ${end}; deltaT ${dt};
writeControl timeStep; writeInterval ${every}; purgeWrite 1; writeFormat ascii; writePrecision 10; runTimeModifiable false;`;
const schemes = (ddt, extra) => `ddtSchemes { default ${ddt}; } gradSchemes { default Gauss linear; }
divSchemes { default none; ${extra} } laplacianSchemes { default Gauss linear corrected; }
interpolationSchemes { default linear; } snGradSchemes { default corrected; } wallDist { method meshWave; }`;

const REFINE = !!process.env.REFINE; // finer radial mesh for the turbulent pipes
const results = [];
function check(name, value, expected, allowed, note) {
  const ok = Math.abs(value - expected) <= allowed;
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${value.toPrecision(5)} (reference ${expected.toPrecision(5)}, allowed ±${allowed.toPrecision(2)})${note ? '  ' + note : ''}`);
}

/* ---------- 1. lid-driven cavity, Re 100, against Ghia et al. (1982) ---------- */
function cavity() {
  const ghia = [[0.9766, 0.84123], [0.9688, 0.78871], [0.9609, 0.73722], [0.9531, 0.68717], [0.8516, 0.23151], [0.7344, 0.00332], [0.6172, -0.13641], [0.5, -0.20581],
    [0.4531, -0.2109], [0.2813, -0.15662], [0.1719, -0.1015], [0.1016, -0.06434], [0.0703, -0.04775], [0.0625, -0.04192], [0.0547, -0.03717]];
  const d = path.join(root, 'cavity');
  const m = EX.examples['Lid-driven cavity']();
  m.scale = 1; // 1 m cavity, so nu = 0.01 gives Re = 100
  for (const k of Object.keys(m.edges)) BM.setDiscretisation(m, k, { n: 48 });
  dict(d, 'system/blockMeshDict', '');
  put(d, 'system/blockMeshDict', BM.exportDict(m));
  dict(d, 'system/controlDict', control('icoFoam', 20, 0.004, 5000));
  dict(d, 'system/fvSchemes', schemes('Euler', 'div(phi,U) Gauss linear;'));
  dict(d, 'system/fvSolution', `solvers { p { solver PCG; preconditioner DIC; tolerance 1e-07; relTol 0.05; } pFinal { $p; relTol 0; } U { solver smoothSolver; smoother symGaussSeidel; tolerance 1e-07; relTol 0; } }
PISO { nCorrectors 2; nNonOrthogonalCorrectors 0; pRefCell 0; pRefValue 0; }`);
  dict(d, 'constant/transportProperties', 'nu nu [0 2 -1 0 0 0 0] 0.01;');
  field(d, 'U', 'volVectorField', '[0 1 -1 0 0 0 0]', '(0 0 0)', { movingWall: 'type fixedValue; value uniform (1 0 0);', fixedWalls: 'type noSlip;', frontAndBack: 'type empty;' });
  field(d, 'p', 'volScalarField', '[0 2 -2 0 0 0 0]', '0', { movingWall: 'type zeroGradient;', fixedWalls: 'type zeroGradient;', frontAndBack: 'type empty;' });
  run(d, 'blockMesh'); run(d, 'icoFoam');
  const pts = points(d), xs = unique(pts.map(p => p[0])), ys = unique(pts.map(p => p[1]));
  const xc = xs.slice(1).map((x, i) => (x + xs[i]) / 2), yc = ys.slice(1).map((y, j) => (y + ys[j]) / 2), U = values(d, 'U');
  const column = yc.map((_, j) => interp(xc, xc.map((__, i) => U[j * xc.length + i][0]), 0.5));
  let worst = 0;
  for (const [y, u] of ghia) worst = Math.max(worst, Math.abs(interp([0, ...yc, 1], [0, ...column, 1], y) - u));
  check('cavity: largest difference from Ghia on the centre line', worst, 0, 0.01);
}

/* ---------- axisymmetric pipe, D = 1, U = 1 ---------- */
function pipeModel(length, nx, radial) {
  const m = BM.newModel();
  m.mode = 'axi';
  const ids = [[0, 0], [length, 0], [length, 0.5], [0, 0.5]].map(([x, y]) => BM.addPoint(m, x, y));
  BM.addBlock(m, ids);
  const key = (a, b) => BM.ekey(ids[a], ids[b]);
  BM.setDiscretisation(m, key(0, 1), { n: nx });
  BM.setDiscretisation(m, key(0, 3), radial);
  m.patches = [{ name: 'inlet', type: 'patch' }, { name: 'outlet', type: 'patch' }, { name: 'wall', type: 'wall' }];
  Object.assign(m.boundary, { [key(0, 3)]: 'inlet', [key(1, 2)]: 'outlet', [key(2, 3)]: 'wall' });
  return m;
}
const wedge = { wedgeFront: 'type wedge;', wedgeBack: 'type wedge;' };
const bc = (inlet, outlet, wall) => Object.assign({ inlet, outlet, wall }, wedge);
const fixed = v => `type fixedValue; value uniform ${v};`, zero = 'type zeroGradient;';

function pipeFlow(d, m, nu, turb) {
  put(d, 'system/blockMeshDict', BM.exportDict(m));
  dict(d, 'system/controlDict', control('simpleFoam', 6000, 1, 6000));
  const t = turb ? ['k', turb.second].map(f => `div(phi,${f}) bounded Gauss upwind;`).join(' ') : '';
  dict(d, 'system/fvSchemes', schemes('steadyState', `div(phi,U) bounded Gauss linearUpwind grad(U); ${t} div((nuEff*dev2(T(grad(U))))) Gauss linear;`));
  dict(d, 'system/fvSolution', `solvers { p { solver GAMG; smoother GaussSeidel; tolerance 1e-09; relTol 0.05; }
"(U|k|omega|epsilon)" { solver smoothSolver; smoother symGaussSeidel; tolerance 1e-10; relTol 0.1; } }
SIMPLE { consistent yes; nNonOrthogonalCorrectors 0; residualControl { p 1e-6; U 1e-7; "(k|omega|epsilon)" 1e-6; } }
relaxationFactors { equations { U 0.9; "(k|omega|epsilon)" 0.7; } }`);
  dict(d, 'constant/transportProperties', `transportModel Newtonian; nu nu [0 2 -1 0 0 0 0] ${nu};`);
  dict(d, 'constant/turbulenceProperties', turb ? `simulationType RAS; RAS { RASModel ${turb.model}; turbulence on; printCoeffs off; }` : 'simulationType laminar;');
  field(d, 'U', 'volVectorField', '[0 1 -1 0 0 0 0]', '(1 0 0)', bc(fixed('(1 0 0)'), zero, 'type noSlip;'));
  field(d, 'p', 'volScalarField', '[0 2 -2 0 0 0 0]', '0', bc(zero, fixed(0), zero));
  if (turb) {
    const k = 1.5 * 0.05 ** 2, second = turb.second === 'omega' ? Math.sqrt(k) / (0.09 ** 0.25 * 0.07) : 0.09 ** 0.75 * k ** 1.5 / 0.07;
    const low = turb.model === 'kOmegaSST';
    field(d, 'k', 'volScalarField', '[0 2 -2 0 0 0 0]', k, bc(fixed(k), zero, low ? fixed('1e-10') : `type kqRWallFunction; value uniform ${k};`));
    field(d, turb.second, 'volScalarField', turb.second === 'omega' ? '[0 0 -1 0 0 0 0]' : '[0 2 -3 0 0 0 0]', second,
      bc(fixed(second), zero, `type ${turb.second}WallFunction; value uniform ${second};`));
    field(d, 'nut', 'volScalarField', '[0 2 -1 0 0 0 0]', '0', bc('type calculated; value uniform 0;', 'type calculated; value uniform 0;',
      `type ${low ? 'nutLowReWallFunction' : 'nutkWallFunction'}; value uniform 0;`));
  }
  run(d, 'blockMesh'); run(d, 'simpleFoam');
}
/* Darcy friction factor from the pressure gradient between 70 % and 90 % of the length. */
function friction(d) {
  const pts = points(d), xs = unique(pts.map(p => p[0])), p = values(d, 'p');
  const xc = xs.slice(1).map((x, i) => (x + xs[i]) / 2);
  const mean = xc.map((_, i) => p[i]); // pressure is uniform across a developed section: take the first radial row
  const L = xs[xs.length - 1], slope = (interp(xc, mean, 0.7 * L) - interp(xc, mean, 0.9 * L)) / (0.2 * L);
  return { f: 2 * slope }; // f = (dp/dx) D / (U^2 / 2), with D = U = 1 and kinematic p
}

/* ---------- 2. laminar pipe, Re 100: f = 64/Re and Nu = 48/11 with uniform wall heat flux ---------- */
function laminarPipe() {
  const d = path.join(root, 'laminar-pipe'), nx = 300, ny = 40, L = 30;
  pipeFlow(d, pipeModel(L, nx, { n: ny }), 0.01);
  check('laminar pipe: friction factor x Re', friction(d).f * 100, 64, 0.64);
  // heat: the solved velocity carries a temperature, Pr = 1, uniform gradient at the wall
  const h = path.join(root, 'laminar-pipe-heat'), q = 1;
  fs.mkdirSync(path.join(h, '0'), { recursive: true });
  fs.cpSync(path.join(d, 'constant/polyMesh'), path.join(h, 'constant/polyMesh'), { recursive: true });
  fs.copyFileSync(path.join(d, latest(d), 'U'), path.join(h, '0/U'));
  field(h, 'T', 'volScalarField', '[0 0 0 1 0 0 0]', '0', bc(fixed(0), zero, `type fixedGradient; gradient uniform ${q};`));
  dict(h, 'constant/transportProperties', 'DT DT [0 2 -1 0 0 0 0] 0.01;');
  dict(h, 'system/controlDict', control('scalarTransportFoam', 3000, 1, 3000));
  dict(h, 'system/fvSchemes', schemes('steadyState', 'div(phi,T) bounded Gauss linearUpwind grad(T);') + ' gradSchemes { default Gauss linear; }');
  dict(h, 'system/fvSolution', 'solvers { T { solver PBiCGStab; preconditioner DILU; tolerance 1e-12; relTol 0.1; } } SIMPLE { nNonOrthogonalCorrectors 0; } relaxationFactors { equations { T 0.95; } }');
  run(h, 'scalarTransportFoam');
  const pts = points(d);
  const T = values(h, 'T'), U = values(d, 'U');
  // radii of the cell faces, from the wedge points (the wedge opens by half its angle each side)
  const faces = unique(pts.map(p => p[1])).filter(v => v >= -1e-12).map(v => v / Math.cos(Math.PI * 2.5 / 180));
  const i = Math.round(0.8 * nx);
  let flow = 0, heat = 0;
  for (let j = 0; j < ny; j++) {
    const area = faces[j + 1] ** 2 - faces[j] ** 2, c = j * nx + i;
    flow += U[c][0] * area; heat += U[c][0] * T[c] * area;
  }
  const bulk = heat / flow, last = (ny - 1) * nx + i, wallT = T[last] + q * (faces[ny] - faces[ny - 1]) / 2;
  check('laminar pipe: Nusselt number, uniform heat flux', q * 1 / (wallT - bulk), 48 / 11, 0.02 * 48 / 11);
}

/* ---------- 3. turbulent pipe, Re 1e5, against Petukhov ---------- */
function turbulentPipe(label, model, second, yPlus) {
  const Re = 1e5, nu = 1 / Re, ref = (0.79 * Math.log(Re) - 1.64) ** -2;
  const uTau = Math.sqrt(ref / 8), height = 2 * yPlus * nu / uTau; // first cell for y+ at its centre
  const res = BM.wallGrading({ length: 0.5, height, ratio: REFINE ? 1.1 : 1.2, maxSize: REFINE ? 0.0125 : 0.025, wall: 'end' });
  const d = path.join(root, label), nx = 240;
  pipeFlow(d, pipeModel(80, nx, { n: res.n, g: res.g }), nu, { model, second });
  check(`turbulent pipe, ${model} (y+ ${yPlus}, ${res.n} radial cells): friction factor`, friction(d).f, ref, 0.05 * ref);
}

for (const job of [cavity, laminarPipe,
  () => turbulentPipe('sst', 'kOmegaSST', 'omega', 0.2),
  () => turbulentPipe('keps', 'kEpsilon', 'epsilon', 50)]) {
  try { job(); } catch (e) { results.push(false); console.log('FAIL  could not run:', e.message.split('\n')[0]); }
}
console.log(`${results.filter(Boolean).length} of ${results.length} passed. Cases in ${root}`);
process.exit(results.every(Boolean) ? 0 : 1);
