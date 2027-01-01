/* Exports test cases, runs blockMesh + checkMesh on each (if installed). */
const BM = require('../src/core.js'), EX = require('../src/examples.js'), fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const assert = require('assert');
const cases = require('./cases.js')(BM, EX);
let haveOF = true;
try { execFileSync('which', ['blockMesh']); } catch { haveOF = false; }
const bashrc = process.env.FOAM_BASHRC || '/usr/share/openfoam/etc/bashrc';
let failed = 0;
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bms-'));
for (const c of cases) {
  try {
    const v = BM.validate(c.model);
    if (c.expectError) {
      assert(v.errors.some(e => c.expectError.test(e.msg)), 'expected error, got ' + JSON.stringify(v.errors));
      console.log('PASS (rejected)', c.name); continue;
    }
    assert.strictEqual(v.errors.length, 0, JSON.stringify(v.errors));
    const dict = BM.exportDict(c.model);
    // JSON round trip must export identically
    assert.strictEqual(BM.exportDict(BM.load(JSON.stringify(c.model))), dict, 'round trip differs');
    if (!haveOF) { console.log('PASS (export only)', c.name); continue; }
    const d = path.join(tmp, c.name.replace(/\W+/g, '_'));
    fs.mkdirSync(d + '/system', { recursive: true }); fs.mkdirSync(d + '/constant');
    fs.writeFileSync(d + '/system/blockMeshDict', dict);
    const head = n => `FoamFile { version 2.0; format ascii; class dictionary; object ${n}; }\n`;
    fs.writeFileSync(d + '/system/controlDict', head('controlDict') +
      'application foo; startFrom startTime; startTime 0; stopAt endTime; endTime 1; deltaT 1; writeControl timeStep; writeInterval 1;\n');
    fs.writeFileSync(d + '/system/fvSchemes', head('fvSchemes') + 'ddtSchemes{} gradSchemes{} divSchemes{} laplacianSchemes{} interpolationSchemes{} snGradSchemes{}\n');
    fs.writeFileSync(d + '/system/fvSolution', head('fvSolution'));
    const run = cmd => execFileSync('bash', ['-c', `b="$1"; d="$2"; set --; source "$b" >/dev/null 2>&1; ${cmd} -case "$d" 2>&1`, '_', bashrc, d], { encoding: 'utf8' });
    const bm = run('blockMesh'), cm = run('checkMesh');
    assert(/End/.test(bm), 'blockMesh did not finish');
    const cells = +/cells:\s+(\d+)/.exec(cm)[1];
    if (c.cells) assert.strictEqual(cells, c.cells, 'cell count');
    if (c.zRange) {
      const box = /Overall domain bounding box \(\S+ \S+ (\S+)\) \(\S+ \S+ (\S+)\)/.exec(cm);
      assert(box && Math.abs(+box[1] - c.zRange[0]) < 1e-9 && Math.abs(+box[2] - c.zRange[1]) < 1e-9, 'z range ' + (box && box.slice(1)));
      const vol = +/Total volume = (\S+?)\.?\s/.exec(cm)[1];
      const want = c.volume || Math.PI * (1 - 0.36) * 2 + 0.25 * 0.5;
      assert(Math.abs(vol / want - 1) < 0.01, 'volume ' + vol + ' expected ' + want);
      if (c.regions) assert.strictEqual(+/Number of regions: (\d+)/.exec(cm)[1], c.regions, 'regions');
      if (c.bodyArea) {
        const faces = +new RegExp('\\n\\s*body\\s+(\\d+)\\s+\\d+').exec(cm)[1];
        assert.strictEqual(faces, Math.round(c.bodyArea / 0.003 ** 2), 'faces on the body');
      }
      console.log('      regions:', /Number of regions: (\d+)/.exec(cm)[1]);
    }
    assert(/Mesh OK\./.test(cm), 'checkMesh:\n' + cm.split('\n').filter(l => /\*|Fail|Error/i.test(l)).join('\n'));
    assert(!/unassigned/.test(dict) || c.allowFree, 'unexpected unassigned faces');
    // every predicted node on every straight edge must exist in blockMesh's points (checks grading direction)
    const m = c.model, P = BM.pmap(m), k = m.mode === 'axi' ? Math.cos(m.wedgeAngle * Math.PI / 360) : 1;
    const pts = [...fs.readFileSync(d + '/constant/polyMesh/points', 'utf8').matchAll(/^\(([^()\s]+) ([^()\s]+) ([^()\s]+)\)$/gm)]
      .map(x => [+x[1], +x[2]]);
    assert(pts.length, 'no points read');
    let checked = 0;
    for (const [key, e] of Object.entries(m.edges)) {
      if (e.curve) continue;
      const [a, b] = BM.ends(key).map(i => P.get(i));
      for (const t of BM.divisions(e.n, e.g)) {
        const x = (a.x + (b.x - a.x) * t) * m.scale, y = (a.y + (b.y - a.y) * t) * k * m.scale;
        const near = Math.min(...pts.map(q => Math.hypot(q[0] - x, q[1] - y)));
        assert(near < 2e-5 * m.scale * 6, `node ${x},${y} on edge ${key} is off by ${near}`); checked++;
      }
    }
    if (c.firstCell) { // blockMesh's own first cell must have the requested height
      const ys = [...new Set([...fs.readFileSync(d + '/constant/polyMesh/points', 'utf8').matchAll(/^\(0 ([^()\s]+) 0\)$/gm)].map(x => +x[1]))].sort((a, b) => a - b);
      const got = [ys[1] - ys[0]]; if (c.wall === 'both') got.push(ys[ys.length - 1] - ys[ys.length - 2]);
      for (const h of got) assert(Math.abs(h / c.firstCell - 1) < 0.01, `first cell ${h}, wanted ${c.firstCell}`);
      console.log('     first cell from blockMesh', got.map(h => h.toExponential(3)).join(', '), 'target', c.firstCell.toExponential(3));
    }
    console.log('PASS', c.name, `(${cells} cells, Mesh OK, ${checked} edge nodes match)`);
  } catch (e) {
    failed++; console.log('FAIL', c.name, '\n', String(e.stdout || e.message).slice(-2500));
  }
}
console.log(failed ? `${failed} failed` : `all ${cases.length} passed`, tmp);
process.exit(failed ? 1 : 0);
