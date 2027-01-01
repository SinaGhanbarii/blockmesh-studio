/* Writes a stand-alone OpenFOAM test kit (needs no Node.js where it is run). Usage: node test/kit.js outDir */
const BM = require('../src/core.js'), CH = require('../src/chem.js'), EX = require('../src/examples.js');
const fs = require('fs'), path = require('path'), assert = require('assert');
const out = process.argv[2];
const head = n => `FoamFile { version 2.0; format ascii; class dictionary; object ${n}; }\n`;
const write = (d, p, t) => { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), t); };
const slug = s => s.replace(/\W+/g, '_').replace(/_+$/, '');

function makeCase(name, m, opt = {}) {
  assert.deepStrictEqual(BM.validate(m).errors, [], name);
  const d = path.join(out, 'cases', slug(name)), steps = [];
  for (const f of CH.caseFiles(m)) if (f.path !== 'Allmesh') write(d, f.path, f.text);
  const c = { application: 'x', startFrom: 'startTime', startTime: 0, stopAt: 'endTime', endTime: 1, deltaT: 1, writeControl: 'timeStep', writeInterval: 1, writeFormat: 'ascii', writePrecision: 12, ...opt.control };
  write(d, 'system/controlDict', head('controlDict') + Object.entries(c).map(([k, v]) => `${k} ${v};`).join('\n') + '\n');
  const schemes = head('fvSchemes') + `ddtSchemes { default ${opt.ddt || 'steadyState'}; } gradSchemes { default Gauss linear; }
divSchemes { default none; div(phi,U) bounded Gauss upwind; div(phi,T) bounded Gauss upwind; div((nuEff*dev2(T(grad(U))))) Gauss linear; }
laplacianSchemes { default Gauss linear corrected; } interpolationSchemes { default linear; } snGradSchemes { default corrected; }\n`;
  const solution = head('fvSolution') + `solvers { p { solver GAMG; smoother GaussSeidel; tolerance 1e-10; relTol 0.05; } "(U|T)" { solver smoothSolver; smoother symGaussSeidel; tolerance 1e-10; relTol 0.05; } }
SIMPLE { nNonOrthogonalCorrectors 1; consistent yes; } relaxationFactors { equations { U 0.8; ".*" 0.8; } }\n`;
  for (const r of ['', ...(m.multiRegion ? Object.keys(m.zones) : [])]) { write(d, path.join('system', r, 'fvSchemes'), schemes); write(d, path.join('system', r, 'fvSolution'), solution); }
  for (const [p, t] of Object.entries(opt.files || {})) write(d, p, head(path.basename(p)) + t);
  steps.push('blockMesh');
  if (Object.keys(m.baffles).length) steps.push('createBaffles -overwrite');
  if (m.multiRegion) steps.push('splitMeshRegions -cellZones -overwrite', ...Object.keys(m.zones).map(z => 'checkMesh -region ' + z));
  else steps.push('checkMesh');
  steps.push(...(opt.solve || []));
  write(d, 'steps', steps.join('\n') + '\n');
  if (opt.checks) write(d, 'checks', opt.checks.map(c => c.join('|')).join('\n') + '\n');
}

for (const c of require('./cases.js')(BM, EX)) if (!c.expectError)
  makeCase(c.name, c.model, c.name === 'Channel with a baffle' ? { checks: ['a', 'b'].map(s => [`weir_${s} faces`, 'faces', 10, 0, 'weir_' + s, 0, 0]) } : {});

for (const [mode, label] of [['planar', 'plane'], ['axi', 'wedge']]) {
  const m = BM.newModel(), b = EX.builder(m); m.mode = mode;
  b.rect(0, 0.1, 1, 0.2); b.rect(0, 0.2, 1, 0.3); b.curve([0, 0.2], [1, 0.2], 'arc', [[0.5, 0.23]]); b.cells([0, 0.1], [1, 0.1], 30);
  m.baffles[BM.ekey(b.pt(0, 0.2), b.pt(1, 0.2))] = 'membrane';
  makeCase('curved baffle ' + label, m, { checks: ['a', 'b'].map(s => [`membrane_${s} faces`, 'faces', 30, 0, 'membrane_' + s, 0, 0]) });
}
{ // porous bed: pressure drop against Ergun
  const m = BM.clone(CH.refine(EX.examples['Porous plug in a channel'](), 4));
  for (const p of m.patches) if (p.name === 'walls') p.type = 'symmetry';
  const U = 0.1, nu = 1.5e-5, dp = 0.003, eps = 0.4, L = 0.2;
  m.fields = { U: { init: `(${U} 0 0)`, bc: {} }, p: { bc: {} } };
  const exact = 150 * nu * (1 - eps) ** 2 * U / (eps ** 3 * dp * dp) * L + 1.75 * (1 - eps) * U * U / (eps ** 3 * dp) * L;
  makeCase('porous ergun', m, {
    control: { endTime: 3000, writeInterval: 3000 }, 
    files: { 'constant/transportProperties': `transportModel Newtonian; nu ${nu};\n`, 'constant/turbulenceProperties': 'simulationType laminar;\n' },
    solve: ['simpleFoam'], // cells at x = 0.9025 and 1.2975, mid height: blockMesh numbers block by block, x fastest
    checks: [['pressure drop vs Ergun (m2/s2)', 'drop', exact, 0.02, 'p', 20 * 200 + 180, 8000 + 3200 + 20 * 200 + 19]]
  });
}
{ // volume source: temperature rise = S L / U
  const m = EX.examples['Porous plug in a channel']();
  m.zones.bed = { kind: 'fluid', source: { field: 'T', value: 10 } };
  const u = { type: 'fixedValue', value: '(0.1 0 0)' };
  m.fields = { T: { init: '300', bc: {} }, U: { init: '(0.1 0 0)', bc: { walls: u, inlet: u } } };
  makeCase('heat source', m, {
    control: { endTime: 40, deltaT: 0.1, writeInterval: 400 }, ddt: 'Euler',
    files: { 'constant/transportProperties': 'DT DT [0 2 -1 0 0 0 0] 1e-5;\n' },
    solve: ['scalarTransportFoam'], checks: [['temperature rise (K)', 'rise', 20, 0.05, 'T', 0, 0]]
  });
}
fs.copyFileSync(path.join(__dirname, 'kit-run.sh'), path.join(out, 'Allrun.sh'));
console.log('kit written:', fs.readdirSync(path.join(out, 'cases')).length, 'cases');
