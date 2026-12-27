---
name: open3dbuilds
description: Drive a locally running open3dbuilds workbench — push parametric 3D geometry into a live browser viewport, read the pin notes a person placed directly on the 3D model, answer them, and read CAD kernel diagnostics. Use when the user asks you to model, modify or inspect a 3D-printable part and has open3dbuilds running locally.
---

# open3dbuilds

open3dbuilds is a browser-based parametric CAD workbench for 3D-printable parts. This skill
lets you put geometry on the user's screen and read what they mark on it, so a modelling
conversation happens against a real solid rather than a description of one.

## When to use this

Use it when the user is designing something physical — a bracket, an enclosure, a stand, a
jig — and has open3dbuilds running on their machine. Do not use it to *render* an existing
file; use it to author geometry they will print.

## Setup

Requires Node 18+ and a locally running workbench (`pnpm dev`, default
`http://127.0.0.1:3000`). Set `OPEN3DBUILDS_URL` to point elsewhere. The bridge refuses to
run on a public host unless the operator sets `OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE=1`, so this
only ever talks to localhost.

Either register the MCP server:

```
claude mcp add open3dbuilds -- node packages/agent-skill/scripts/mcp-server.mjs
```

which exposes `o3d_push_model`, `o3d_read_pins`, `o3d_reply_pin` and `o3d_get_diagnostics`;
or use the CLI directly:

```bash
node packages/agent-skill/scripts/open3dbuilds-cli.mjs status
SESSION=$(node packages/agent-skill/scripts/open3dbuilds-cli.mjs open --title "Bracket v1")
node packages/agent-skill/scripts/open3dbuilds-cli.mjs push --id "$SESSION" --file spec.json
node packages/agent-skill/scripts/open3dbuilds-cli.mjs notes --id "$SESSION" --open-only
node packages/agent-skill/scripts/open3dbuilds-cli.mjs reply --id "$SESSION" --pin <pinId> --text "Slot widened to 8.4 mm"
```

`open` prints the session id on stdout and the URL to open on stderr, so `$(...)` captures
just the id.

## The workflow

1. **Open a session** and tell the user the URL. They must open it; the model appears in
   that tab and nowhere else.
2. **Push a spec.** The viewport rebuilds immediately in the CAD kernel.
3. **Ask them to pin what is wrong.** They click a face in the 3D view and type a note. Each
   note comes back with its millimetre position on the geometry and the part it landed on —
   far more precise than "make the hole bigger".
4. **Read the pins, change the spec, push again, reply to each pin.** A reply shows up
   inside that pin's popover, so the user sees which of their notes you addressed.
5. **Check diagnostics** after a push: the kernel reports non-watertight solids, failed
   booleans and interference.

## The CAD DSL payload

A spec is JSON. All coordinates and sizes are **millimetres**; Z is up; the part sits on the
bed at Z = 0.

```json
{
  "id": "laptop-riser",
  "title": "Laptop riser",
  "description": "Angled riser with a cable slot",
  "params": [
    { "key": "scale", "label": "Overall Scale", "value": 1.0,
      "min": 0.5, "max": 2.0, "step": 0.05, "unit": "ratio" }
  ],
  "primitives": [
    {
      "id": "base", "name": "Base plate", "kind": "rounded_box",
      "position": [0, 0, 6], "size": [220, 160, 12], "bevel": 3,
      "colorHex": "#6b8ab5", "material": "pla"
    },
    {
      "id": "cable-slot", "name": "Cable slot", "kind": "cylinder",
      "operation": "subtract",
      "position": [0, -70, 6], "size": [18, 18, 24],
      "rotationDeg": [90, 0, 0],
      "colorHex": "#c4694b"
    }
  ]
}
```

- `kind`:
  - Core solids: `box`, `rounded_box`, `cylinder`, `cone`, `sphere`, `capsule`, `torus`, `sdf_gyroid` (TPMS gyroid lattice).
  - 2D profiles: `extrude_polygon` (`profile2d` + optional `holes2d`), `revolve_profile` (`profile2d` as `[radius, z]` pairs).
  - Mechanical library: `spur_gear` (`teeth`, `moduleMm`, `boreDiameter`, `backlashMm`), `helical_thread` (`pitchMm`), `pcb_standoff`, `vent_grille`, `bolt_pattern`, `snap_clip`, `hinge_joint`.
- `size` is `[widthX, depthY, heightZ]` in millimetres for boxes and `[diameterX, diameterY, heightZ]` for cylinders, capsules, spheres, and cones (for `cone`, `size[0]` is bottom diameter, `size[1]` is top diameter, `size[2]` is height).
- `position` is the primitive's **centre**, so a part resting on the bed at `Z = 0` has `position[2] = heightZ / 2`.
- `operation`: `"add"` (default), `"subtract"` (holes/slots/pockets), or `"intersect"`. Use `targetIds` to scope a cut to specific primitives or a `partGroup`.
- Modifiers & parametric helpers: `partGroup` (monolithic union group), `bevel` / `filletMm` / `chamferMm`, `shellThicknessMm` + `shellOpenFace` (`top`/`bottom`/`front`/`back`/`left`/`right`), `sizeExpr` / `positionExpr` (safe arithmetic formulas over `params`), and `repeat` (linear/polar array up to 36 copies).
- `params` are sliders the user can drag afterwards. Always include at least `scale`.
- Pin notes include both `position` (`[x, y, z]` mm) and `normal` (`[nx, ny, nz]` outward face normal) so you know which face side the user clicked.

## Rules worth following

- **Design for FDM printing.** Avoid overhangs steeper than 45° from vertical, keep walls at
  or above 1.6 mm (4 perimeters at 0.4 mm), and add a 0.2–0.4 mm clearance on any fit.
- **Name primitives the way a person would** — "Hinge pin", "Cable slot" — because those names
  become the part list, the build steps and the pin-note labels the user reads.
- **Reply to every pin you acted on.** An unanswered pin reads as ignored.
- **Say what you changed in millimetres.** "Widened the slot from 7.0 to 8.4 mm" is reviewable;
  "made the slot bigger" is not.
- **Never claim a simulation you did not run.** The workbench has its own stress-test and
  print-check panels; point the user at those rather than asserting a part is strong enough.
