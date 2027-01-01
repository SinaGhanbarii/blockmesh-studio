/* 3D preview of the extruded or wedge mesh, in plain WebGL (no libraries). */
(function () {
'use strict';
const COLOURS = [[0.20, 0.55, 0.85], [0.90, 0.50, 0.13], [0.25, 0.65, 0.35], [0.75, 0.30, 0.55], [0.55, 0.45, 0.80], [0.70, 0.62, 0.15], [0.15, 0.65, 0.65]];
const NEUTRAL = [0.72, 0.76, 0.81];

window.BMView3D = function (canvas, model, ok) {
  const $ = id => document.getElementById(id);
  const gl = canvas.getContext('webgl', { antialias: true });
  let on = false, yaw = -0.6, pitch = 0.45, zoom = 1, pan = [0, 0], tris = null, lines = null, drag = null;
  let prog, loc;
  if (gl) {
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec3 p; attribute vec3 c; uniform mat4 M; varying vec3 v; void main(){ v=c; gl_Position=M*vec4(p,1.0); }'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec3 v; void main(){ gl_FragColor=vec4(v,1.0); }'));
    gl.linkProgram(prog);
    loc = { p: gl.getAttribLocation(prog, 'p'), c: gl.getAttribLocation(prog, 'c'), M: gl.getUniformLocation(prog, 'M') };
  }

  /* Layered meshes: only the faces on the boundary, including the surfaces of solid bodies. */
  /* Build surface triangles and mesh lines, centred and scaled to fit a unit sphere. */
  function build() {
    const m = model(), axi = m.mode === 'axi', revolve = axi && $('o3revolve').checked;
    $('o3rev').hidden = !axi; $('o3thick').hidden = axi;
    const T = [], L = [], tc = [], lc = [], legend = new Map();
    if (!m.blocks.length || !ok()) return { T, tc, L, lc, legend };
    const stretch = Math.pow(10, parseFloat($('o3depth').value));
    const layersOf = b => {
      if (axi) return layers;
      const z = BM.extrusion(m, b), n = Math.min(z.nz, 100);
      return Array.from({ length: n + 1 }, (_, i) => stretch * (z.z0 + z.h * i / n));
    };
    // the third coordinate: layer positions (z for extrusion, angle for wedge)
    let layers;
    if (axi) {
      const a0 = revolve ? 0 : -m.wedgeAngle * Math.PI / 360, a1 = revolve ? 1.5 * Math.PI : -a0, n = revolve ? 36 : 1;
      layers = Array.from({ length: n + 1 }, (_, i) => a0 + (a1 - a0) * i / n);
    }
    const at = (q, w) => axi ? [q.x, q.y * Math.cos(w), q.y * Math.sin(w)] : [q.x, q.y, w];
    const quad = (a, b, c, d, col) => { for (const p of [a, b, c, a, c, d]) { T.push(...p); tc.push(...col); } };
    const line = (a, b) => { L.push(...a, ...b); for (let i = 0; i < 2; i++) lc.push(0.12, 0.14, 0.17); };
    const meshOn = $('o3mesh').checked;
    const cap = Math.min(400, Math.max(40, Math.floor(600 / Math.sqrt(m.blocks.length))));
        const caps = axi ? 'wedge faces' : m.sideType === 'empty' ? 'front and back (empty)' : 'front and back';
    if (!BM.layered(m)) legend.set(caps, NEUTRAL);
    for (const b of m.blocks) {
      const G = BM.blockGrid(m, b, cap), nx = G.length - 1, ny = G[0].length - 1;
      let fill = NEUTRAL;
      if (b.zone) {
        const i = Math.max(0, Object.keys(m.zones).indexOf(b.zone));
        fill = [[0.93, 0.76, 0.58], [0.62, 0.86, 0.70], [0.80, 0.68, 0.91], [0.62, 0.84, 0.89], [0.92, 0.66, 0.76], [0.80, 0.88, 0.60]][i % 6];
        legend.set('zone ' + b.zone, fill);
      }
      const own = layersOf(b);
      (BM.layered(m) ? [] : [own[0], own[own.length - 1]]).forEach(w => {
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) quad(at(G[i][j], w), at(G[i + 1][j], w), at(G[i + 1][j + 1], w), at(G[i][j + 1], w), fill);
        for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) if (meshOn || i === 0 || i === nx) line(at(G[i][j], w), at(G[i][j + 1], w));
        for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) if (meshOn || j === 0 || j === ny) line(at(G[i][j], w), at(G[i + 1][j], w));
      });
    }
    function layeredFaces() {
      const z = BM.levels(m), walls = $('o3walls').checked, grids = new Map();
      const grid = b => grids.get(b.id) || grids.set(b.id, BM.blockGrid(m, b, cap)).get(b.id);
      for (const f of BM.layerFaces(m)) {
        const G = grid(f.block), nx = G.length - 1, ny = G[0].length - 1, isEnd = f.patch !== m.obstacle;
        if (!f.side) {
          const h = stretch * z[f.level], col = colourOf(f.patch);
          for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) quad(at(G[i][j], h), at(G[i + 1][j], h), at(G[i + 1][j + 1], h), at(G[i][j + 1], h), col);
          for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) if (meshOn || i === 0 || i === nx) line(at(G[i][j], h), at(G[i][j + 1], h));
          for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) if (meshOn || j === 0 || j === ny) line(at(G[i][j], h), at(G[i + 1][j], h));
          continue;
        }
        const [v0, v1, v2, v3] = f.block.v;
        const pts = [[v0, v1, () => G.map(c => c[0])], [v1, v2, () => G[nx]], [v2, v3, () => G.map(c => c[ny]).reverse()], [v3, v0, () => G[0].slice().reverse()]]
          .find(s => s[0] === f.a && s[1] === f.b)[2]();
        // the walls switch hides the outer walls; the solid body stays
        const show = walls || !isEnd, n = Math.min(m.layers[f.k].nz, 100), col = colourOf(f.patch);
        const w = Array.from({ length: n + 1 }, (_, i) => stretch * (z[f.k] + m.layers[f.k].h * i / n));
        for (let i = 0; i < pts.length - 1 && show; i++) for (let l = 0; l < n; l++) quad(at(pts[i], w[l]), at(pts[i + 1], w[l]), at(pts[i + 1], w[l + 1]), at(pts[i], w[l + 1]), col);
        for (let i = 0; i < pts.length; i++) if ((show && meshOn) || i === 0 || i === pts.length - 1) line(at(pts[i], w[0]), at(pts[i], w[n]));
        w.forEach((h, l) => { if ((show && meshOn) || l === 0 || l === n) for (let i = 0; i < pts.length - 1; i++) line(at(pts[i], h), at(pts[i + 1], h)); });
      }
    }
    const P = BM.pmap(m);
    const colourOf = name => {
      if (!legend.has(name)) {
        const idx = m.patches.findIndex(p => p.name === name);
        legend.set(name, idx < 0 ? (name === m.obstacle ? [0.85, 0.35, 0.25] : [0.5, 0.5, 0.5]) : COLOURS[idx % COLOURS.length]);
      }
      return legend.get(name);
    };
    if (BM.layered(m)) layeredFaces();
    else for (const [k, list] of BM.edgeUse(m)) {
      if (list.length !== 1) continue;
      const walls = $('o3walls').checked, meshSide = meshOn && walls;   // without walls, only their outline is drawn
      const { block, a, b } = list[0];
      if (axi && Math.abs(P.get(a).y) < 1e-9 && Math.abs(P.get(b).y) < 1e-9) continue;
      const G = BM.blockGrid(m, block, cap), [v0, v1, v2, v3] = block.v;
      const sideOf = [[v0, v1, () => G.map(c => c[0])], [v1, v2, () => G[G.length - 1]], [v2, v3, () => G.map(c => c[c.length - 1]).reverse()], [v3, v0, () => G[0].slice().reverse()]];
      const pts = sideOf.find(s => s[0] === a && s[1] === b)[2]();
      const name = m.boundary[k] || 'unassigned';
      const col = colourOf(name), own = layersOf(block);
      for (let i = 0; i < pts.length - 1; i++) for (let w = 0; w < own.length - 1 && walls; w++)
        quad(at(pts[i], own[w]), at(pts[i + 1], own[w]), at(pts[i + 1], own[w + 1]), at(pts[i], own[w + 1]), col);
      for (let i = 0; i < pts.length; i++) if (meshSide || i === 0 || i === pts.length - 1)
        for (let w = 0; w < own.length - 1; w++) line(at(pts[i], own[w]), at(pts[i], own[w + 1]));
      own.forEach((w, n) => {
        if (meshSide || n === 0 || n === own.length - 1) for (let i = 0; i < pts.length - 1; i++) line(at(pts[i], w), at(pts[i + 1], w));
      });
    }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < T.length; i++) { const d = i % 3; if (T[i] < lo[d]) lo[d] = T[i]; if (T[i] > hi[d]) hi[d] = T[i]; }
    const c = lo.map((v, d) => (v + hi[d]) / 2), r = Math.hypot(...hi.map((v, d) => v - lo[d])) / 2 || 1;
    for (const arr of [T, L]) for (let i = 0; i < arr.length; i++) arr[i] = (arr[i] - c[i % 3]) / r;
    return { T, tc, L, lc, legend };
  }

  function upload(pos, col) {
    const make = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); return b; };
    return { p: make(pos), c: make(col), n: pos.length / 3 };
  }
  function free(o) { if (o) { gl.deleteBuffer(o.p); gl.deleteBuffer(o.c); } }

  function render() {
    if (!on || !gl) return;
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!tris || !tris.n) return;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const k = 0.95 * zoom * Math.min(w, h), sx = k / w, sv = k / h;
    // orthographic: yaw about y, then pitch about x (column-major)
    const M = new Float32Array([
      sx * cy, sv * sp * sy, 0.3 * cp * sy, 0,
      0, sv * cp, -0.3 * sp, 0,
      sx * sy, -sv * sp * cy, -0.3 * cp * cy, 0,
      pan[0], pan[1], 0, 1]);
    gl.useProgram(prog); gl.uniformMatrix4fv(loc.M, false, M);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
    for (const [o, mode] of [[tris, gl.TRIANGLES], [lines, gl.LINES]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, o.p); gl.enableVertexAttribArray(loc.p); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, o.c); gl.enableVertexAttribArray(loc.c); gl.vertexAttribPointer(loc.c, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(mode, 0, o.n);
    }
  }

  function update() {
    if (!on) return;
    const legend = $('legend');
    if (!gl) { legend.textContent = '3D needs WebGL, which this browser does not provide.'; return; }
    const d = build();
    free(tris); free(lines);
    tris = upload(d.T, d.tc); lines = upload(d.L, d.lc);
    legend.replaceChildren(...[...d.legend].map(([name, c]) => {
      const s = document.createElement('span'), i = document.createElement('i');
      i.style.background = `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
      s.append(i, name); return s;
    }));
    if (!d.T.length) legend.textContent = 'Fix the errors listed under Checks to see the 3D view.';
    render();
  }

  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey }; });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) { pan[0] += 2 * dx / canvas.clientWidth; pan[1] -= 2 * dy / canvas.clientHeight; }
    else { yaw += dx * 0.008; pitch = Math.max(-1.55, Math.min(1.55, pitch + dy * 0.008)); }
    render();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.2, Math.min(200, zoom * Math.exp(-e.deltaY * 0.0012))); render(); }, { passive: false });
  for (const id of ['o3mesh', 'o3walls', 'o3revolve', 'o3depth']) $(id).addEventListener('change', update);
  $('o3reset').addEventListener('click', () => { yaw = -0.6; pitch = 0.45; zoom = 1; pan = [0, 0]; render(); });
  new ResizeObserver(render).observe(canvas);
  return { update, show(v) { on = v; update(); } };
};
})();
