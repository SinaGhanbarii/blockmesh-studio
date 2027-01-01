/* The "Tools & case files" dialog. */
(function () {
'use strict';
window.BMTools = function (app) {
  const { el, select } = app, $ = id => document.getElementById(id);
  const TABS = [['files', 'Case files'], ['fields', 'Boundary fields'], ['numbers', 'Turbulence & numbers'], ['grid', 'Grid study & GCI'], ['ogrid', 'Pipe O-grid'], ['body', 'Block in a pipe']];
  let tab = 'files', file = 'system/blockMeshDict';
  const inputs = { U: 1, nu: 1e-6, L: 0.05, alpha: 1.4e-7, D: 1e-9, kr: 0 };
  const study = { factor: 1.5, f1: '', f2: '', f3: '', N1: '', N2: '', N3: '', dim: 2 };
  const pipe = { R: 0.05, core: 0.55, nCore: 10, nRadial: 12, grading: 0.25, wallThickness: 0, nWall: 5, length: 0.5, nz: 40 };

  const body = { R: 0.05, length: 0.3, width: 0.03, height: 0.03, bodyLength: 0.03, start: 0.1, cell: 0.003 };
  const form = (obj, fields, after) => el('div', { className: 'form' }, ...fields.map(([k, label]) => el('label', {}, label,
    el('input', { type: 'number', step: 'any', value: obj[k], onchange: e => { obj[k] = e.target.value === '' ? '' : parseFloat(e.target.value); after(); } }))));
  const table = (head, rows) => el('table', {}, el('tr', {}, ...head.map(h => el('th', {}, h))), ...rows.map(r => el('tr', {}, ...r.map(c => el('td', {}, c)))));
  const note = t => el('p', { className: 'note' }, t);
  const fmt = v => Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-2) ? v.toExponential(3) : String(+v.toPrecision(4));
  const copy = (btn, text) => navigator.clipboard.writeText(text).then(() => { btn.textContent = 'Copied'; }, () => { btn.textContent = 'Select the text and copy'; });

  function errors() {
    const m = app.model();
    return app.report().errors.map(e => e.msg).concat(app.report().errors.length ? [] : BMCH.fieldErrors(m));
  }
  const pages = {
    files() {
      const bad = errors();
      if (bad.length) return [note('Fix these first:'), ...bad.map(note)];
      const files = BMCH.caseFiles(app.model()), cur = files.find(f => f.path === file) || files[0];
      return [el('div', { className: 'pair' }, select(files.map(f => f.path), cur.path, v => { file = v; show(); }),
        el('button', { onclick: e => copy(e.target, cur.text) }, 'Copy'),
        el('button', { onclick: () => { $('tdlg').close(); app.save(cur.path.split('/').pop(), cur.text); } }, 'Download this'),
        el('button', { id: 'bZip', onclick: () => { $('tdlg').close(); app.save('case-files.zip', BMCH.zip(files)); } }, 'Download all (.zip)')),
        el('pre', { id: 'filetext' }, cur.text.length > 20000 ? cur.text.slice(0, 20000) + '\n… (download for the rest)' : cur.text),
        note('Unzip into your case folder, then run sh Allmesh. Files are written for openfoam.com; Foundation releases use different porosity and source files.')];
    },
    fields() {
      const m = app.model();
      if (m.multiRegion) return [note('Boundary fields for multi-region cases depend on the solver and are not generated.')];
      if (!m.blocks.length) return [note('Draw a block first.')];
      const patches = BM.patchList(m);
      const toggles = el('div', { className: 'pair' }, ...Object.keys(BMCH.FIELDS).map(f => el('label', {}, el('input', { type: 'checkbox', checked: !!m.fields[f], 'data-field': f,
        onchange: e => { app.commit(() => { if (e.target.checked) m.fields[f] = { bc: {} }; else delete m.fields[f]; }); show(); } }), ' ' + f)));
      const out = [note('Tick the fields your solver needs, then check each condition. These are starting points.'), toggles];
      for (const f of Object.keys(m.fields)) {
        const text = (value, on) => el('input', { value, onchange: e => { app.commit(() => on(e.target.value.trim())); show(); } });
        out.push(el('h3', {}, f), el('label', {}, 'Initial value ', text(BMCH.fieldInit(m, f), v => { m.fields[f].init = v; })),
          table(['Patch', 'Condition', 'Value or gradient'], patches.map(p => {
            if (BMCH.CONSTRAINT.includes(p.type)) return [p.name, p.type + ' (set by patch type)', ''];
            const bc = BMCH.bcFor(m, f, p), set = change => app.commit(() => { m.fields[f].bc[p.name] = { ...bc, ...change }; });
            return [p.name, select(BMCH.BC_CHOICES, bc.type, v => { set({ type: v }); show(); }), text(bc.value, v => set({ value: v }))];
          })));
      }
      out.push(note('For a heat flux q (W/m²) on T, use fixedGradient with gradient q / thermal conductivity.'));
      return out;
    },
    numbers() {
      const t = BMCH.turbulence(inputs), n = BMCH.numbers(inputs), ok = inputs.U > 0 && inputs.nu > 0 && inputs.L > 0;
      const names = { Re: 'Reynolds', Pr: 'Prandtl', PeHeat: 'Péclet (heat)', Sc: 'Schmidt', PeMass: 'Péclet (mass)', DaI: 'Damköhler I', DaII: 'Damköhler II' };
      const out = [form(inputs, [['U', 'Velocity U (m/s)'], ['L', 'Length / hydraulic diameter (m)'], ['nu', 'Kinematic viscosity (m²/s)'], ['alpha', 'Thermal diffusivity (m²/s)'], ['D', 'Mass diffusivity (m²/s)'], ['kr', 'First-order rate constant (1/s)']], show)];
      if (!ok) return out.concat(note('U, length and viscosity must be positive.'));
      out.push(table(['Number', 'Value'], Object.entries(n).map(([k, v]) => [names[k], fmt(v)])));
      const tips = [];
      if (n.Sc > 100) tips.push(`The concentration layer is about ${fmt(Math.cbrt(n.Sc))} times thinner than the velocity layer; use species sizing on reacting or transferring walls.`);
      if (n.DaII > 1) tips.push('Reaction is fast compared with diffusion (Damköhler II above 1): expect steep concentration gradients and refine where reaction occurs.');
      if (n.Re > 4000) tips.push('Above Re of about 4000, internal flow is normally turbulent.');
      out.push(...tips.map(note), el('h3', {}, 'Inlet turbulence estimates'),
        table(['Quantity', 'Value'], [['Intensity', fmt(t.I)], ['Mixing length (m)', fmt(t.l)], ['k (m²/s²)', fmt(t.k)], ['epsilon (m²/s³)', fmt(t.epsilon)], ['omega (1/s)', fmt(t.omega)]]),
        el('button', { onclick: () => {
          const m = app.model();
          app.commit(() => {
            for (const f of ['k', 'epsilon', 'omega']) {
              const v = String(+t[f].toPrecision(4));
              m.fields[f] = m.fields[f] || { bc: {} }; m.fields[f].init = v;
              for (const p of BM.patchList(m)) if (!BMCH.CONSTRAINT.includes(p.type)) { const bc = BMCH.bcFor(m, f, p); m.fields[f].bc[p.name] = { type: bc.type, value: v }; }
            }
          });
          tab = 'fields'; show();
        } }, 'Use in k, epsilon and omega files'), note('Fully developed internal-flow estimates: I = 0.16 Re^-1/8, mixing length 0.07 D.'));
      return out;
    },
    grid() {
      const m = app.model(), bad = app.report().errors.length || !m.blocks.length;
      const out = [el('h3', {}, '1. Make three meshes')];
      if (bad) out.push(note('Fix the errors under Checks first.'));
      else {
        out.push(form(study, [['factor', 'Refinement ratio per direction']], show));
        const f = study.factor >= 1.1 ? study.factor : 1.5;
        const meshes = [['coarse', 1 / f], ['medium', 1], ['fine', f]].map(([name, k]) => ({ name, m: k === 1 ? BM.clone(m) : BMCH.refine(m, k) }));
        out.push(table(['Mesh', 'Cells'], meshes.map(x => [x.name, String(BMCH.cellCount(x.m))])),
          el('button', { id: 'bGrid', onclick: () => {
            const files = meshes.map(x => ({ path: x.name + '/system/blockMeshDict', text: BM.exportDict(x.m) }));
            [study.N3, study.N2, study.N1] = meshes.map(x => BMCH.cellCount(x.m));
            study.dim = m.mode !== 'axi' && m.sideType !== 'empty' ? 3 : 2;
            $('tdlg').close(); app.save('grid-study.zip', BMCH.zip(files));
          } }, 'Download three dictionaries (.zip)'),
          note('The mesh on screen is the medium one. Grading is kept, so near-wall cell sizes (and y+) change between meshes.'));
      }
      out.push(el('h3', {}, '2. Grid Convergence Index'), form(study, [['N1', 'Cells, fine'], ['N2', 'Cells, medium'], ['N3', 'Cells, coarse'], ['f1', 'Result, fine'], ['f2', 'Result, medium'], ['f3', 'Result, coarse'], ['dim', 'Dimensions (2 or 3)']], show));
      if ([study.f1, study.f2, study.f3].every(v => v !== '')) {
        const r = BMCH.gci(study);
        if (r.error) out.push(note(r.error));
        else out.push(table(['Quantity', 'Value'], [['Observed order p', fmt(r.p)], ['Extrapolated value', String(+r.extrapolated.toPrecision(6))], ['GCI on fine mesh (%)', fmt(r.gci)], ['r21, r32', fmt(r.r21) + ', ' + fmt(r.r32)]]),
          r.oscillatory ? note('Convergence is oscillatory: report this and treat the index with caution.') : null);
      }
      out.push(note('Procedure of Celik et al., J. Fluids Eng. 130 (2008) 078001.'));
      return out.filter(Boolean);
    },
    body() {
      return [note('A box (for example a cube) held inside a round pipe, with the fluid meshed all around it. Flow goes along z from the inlet to the outlet. Change the layers later in the Case tab.'),
        form(body, [['R', 'Pipe radius (m)'], ['length', 'Pipe length (m)'], ['width', 'Box width, x (m)'], ['height', 'Box height, y (m)'], ['bodyLength', 'Box length, z (m)'], ['start', 'Box starts at z (m)'], ['cell', 'Target cell size (m)']], () => {}),
        el('button', { id: 'bBody', onclick: e => { const m = BMCH.bodyInPipe(body); if (!m) { e.target.textContent = 'Check the sizes: the box must fit inside the pipe'; return; } $('tdlg').close(); app.replace(m, true); } }, 'Create (replaces the drawing; Undo restores it)')];
    },
    ogrid() {
      return [note('Draws a pipe cross-section and extrudes it along the pipe, with inlet and outlet ends. Add a wall thickness for conjugate heat transfer.'),
        form(pipe, [['R', 'Inner radius (m)'], ['length', 'Length (m)'], ['nCore', 'Cells per quarter'], ['nRadial', 'Radial cells'], ['grading', 'Radial expansion (below 1: fine at wall)'], ['nz', 'Cells along pipe'], ['core', 'Core size (0.2 to 0.8)'], ['wallThickness', 'Solid wall thickness (m)'], ['nWall', 'Cells through wall']], () => {}),
        el('button', { id: 'bOgrid', onclick: () => { const m = BMCH.ogrid(pipe); if (!m) return; $('tdlg').close(); app.replace(m, true); } }, 'Create (replaces the drawing; Undo restores it)')];
    }
  };
  function show() {
    $('tabs').replaceChildren(...TABS.map(([k, label]) => el('button', { className: k === tab ? 'on' : '', 'data-tab': k, onclick: () => { tab = k; show(); } }, label)),
      el('button', { id: 'bTClose', style: 'margin-left:auto', onclick: () => $('tdlg').close() }, 'Close'));
    const top = $('tbody').scrollTop;
    $('tbody').replaceChildren(...pages[tab]());
    $('tbody').scrollTop = top;
  }
  $('bTools').onclick = () => { show(); $('tdlg').showModal(); };
};
})();
