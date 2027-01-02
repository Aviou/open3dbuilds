# Linked joint travel

Open **Articulated Desk Lamp** in the gallery, then **Editor → Parts →
Articulated Joints → Link joint travel**. Choose Elbow as driver and Shade
Tilt as follower, enter −1 and press **Link joints**. The elbow slider now
stops at −55° instead of −60° because the shade can only rotate +55°.
With the shoulder still, the two opposite rotations preserve the shade's
orientation while its centre moves.

Use **Unlink** to restore independent control. Editing a link resets the
pose and creates an undoable draft. Saving a project keeps the linkage
in its custom assembly spec. Slider positions are temporary.

## Recipe

Attach a drive to an existing follower in `CustomAssemblySpec.joints`.
A drive references another joint by its ID, independent of the part
hierarchy defined by `parentPartId`.

```json
{
  "id": "nutTravel", "label": "Nut travel", "partId": "nut",
  "kind": "slide", "axis": [0, 0, 1], "pivotMm": [0, 0, 0],
  "unit": "mm", "minVal": 0, "maxVal": 10, "defaultVal": 0,
  "drivenBy": { "jointId": "screwTurn", "ratio": 0.005555555555555556 }
}
```

Travel is relative to each joint's default. Multiply driver displacement
by the signed ratio and add the follower default. The example uses a
2 mm lead divided by 360 degrees. A 20-tooth external gear driving a
40-tooth gear on parallel axes uses −0.5 degrees per degree.

Chains and branches propagate limits back to the independent slider.
Default positions must already lie inside each joint's range. A locked
range disables its slider. Cycles, missing drivers and zero or nonfinite
ratios stop the preview. Assign one moving joint per part.

This is an ideal editor kinematic preview. The solver does not generate
gear teeth, screw geometry or collision responses. It does not impose
physical transmission constraints in Try it, or bake a pose into STEP.

## Checks

From the repository root with Node 22.15+ and dependencies installed:

    node --import ./tests/register-paths.mjs --test tests/joint-drives.test.ts tests/l2-kinematics-filaments-mp4.test.ts

The tests use the workbench store, actual lamp recipe and composed part
transforms. They cover signed gear ratios, screw travel, branches,
locked ranges, invalid dependencies, undo and redo.
