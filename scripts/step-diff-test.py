"""Generate disposable STEP fixtures and compare files and committed revisions."""

import json
import math
import os
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

import cadquery as cq
from step_diff import compare

script = Path(__file__).with_name("step_diff.py").resolve()
# A parent Git hook can set GIT_DIR or GIT_INDEX_FILE. Never inherit these.
environment = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}


def plate(x):
    return (
        cq.Workplane("XY")
        .box(50, 20, 6)
        .faces(">Z")
        .workplane()
        .center(x, 0)
        .hole(4)
        .val()
    )


def command(*args, code=0):
    proc = subprocess.run(
        [sys.executable, script, *args],
        capture_output=True,
        check=False,
        text=True,
        env=environment,
    )
    assert proc.returncode == code, proc.stderr
    return proc.stdout


with tempfile.TemporaryDirectory() as work:
    repo = Path(work)

    def git(*args):
        return subprocess.run(
            ["git", "-C", repo, *args],
            capture_output=True,
            check=True,
            env={
                **environment,
                "GIT_CONFIG_GLOBAL": os.devnull,
                "GIT_CONFIG_NOSYSTEM": "1",
                "GIT_AUTHOR_NAME": "Fixture",
                "GIT_COMMITTER_NAME": "Fixture",
                "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
            },
        ).stdout

    git("init", "-q")
    part = repo / "moving hole.step"
    other = repo / "other.step"
    plate(-8).exportStep(str(part))
    git("add", part.name)
    git("commit", "-qm", "Before")
    old = git("rev-parse", "HEAD").decode().strip()
    plate(8).exportStep(str(other))
    result = compare(part, other)
    missing = math.pi * 2**2 * 6
    assert math.isclose(result["addedMm3"], missing)
    assert math.isclose(result["removedMm3"], missing)
    assert math.isclose(result["commonMm3"], 6000 - 2 * missing)
    assert abs(result["netMm3"]) < 1e-6 and result["occupiedVolumeChanged"]
    assert result["before"]["solidCount"] == 1
    assert result["before"]["minMm"] == [-25, -10, -3]
    assert result["after"]["maxMm"] == [25, 10, 3]
    assert not compare(part, part)["occupiedVolumeChanged"]
    part.write_bytes(other.read_bytes())
    git("add", part.name)
    git("commit", "-qm", "After")
    head = git("rev-parse", "HEAD").decode().strip()
    part.write_text("invalid working copy")
    index = (repo / ".git/index").read_bytes()
    diff = json.loads(
        command("--json", "--git", part.name, "--repo", repo, "HEAD~1", "HEAD")
    )
    assert diff.pop("commits") == [old, head]
    assert diff == result
    assert git("rev-parse", "HEAD").decode().strip() == head
    assert (repo / ".git/index").read_bytes() == index
    assert part.read_text() == "invalid working copy"
    assert not json.loads(command("--json", part, other, code=2))["ok"]
    assert not json.loads(
        command(
            "--json", "--git", "missing.stp", "--repo", repo, "HEAD", "HEAD", code=2
        )
    )["ok"]
    info = repo / ".git/info"
    info.mkdir(exist_ok=True)
    (info / "attributes").write_text("*.step diff=step\n")
    driver = shlex.join([sys.executable, str(script), "--textconv"])
    text = git(
        "-c",
        "diff.step.textconv=" + driver,
        "diff",
        "--textconv",
        old,
        head,
        "--",
        part.name,
    )
    assert b"-Centroid XYZ" in text and b"+Centroid XYZ" in text, text

    # Overlapping solids contribute only their union, even if a revision merges them.
    block = cq.Workplane("XY").box(10, 10, 10).val()
    cq.Compound.makeCompound([block, block.translate((5, 0, 0))]).exportStep(str(part))
    cq.Workplane("XY").box(15, 10, 10).translate((2.5, 0, 0)).val().exportStep(
        str(other)
    )
    changed = compare(part, other)
    assert math.isclose(changed["before"]["volumeMm3"], 1500)
    assert changed["solidCountChanged"] and not changed["occupiedVolumeChanged"]
    print(
        "STEP booleans, Git revisions, working copy preservation and error handling passed"
    )
