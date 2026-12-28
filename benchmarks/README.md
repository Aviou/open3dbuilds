# Rust/WASM interchange decision

Keep OpenCascade as the production solid kernel for enclosure generation,
verification and FEM. The tested vcad distribution loses solid topology on
two central operations. Do not select a kernel solely from volume agreement.

| Case | OCCT baseline | vcad → OCCT | vcad → vcad → OCCT | OCCT → vcad → OCCT |
| --- | --- | --- | --- | --- |
| Plate | pass | pass | pass | timeout |
| Cylinder | pass | pass | pass | timeout |
| Plate with four holes | pass | zero solids | zero solids | timeout |
| Hollow tray | pass | zero solids | zero solids | timeout |
| Cylindrical boss | pass | pass | pass | timeout |
| Filleted box | pass | pass | pass | timeout |

[Recorded measurements](interchange.json) use CadQuery 2.8.0 and the
Rust/WASM kernel in [vcad](https://github.com/muni-works/vcad) distributed
in @vcad/mcp 0.11.0-main.171 (build 7ae7e5c14f00d443b5aa75462f3c00ba8fc8886a).
This is a pinned package comparison, not a result for all Rust kernels,
current development branches, native vcad builds or the desktop editor.

The tray volume was 14712 mm³ in both engines. In a separate check FreeCAD
1.0 Part.read returned a compound of two shells with no solid. The drilled
plate gave five shells and no solid. The plain plate gave one solid.
FreeCAD also uses OpenCascade, so this is a second client of the same kernel
family. Conversely, the cylinder's reported vcad volume was 1570.166 mm³
versus the analytic 1570.796 mm³, yet its exported STEP volume matched the
reference to floating point precision.

## Reproduce

From the repository root with Node 24, npm and the CadQuery environment:

    python benchmarks/compare.py

Or pass a local copy of the exact npm tarball as the first argument.
The script checks its SHA-256, extracts the WASM and uses the bundled
bindings before the MCP startup code in a temporary directory. It does
not start the MCP server. The bindings are internal and version specific.
No bundled third-party source is committed. Results overwrite interchange.json.

Each direction runs in a fresh Node process with a ten-second limit.
The reverse path registers the STEP source and reads body zero before
re-export. A timeout is a failed workflow within that budget, not proof
that the file is unsupported. Runtime overhead, memory and throughput
are not ranked. All produced files must reopen in OCCT as one valid solid
with at most 0.01 mm deviation on each bounding-box limit and at most
0.01 percent relative volume error. The holes, tray and boss include point
membership checks. These are sample probes, not a proof of geometric identity.
Use the same fixtures and thresholds before proposing a kernel change.
