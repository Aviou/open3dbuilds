"""Reproducible checks of the mesh adjustment policy, independent of Gmsh."""

import numpy as np
from mesh_adjust import adjust

points = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]])
cells = np.array([[0, 1, 2, 3], [0, 1, 2, 4]])
fine = lambda *args: (points, cells)
assert adjust(None, 1 / 3, 1, fine)["effective"] == 1


def inaccurate(_, h):
    return (points * 0.9 if h > 0.7 else points), cells


plan = adjust(None, 1 / 3, 1, inaccurate)
assert plan["effective"] == 0.65
assert plan["attempts"][0]["issue"] == "volume deviation"


def excessive(_, h):
    return (points, cells) if h > 1 else (points, np.repeat(cells, 10001, axis=0))


assert adjust(None, 1 / 3, 1, excessive)["effective"] > 1
try:
    adjust(None, 1 / 3, 0.2, lambda *_: (points, cells[:1]))
except ValueError as exc:
    assert "exhausted" in str(exc)
else:
    raise AssertionError("Invalid mesh accepted")
print("Mesh adjustment policy passed")
