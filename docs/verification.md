# Verification

Pass marks were fixed before the first run. Reproduce with `node test/bench.js` (set `FOAM_BASHRC`).
All results below are from openfoam.com v1912.

| Benchmark | Result | Reference | Pass mark | Outcome |
|---|---|---|---|---|
| Lid-driven cavity, Re 100, centre-line u | largest difference 0.0028 | Ghia et al. (1982) | 0.01 | Pass |
| Laminar pipe, friction factor x Re | 64.10 | 64 | 1 % | Pass |
| Laminar pipe, Nusselt number, uniform heat flux | 4.370 | 48/11 = 4.364 | 2 % | Pass |
| Turbulent pipe, Re 1e5, k-epsilon, y+ 50 | f = 0.01748 | Petukhov 0.01799 | 5 % | Pass (2.8 % low) |
| Turbulent pipe, Re 1e5, k-omega SST, y+ 1 | f = 0.01672 | Petukhov 0.01799 | 5 % | **Fail** (7.1 % low) |

For the SST case a finer radial mesh (65 cells instead of 36, `REFINE=1`) gave f = 0.01688, still 6.2 % low.
The cause has not been found, so do not rely on this set-up for wall friction without your own validation.

Each case used one mesh, apart from the SST check. No grid convergence index was computed.
Not verified: conjugate heat transfer, separated flow (backward-facing step), Foundation OpenFOAM releases.

## Box in a round pipe (layers with solid blocks), OpenFOAM v1912
Pipe radius 0.05 m, length 0.3 m, 0.03 m cube starting at z = 0.1 m. `checkMesh`: Mesh OK, one region, volume and cube face count as expected (mesh tests). Laminar `simpleFoam` run (U = 0.01 m/s, nu = 1e-5 m2/s, cell 0.004 m) converged in 96 iterations with equal inflow and outflow (7.804e-5 m3/s). This shows the mesh is usable; the drag and wake have not been compared with reference data.
