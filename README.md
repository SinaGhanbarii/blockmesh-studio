# BlockMesh Studio

A browser tool for drawing 2D and axisymmetric multi-block topologies and exporting an OpenFOAM `blockMeshDict`.
No installation, no server and no internet connection needed: the whole app is one HTML file.

## How to run

### 1. Get the app
Either clone the repository:

    git clone https://github.com/SinaGhanbarii/blockmesh-studio.git

or, on the GitHub page, choose **Code → Download ZIP** and unzip it.

### 2. Open it
Double-click **`dist/blockmesh-studio.html`**. It opens in your web browser (Windows, Linux or macOS).
Node.js, Python and OpenFOAM are not needed to draw and export.

On the start screen choose **Blank drawing**, **Open project** or an example.

### 3. Make your mesh
1. Draw the blocks, set cell counts and name the boundaries.
2. Press **Save project** to keep your drawing (`.json`).
3. Press **Show blockMeshDict**, then **Download**.

### 4. Run it in OpenFOAM
Copy the downloaded `blockMeshDict` into the `system/` folder of your case, which also needs a `controlDict`
(and `fvSchemes` and `fvSolution` for most tools and all solvers). Then, in an OpenFOAM terminal:

    blockMesh
    checkMesh

**Windows with WSL:** open your Linux terminal and load OpenFOAM (with the Ubuntu package of v2412, type `openfoam2412`).
Your Windows downloads are under `/mnt/c/Users/<your-name>/Downloads/`, so from your case folder:

    cp /mnt/c/Users/<your-name>/Downloads/blockMeshDict system/

For complete, ready-to-run cases see the two worked examples in the [user guide (PDF)](docs/guide/user-guide.pdf).

![The editor](docs/img/editor.png)

## Features
1. Draw blocks (Rectangle, Four points, Circle, Ring, Triangle, Extrude edge). A circle becomes 5 blocks, a ring (hollow circle) 4 and a triangle 3. Corners that snap together link the blocks.
   Drag a shape to move it; shapes that share corners move together. After drawing, the app returns to Select (hold Shift to keep the drawing tool).
   Shift-click, or Shift-drag on empty space, selects several shapes. Copy `Ctrl+C`, paste `Ctrl+V`, duplicate `Ctrl+D`, group `Ctrl+G`, ungroup `Ctrl+Shift+G`.
   A selected shape has resize handles, and exact position, size, rotation and mirroring in the Shape tab. Right-click for a menu.
   Separate shapes can each have their own thickness, start z and cells in z (Shape tab). Joined blocks share them.
   For a body inside a pipe or duct, split the length into layers and mark blocks as solid, or use Tools & case files → Block in a pipe.
2. Select edges to set cell counts, grading, curves and patches. Blocks can be set numerically by clicking a vertex.
3. **Save project** (`.json`). This is your source file; the dictionary is generated from it and is not read back.
4. Export `blockMeshDict` (see *How to run* above).

Axisymmetric mode: x is the axis, y the radius. Vertices at y = 0 are collapsed and `wedgeFront`/`wedgeBack` are created.

## 3D view
Rotate the extruded or wedge mesh, coloured by patch. Depth can be exaggerated; axisymmetric cases can be revolved 270° (display only).

## Near-wall sizing
Pick an approach (k-epsilon or k-omega SST with wall functions, or resolved-wall), give U, nu and a Reynolds length,
select an edge running away from a wall and apply. The first cell height is `2 y+ nu / u_tau` (y+ at the cell centre), with
`Cf` from `0.027 Re^-1/7` (external flat plate) or the Petukhov correlation (internal). These are estimates: check `yPlus` after solving.
For k-omega and SST on resolved walls the default is y+ 0.2: in pipe tests on OpenFOAM v1912, y+ 1 gave friction about
6 to 7 % low ([details](docs/verification.md)).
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
A test kit (`node test/kit.js outDir`, then `bash Allrun.sh`) runs the mesh cases. An earlier 21-case version passed on both; cases added since have run on v1912 only. Solver benchmarks and their results, including a note on the y+ that k-omega needs, are in [docs/verification.md](docs/verification.md). Conjugate heat is not yet verified.

`node test/run.js` (mesh cases) and `node test/chem.js` (features). In the porous test the solver pressure drop is 2.8% below Ergun
on the coarse example mesh and 0.7% below with the mesh refined 4x.

## What it guarantees and what it does not
- Cell counts and grading are kept identical along every chain of linked edges.
- Internal faces are never written to `boundary`.
- It checks topology (inverted or overlapping blocks, cyclic pairing, patch names). It does not assess mesh quality.
- The cell preview is an interpolation for guidance; `blockMesh` defines the real points.

## Limitations (version 1)
- No general 3D layouts (straight extrusions, with solid blocks in z-layers, are supported), STL import, `project` edges, variables/`#calc`, or import of existing dictionaries.
- Grading is chain-wide `simpleGrading`; opposite sides of a block cannot be graded differently (`edgeGrading`).
- Tested with openfoam.com v1912 and v2412. **Not yet tested with any Foundation release.**

## Develop
Only needed if you change the source in `src/`.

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
