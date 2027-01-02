# Verification

Pass marks were fixed before the first run. Reproduce with `node test/bench.js` (set `FOAM_BASHRC`).
All results below are from openfoam.com v1912.

| Benchmark | Result | Reference | Pass mark | Outcome |
|---|---|---|---|---|
| Lid-driven cavity, Re 100, centre-line u | largest difference 0.0028 | Ghia et al. (1982) | 0.01 | Pass |
| Laminar pipe, friction factor x Re | 64.10 | 64 | 1 % | Pass |
| Laminar pipe, Nusselt number, uniform heat flux | 4.370 | 48/11 = 4.364 | 2 % | Pass |
| Turbulent pipe, Re 1e5, k-epsilon, y+ 50 | f = 0.01748 | Petukhov 0.01799 | 5 % | Pass (2.8 % low) |
| Turbulent pipe, Re 1e5, k-omega SST, y+ 0.2 | f = 0.01778 | Petukhov 0.01799 | 5 % | Pass (1.2 % low) |

### The k-omega wall mesh
The SST case was first run with y+ 1 and failed (f = 0.01672, 7.1 % low). The pass mark was kept; the cause was the first-cell height.
Changing the k and nut wall conditions or using second-order turbulence schemes did not move the result, fixing omega at the wall
moved it by about 1 %, and refining the rest of the mesh at y+ 1 (65 radial cells) still left it 6.2 % low.
Error in f against Petukhov, fully developed pipe, OpenFOAM v1912:

| First-cell y+ | SST, Re 2e4 | SST, Re 1e5 | SST, Re 5e5 | k-omega, Re 1e5 |
|---|---|---|---|---|
| 1 | -6.4 % | -7.2 % | -6.9 % | -6.0 % |
| 0.2 | +0.1 % | -1.2 % | -1.6 % | -0.4 % |
| 0.1 | +1.6 % | +0.1 % | -0.4 % | +0.9 % |

At Re 1e5 SST also gave -8.6 % (y+ 2), -4.2 % (y+ 0.5), +1.0 % (y+ 0.05) and +1.3 % (y+ 0.02). At y+ 0.2 the app's grading
uses 45 radial cells instead of 36. This applies to these pipe cases; flat plates, separated flow, heat transfer and other
OpenFOAM releases were not tested. The runs are listed in [sst-wall-study.csv](sst-wall-study.csv).

Each benchmark uses one mesh; the SST study above varied it. No grid convergence index was computed.
Not verified: conjugate heat transfer, separated flow (backward-facing step), Foundation OpenFOAM releases.

## Box in a round pipe (layers with solid blocks), OpenFOAM v1912
Pipe radius 0.05 m, length 0.3 m, 0.03 m cube starting at z = 0.1 m. `checkMesh`: Mesh OK, one region, volume and cube face count as expected (mesh tests). Laminar `simpleFoam` run (U = 0.01 m/s, nu = 1e-5 m2/s, cell 0.004 m) converged in 96 iterations with equal inflow and outflow (7.804e-5 m3/s). This shows the mesh is usable; the drag and wake have not been compared with reference data.
