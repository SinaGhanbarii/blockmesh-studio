# BlockMesh Studio

A browser tool for drawing 2D and axisymmetric multi-block topologies and exporting an OpenFOAM `blockMeshDict`.
No installation and no server: open `dist/blockmesh-studio.html`.

![The editor](docs/img/editor.png)

New here? Follow the [user guide](docs/user-guide.md), which goes from a drawing to a solved case.

## Use
1. Draw blocks (Rectangle, Four points, Circle, Ring, Triangle, Extrude edge). A circle becomes 5 blocks, a ring (hollow circle) 4 and a triangle 3. Corners that snap together link the blocks.
   Drag a shape to move it; shapes that share corners move together. After drawing, the app returns to Select (hold Shift to keep the drawing tool).
   Shift-click, or Shift-drag on empty space, selects several shapes. Copy `Ctrl+C`, paste `Ctrl+V`, duplicate `Ctrl+D`, group `Ctrl+G`, ungroup `Ctrl+Shift+G`.
   A selected shape has resize handles, and exact position, size, rotation and mirroring in the Shape tab. Right-click for a menu.
2. Select edges to set cell counts, grading, curves and patches. Blocks can be set numerically by clicking a vertex.
3. **Save project** (`.json`). This is your source file; the dictionary is generated from it and is not read back.
4. Download `blockMeshDict` into `system/`, then run `blockMesh` and `checkMesh`.

Axisymmetric mode: x is the axis, y the radius. Vertices at y = 0 are collapsed and `wedgeFront`/`wedgeBack` are created.

## 3D view
Rotate the extruded or wedge mesh, coloured by patch. Depth can be exaggerated; axisymmetric cases can be revolved 270° (display only).

## Near-wall sizing
Pick an approach (k-epsilon or k-omega SST with wall functions, or resolved-wall), give U, nu and a Reynolds length,
select an edge running away from a wall and apply. The first cell height is `2 y+ nu / u_tau` (y+ at the cell centre), with
`Cf` from `0.027 Re^-1/7` (external flat plate) or the Petukhov correlation (internal). These are estimates: check `yPlus` after solving.
The turbulence model itself is set in your case files, not in `blockMeshDict`.

## Chemical engineering features
- **Zones:** name blocks as fluid, porous or solid; optional volume source. **Multi-region** export for conjugate heat (`splitMeshRegions`).
- **Baffles:** name an internal edge to make a thin wall (`createBaffles` + STL).
- **Pipes:** O-grid templates, extruded with inlet and outlet ends.
- **Layer sizing:** velocity, thermal (Pr) and species (Sc) layers. Thinning by `Pr^-1/3`, `Sc^-1/3` applies when the wall is resolved.
- **Porous media:** Darcy-Forchheimer coefficients from the Ergun equation (superficial velocity).
- **Tools:** boundary fields (incompressible dimensions), turbulence inlet estimates, dimensionless numbers, three-mesh grid study and GCI (Celik et al. 2008).
- Not included: reaction kinetics, thermophysical properties, `controlDict`/`fvSchemes`/`fvSolution`, boundary fields for multi-region cases.

## Verification (openfoam.com v1912 and v2412)
A test kit (`node test/kit.js outDir`, then `bash Allrun.sh`) runs the mesh cases. An earlier 21-case version passed on both; cases added since have run on v1912 only. Solver benchmarks and their results, including one that fails, are in [docs/verification.md](docs/verification.md). Conjugate heat is not yet verified.

`node test/run.js` (mesh cases) and `node test/chem.js` (features). In the porous test the solver pressure drop is 2.8% below Ergun
on the coarse example mesh and 0.7% below with the mesh refined 4x.

## What it guarantees and what it does not
- Cell counts and grading are kept identical along every chain of linked edges.
- Internal faces are never written to `boundary`.
- It checks topology (inverted or overlapping blocks, cyclic pairing, patch names). It does not assess mesh quality.
- The cell preview is an interpolation for guidance; `blockMesh` defines the real points.

## Limitations (version 1)
- No general 3D layouts (straight extrusions such as pipes are supported), STL import, `project` edges, variables/`#calc`, or import of existing dictionaries.
- Grading is chain-wide `simpleGrading`; opposite sides of a block cannot be graded differently (`edgeGrading`).
- Tested with openfoam.com v1912 and v2412. **Not yet tested with any Foundation release.**

## Develop
    python3 build.py        # rebuild dist/
    node test/run.js        # export cases; runs blockMesh and checkMesh if installed
    node test/chem.js       # zones, baffles, porous, source, grid study (needs OpenFOAM)
    python3 test/ui.py      # browser test (needs Playwright and Chrome)
Set `FOAM_BASHRC` to the `etc/bashrc` of the OpenFOAM version you want to test.

## Citing
See [CITATION.cff](CITATION.cff).

## Trade mark
This offering is not approved or endorsed by OpenCFD Limited, producer and distributor of the OpenFOAM software via www.openfoam.com, and owner of the OPENFOAM® and OpenCFD® trade marks.

## Licence
MIT. See [LICENSE](LICENSE).
