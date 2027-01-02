# Calibrated silhouette to planar CAD

Use the [local CadQuery environment](../ENGINEERING.md). Its existing
requirements pin Pillow, NumPy, contourpy and Shapely. The CLI runs
locally and needs no model provider.

## Input and calibration

Photograph one flat, opaque part directly from above against a uniform,
contrasting background. Keep its entire outline clear of the image
edges. Include the same background in each through-hole. Avoid shadows,
surface text, reflections and perspective. Measure the actual outer
width and thickness independently.

    mkdir profile
    python scripts/photo_profile.py part.png profile --width 80 --thickness 4

For a tilted in-plane view, add `--rotate 12` to correct the orientation
12° clockwise. Negative values turn counterclockwise. The calibration
width is the full horizontal extent after EXIF orientation and this
correction. Both XY axes use the same scale. The lower-left corner of
the bounding rectangle becomes (0, 0), Y points up and the extrusion runs
from Z=0 to the specified thickness. All lengths are in millimetres.

## Outputs and edits

A successful run creates four files in an existing empty directory.

| File | Contents |
| --- | --- |
| profile.step | One B-rep solid, reopened to check validity and volume |
| profile.stl | Triangulated solid |
| profile.svg | Full-size XY silhouette with through-holes |
| profile.json | Editable geometry and calibration |

The JSON schema `open3d/photo-profile@1` stores `width`, `thickness`,
`outer` and `holes`. Each contour is an ordered list of [x, y] vertices
with implicit closure. Holes must be disjoint and inside the outer ring.
Edit vertices, move a hole or change the thickness and rebuild.

    mkdir revised
    python scripts/photo_profile.py profile/profile.json revised --thickness 6

The JSON dimensions apply unless overridden. Rebuilding translates the
profile back to the bounding-box origin and scales it to the target width.
When editing the outer width directly, update `width` as well to preserve
the new coordinates. Rotation is only available for image input.

## Assumptions and limits

The algorithm separates brightness classes using Otsu thresholding,
traces pixel edges and simplifies the polygon at one pixel tolerance.
It accepts either foreground polarity and composites transparency over
white. Holes, arcs and curves are polygonal approximations. Dark markings
may be mistaken for holes. Verify the SVG against the original, check
critical dimensions and confirm the intended cutouts before use.
The volume check establishes agreement with the traced geometry only.
Perspective, lens distortion, depth changes, hidden features and material
properties cannot be recovered from this silhouette.

- Single PNG or JPEG up to 16 MiB, 8 million pixels and 8192 pixels per side.
- Manual rotation between −180° and 180°. Width 1–2000 mm, calibrated
  height 0.1–2000 mm and thickness 0.1–200 mm.
- At most 32 holes, 512 total simplified vertices and 128 KiB of input JSON.
- Low contrast, a blocked margin, separate islands and overly complex
  contours can fail validation. Crop noise or retake the picture.

## Regression

    OPENBLAS_NUM_THREADS=1 python scripts/photo-profile-test.py

The test starts with a synthetic 400 × 200 pixel plate and a square hole.
It checks an 80 × 40 × 4 mm STEP solid with an 8 mm opening, edits the
hole position in JSON and verifies the thicker rebuilt part. It also
checks an inverted, rotated JPEG with a circular cutout and rejects
ambiguous silhouettes, misplaced holes and invalid dimensions.

## Browser and flat-stock planning

Start the [local server](../V2.md). Open **Import → Photo → flat part**
and choose a PNG, JPEG or the previously exported profile.json. Confirm
the width and thickness. Choose Geometry only or add a laser or CNC
contour estimate. Select **Build flat part**. Compare the teal outline
and all openings with the measured part. Orange lines show the nominal
center paths. The download includes the plan when requested. Open the
STEP in the workbench to inspect the solid. Retain the JSON for edits.

The same estimate runs from the command line after creating a profile.

    python scripts/profile_plan.py profile/profile.json --process cnc --stock 300 200 --quantity 5 --diameter 2 --stepdown 1 --feed 600 --margin 3 > cnc.json
    python scripts/profile_plan.py profile/profile.json --process laser --stock 300 200 --quantity 5 --diameter 0.15 --feed 600 --margin 3 > laser.json
    python scripts/profile-plan-test.py
    python scripts/photo-e2e.py

These are example inputs for software tests. Enter measured kerf (laser)
or cutter diameter (CNC) and dimensions in mm, feed in mm/min. The tool
estimates contour travel and ideal time. The plan describes one part,
openings first and outside last. XYZ machine coordinates, setup, lead-ins,
piercing, tabs, clamps, accelerations and transfer moves are outside scope.
There is no G-code, machine connection or compatibility check.

- Center paths offset the shape by half the tool width. Openings shrink.
  Compensation that closes or splits an opening stops the plan. The
  remaining area after reversing the offset estimates inaccessible
  corners and slots. Review all radii and reach independently.
- CNC passes evenly divide the thickness within the specified stepdown.
  Laser estimates assume one through pass. Time counts the total path
  for all requested copies and passes.
- The rectangular grid compares a single orientation with a 90° turn.
  Each side reserves the full tool width plus the margin. Sheet utilization
  uses the actual profile area, excluding holes, over all sheets. This
  conservative layout ignores grain, mixed rotations and shared cut edges.

The phone-width browser test rejects a 9 mm cutter for an 8 mm opening,
rebuilds with a 2 mm tool, downloads the CNC report, edits the JSON
thickness, generates a laser estimate and imports the rebuilt STEP.
