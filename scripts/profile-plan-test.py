"""Check offset sense, scheduling, stock fit and failure modes."""

import math

from profile_plan import plan

plate = {
    "outer": [[0, 0], [80, 0], [80, 40], [0, 40]],
    "holes": [[[5, 5], [5, 13], [13, 13], [13, 5]]],
    "thickness": 4,
}
job = plan(plate, "cnc", 2, 1.5, 600, 50, 180, 2, 5)
assert job["layout"]["rotate90"] and job["layout"]["capacity"] == 2
assert job["layout"]["sheets"] == 3
assert job["passCount"] == 3 and job["depthPerPassMm"] <= 1.5
hole, outside = job["contours"]
assert hole["kind"] == "opening" and math.isclose(hole["lengthMm"], 24)
assert min(x for x, y in hole["xyMm"]) == 6 and min(x for x, y in outside["xyMm"]) == -1
assert math.isclose(outside["lengthMm"], 240 + 2 * math.pi, abs_tol=0.005)
assert 0.8 < job["unreachableAreaMm2"] < 0.9
assert math.isclose(
    job["idealCutMinutes"], (hole["lengthMm"] + outside["lengthMm"]) * 5 * 3 / 600
)
laser = plan(plate, "laser", 0.15, None, 400, 300, 200, 2, 10)
assert laser["passCount"] == 1 and laser["layout"]["capacity"] == 12
for parameters in [
    (8, 2, 300, 200),
    (2, 0, 300, 200),
    (2, 1, 20, 20),
    (2, 0.001, 300, 200),
]:
    try:
        d, z, x, y = parameters
        plan(plate, "cnc", d, z, 600, x, y, 2, 5)
    except ValueError:
        continue
    raise AssertionError("Invalid job accepted")
print("Stock, CNC, laser and rejection checks passed")
