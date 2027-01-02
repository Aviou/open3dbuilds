# Native parameter search

Open a completed custom build in the workbench, restore suppressed features and reset joints to their default pose. Finish editing and exit version comparison before inspecting the model. In the design search dialog, choose native parameters under **Design variables** and enter values on each slider's grid. The browser rebuilds the actual features, including Boolean cuts such as a through hole. Only geometry and study inputs need to be sent for evaluation. The adapter does not send recipe source or run generated code on the server.

For example, consider a 40 × 30 mm plate with a through hole and a separate 10 × 10 × 8 mm post. Vary plate thickness over 3 and 4 mm and bore diameter over 5 and 6 mm. Starting at 3 and 5 gives four designs. Starting at 3 and 4 gives five because the current design is always included. For this fixture the expected total volume in mm³ is

```text
800 + thickness × (1200 − π × diameter² / 4)
```

All other parameters retain their live values. Check the selected part numbers, interfaces and intended function of the winning geometry before applying it. Applying a changed design patches the current draft in one undoable edit. Save a version separately if needed.

## Scope and limits

- Up to six distinct controls, 24 designs including the original, 1–32 solids, 16 MiB per STEP file and 32 MiB for the whole sweep. Duplicate values collapse. Oversize grids are rejected before rebuilding. This is a finite Cartesian search with no claim of a continuous optimum.
- Controls must have unique supported keys, finite bounds and a positive step. New values must stay within bounds on the grid, with integer values for counts. Scripted Replicad models expose only explicitly declared controls. An undeclared editor scale slider would have no effect on a script.
- A dedicated browser worker runs the standard kernel build and analytic STEP export for each design. The editor remains unchanged during evaluation. Cancellation disposes the worker. Unsupported operations, warnings, invalid solids or inconsistent exports stop the entire sweep. Imported files require the separate STEP workflow.
- Declarative assemblies need one closed, positive-volume solid per named part, with a matching instance and no reference props. Stable group IDs, names, ordered additive primitive IDs and group order must match the baseline throughout. Give each part a distinct short ASCII name that round-trips through STEP. Scripted Replicad models are restricted to one solid because a script can reorder its results or reuse positional IDs.

## Body identity and motion

Numbers are **one-based in export order**. Moving a part past another part leaves its number unchanged. For the native exporter's flat STEP layout, the adapter checks ordered PRODUCT names for assemblies and counts one MANIFOLD_SOLID_BREP or BREP_WITH_VOIDS per product. It also checks the exporter's reported count against the preview. A split solid, merged groups, reordered products or changed component membership can invalidate loads and clearance pairs, so the search stops. These checks are specific to the native exporter. For externally supplied STEP sets, preserve the same solid order yourself.

Stable body identity does not guarantee unchanged faces, bore count or attachment locations. Inspect these features separately. In the preview, click a solid or legend entry to check its number. The pose slider synchronizes motions at the same sample fraction. Slides use millimetres along world axes. Rotations use right-handed degrees about a fixed world pivot. Multiple motions on the same part compose in list order. Incomplete motions are omitted from the preview with a warning. A box-only preview shows bounds and cannot show exact gaps. Sampled clearances can miss contact between poses. Static structural analysis applies at rest.

## Adapter and verification

`recipeParameters()` reads live controls. `generateRecipes([], progress, signal)` inspects only the current build, including eligible models without controls. With ranges, index zero is the baseline followed by the remaining unique combinations in input order. Each row carries the selected keys only, including the baseline. Pass the original zero-based candidate index to `apply(index)`, regardless of ranking. Applying index zero checks freshness without making an edit. Keep the signal live until application. Changing projects, versions, recipe, parameter values, controls or pose can invalidate results and require a new sweep.

Run the focused tests from the repository root with the project's dependencies and WASM assets installed.

```sh
node --import ./tests/register-paths.mjs --test tests/recipe-variants.test.ts
```

The tests substitute the worker transport and exercise real Manifold and Replicad/OpenCascade geometry. They read exported STEP back to check the plate and post volumes, and cover scripted geometry, order and grouping failures, invalid grids, cancellation, stale results and undo/redo.
