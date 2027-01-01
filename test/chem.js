/* Checks the chemical-engineering features by running OpenFOAM tools and solvers. */
const BM = require('../src/core.js'), CH = require('../src/chem.js'), { examples } = require('../src/examples.js');
const fs = require('fs'), path = require('path'), assert = require('assert'), { execFileSync } = require('child_process');
const bashrc = process.env.FOAM_BASHRC || '/usr/share/openfoam/etc/bashrc';
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bmsc-'));
const head = (n, cls = 'dictionary') => `FoamFile { version 2.0; format ascii; class ${cls}; object ${n}; }\n`;
const write = (d, p, t) => { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), t); };
const run = (d, cmd) => {
  try { return execFileSync('bash', ['-c', `b="$1"; d="$2"; set --; source "$b" >/dev/null 2>&1; cd "$d" && ${cmd} 2>&1`, '_', bashrc, d], { encoding: 'utf8', maxBuffer: 1 << 26 }); }
  catch (e) { throw new Error(cmd + ' failed:\n' + String(e.stdout).slice(-2000)); }
};
function makeCase(name, m, control = {}) {
  assert.deepStrictEqual(BM.validate(m).errors, []);
  assert.deepStrictEqual(CH.fieldErrors(m), []);
  const d = path.join(tmp, name);
  for (const f of CH.caseFiles(m)) write(d, f.path, f.text);
  const c = { application: 'x', startFrom: 'startTime', startTime: 0, stopAt: 'endTime', endTime: 1, deltaT: 1, writeControl: 'timeStep', writeInterval: 1, ...control };
  write(d, 'system/controlDict', head('controlDict') + Object.entries(c).map(([k, v]) => `${k} ${v};`).join('\n'));
  write(d, 'system/fvSchemes', head('fvSchemes') + `ddtSchemes { default ${control.ddt || 'steadyState'}; } gradSchemes { default Gauss linear; }
divSchemes { default none; div(phi,U) bounded Gauss upwind; div(phi,T) bounded Gauss upwind; div((nuEff*dev2(T(grad(U))))) Gauss linear; }
laplacianSchemes { default Gauss linear corrected; } interpolationSchemes { default linear; } snGradSchemes { default corrected; }\n`);
  write(d, 'system/fvSolution', head('fvSolution') + `solvers { p { solver GAMG; smoother GaussSeidel; tolerance 1e-10; relTol 0.05; } "(U|T)" { solver smoothSolver; smoother symGaussSeidel; tolerance 1e-10; relTol 0.05; } }
SIMPLE { nNonOrthogonalCorrectors 1; consistent yes; } relaxationFactors { equations { U 0.8; ".*" 0.8; } }\n`);
  return d;
}
/* cell values of an ascii field */
const values = file => { const t = fs.readFileSync(file, 'utf8'); const a = /internalField\s+nonuniform List<(?:scalar|vector)>\s*\d+\s*\(([\s\S]*?)\)\s*;\s*boundaryField/.exec(t); return a[1].trim().split('\n'); };
let failed = 0;
function test(name, fn) { try { console.log('PASS', name, fn() || ''); } catch (e) { failed++; console.log('FAIL', name, '\n', e.message); } }

test('O-grid pipe: mesh and end patches', () => {
  const d = makeCase('pipe', examples['Pipe (O-grid)']());
  run(d, 'blockMesh'); const c = run(d, 'checkMesh');
  assert(/Mesh OK/.test(c), c.slice(-1500)); assert(/inlet/.test(c) && /outlet/.test(c));
  const vol = +/Total volume = ([0-9.eE+-]+?)\.?\s/.exec(c)[1];
  assert(Math.abs(vol / (Math.PI * 0.05 ** 2 * 0.5) - 1) < 0.01, 'volume ' + vol);
  return `(volume within 1% of pi R^2 L, max non-orthogonality ${/non-orthogonality Max: ([0-9.]+)/.exec(c)[1]})`;
});
test('conjugate pipe: split into fluid and solid regions', () => {
  const m = examples['Pipe with solid wall (conjugate heat)'](), d = makeCase('cht', m);
  run(d, 'sh Allmesh');
  for (const r of ['fluid', 'solidWall']) { write(d, 'system/' + r + '/fvSchemes', fs.readFileSync(path.join(d, 'system/fvSchemes'), 'utf8')); write(d, 'system/' + r + '/fvSolution', fs.readFileSync(path.join(d, 'system/fvSolution'), 'utf8')); assert(/Mesh OK/.test(run(d, 'checkMesh -region ' + r)), 'region ' + r); }
});
test('baffle, straight: faces created', () => {
  const m = examples['Channel with a baffle'](), d = makeCase('baffle', m);
  run(d, 'sh Allmesh');
  const b = fs.readFileSync(path.join(d, 'constant/polyMesh/boundary'), 'utf8');
  for (const s of ['weir_a', 'weir_b']) assert.strictEqual(+new RegExp(s + '\\s*\\{[^}]*?nFaces\\s+(\\d+)').exec(b)[1], 10, s);
  return '(10 faces each side)';
});
test('baffle, curved edge in a wedge and in a plane', () => {
  for (const mode of ['planar', 'axi']) {
    const m = BM.newModel(), b = require('../src/examples.js').builder(m); m.mode = mode;
    b.rect(0, 0.1, 1, 0.2); b.rect(0, 0.2, 1, 0.3); b.curve([0, 0.2], [1, 0.2], 'arc', [[0.5, 0.23]]);
    b.cells([0, 0.1], [1, 0.1], 30);
    m.baffles[BM.ekey(b.pt(0, 0.2), b.pt(1, 0.2))] = 'membrane';
    const d = makeCase('cbaffle-' + mode, m);
    run(d, 'sh Allmesh');
    const t = fs.readFileSync(path.join(d, 'constant/polyMesh/boundary'), 'utf8');
    assert.strictEqual(+/membrane_a\s*\{[^}]*?nFaces\s+(\d+)/.exec(t)[1], 30, mode);
  }
});
test('porous plug: solver pressure drop matches Ergun', () => {
  const m = examples['Porous plug in a channel']();
  // slip walls, so the drop is the bed's alone
  for (const p of m.patches) if (p.name === 'walls') p.type = 'symmetry';
  const U = 0.1, nu = 1.5e-5, dp = 0.003, eps = 0.4, L = 0.2;
  m.fields = { U: { init: `(${U} 0 0)`, bc: {} }, p: { bc: {} } };
  const d = makeCase('porous', m, { endTime: 600, writeInterval: 600 });
  write(d, 'constant/transportProperties', head('transportProperties') + `transportModel Newtonian; nu ${nu};\n`);
  write(d, 'constant/turbulenceProperties', head('turbulenceProperties') + 'simulationType laminar;\n');
  run(d, 'sh Allmesh'); run(d, 'simpleFoam');
  const time = fs.readdirSync(d).filter(x => +x > 0).sort((a, b) => b - a)[0];
  const p = values(path.join(d, time, 'p')).map(Number); // blockMesh numbers cells block by block, x fastest; all three blocks are uniform
  const x = [[0, 1, 50], [1, 0.2, 20], [1.2, 1, 50]].flatMap(([x0, len, n]) => Array.from({ length: n * 10 }, (_, i) => x0 + (i % n + 0.5) * len / n));
  const at = x0 => { const i = x.reduce((best, v, j) => Math.abs(v - x0) < Math.abs(x[best] - x0) ? j : best, 0); return [x[i], p[i]]; };
  const [xa, pa] = at(0.9), [xb, pb] = at(1.3);
  const exact = 150 * nu * (1 - eps) ** 2 * U / (eps ** 3 * dp * dp) * L + 1.75 * (1 - eps) * U * U / (eps ** 3 * dp) * L; // kinematic
  assert(Math.abs((pa - pb) / exact - 1) < 0.03, `solver ${pa - pb}, Ergun ${exact} (between ${xa} and ${xb})`);
  return `(solver ${(pa - pb).toFixed(3)}, Ergun ${exact.toFixed(3)} m2/s2)`;
});
test('volume source and T boundary file in a solver run', () => {
  const m = examples['Porous plug in a channel']();
  m.zones.bed = { kind: 'fluid', source: { field: 'T', value: 10 } };
  const U = 0.1;
  m.fields = { T: { init: '300', bc: {} }, U: { init: `(${U} 0 0)`, bc: { walls: { type: 'fixedValue', value: `(${U} 0 0)` }, inlet: { type: 'fixedValue', value: `(${U} 0 0)` } } } };
  const d = makeCase('source', m, { endTime: 40, deltaT: 0.1, writeInterval: 400, ddt: 'Euler' });
  write(d, 'constant/transportProperties', head('transportProperties') + 'DT DT [0 2 -1 0 0 0 0] 1e-5;\n');
  run(d, 'sh Allmesh'); run(d, 'scalarTransportFoam');
  const time = fs.readdirSync(d).filter(x => +x > 0).sort((a, b) => b - a)[0];
  const rise = Math.max(...values(path.join(d, time, 'T')).map(Number)) - 300, exact = 10 * 0.2 / U;
  assert(Math.abs(rise / exact - 1) < 0.05, `rise ${rise}, expected ${exact}`);
  return `(temperature rise ${rise.toFixed(2)}, expected ${exact})`;
});
test('all boundary fields for every patch kind', () => {
  const m = examples['Axisymmetric pipe']();
  m.fields = Object.fromEntries(Object.keys(CH.FIELDS).map(f => [f, { bc: {} }]));
  const d = makeCase('fields', m); run(d, 'sh Allmesh');
  write(d, 'constant/transportProperties', head('transportProperties') + 'transportModel Newtonian; nu 1e-6;\n');
  // every written field must load against the mesh
  for (const f of Object.keys(CH.FIELDS)) assert(fs.existsSync(path.join(d, '0', f)));
  run(d, 'foamToVTK -time 0');
});
test('grid study: cell counts scale and meshes are valid', () => {
  const base = examples['Backward-facing step']();
  const counts = [1 / 1.5, 1, 1.5].map((f, i) => { const m = CH.refine(base, f); const d = makeCase('grid' + i, m); run(d, 'blockMesh'); assert(/Mesh OK/.test(run(d, 'checkMesh'))); return CH.cellCount(m); });
  assert(counts[0] < counts[1] && counts[1] < counts[2]); return '(' + counts.join(', ') + ' cells)';
});
test('GCI reproduces the worked example of Celik et al.', () => {
  const r = CH.gci({ N1: 18000, N2: 8000, N3: 4500, f1: 6.063, f2: 5.972, f3: 5.863, dim: 2 });
  assert(Math.abs(r.p - 1.53) < 0.01 && Math.abs(r.extrapolated - 6.1685) < 0.001 && Math.abs(r.gci - 2.17) < 0.05, JSON.stringify(r));
  return `(p ${r.p.toFixed(2)}, extrapolated ${r.extrapolated.toFixed(4)}, GCI ${r.gci.toFixed(2)}%)`;
});
console.log(failed ? `${failed} failed` : 'all chemical-engineering checks passed', tmp);
process.exit(failed ? 1 : 0);
