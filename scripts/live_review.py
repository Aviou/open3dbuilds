"""Read one operator-configured CadQuery session without consuming agent notes."""

import json
from pathlib import Path
import re
import sys
import tempfile

sys.path.insert(
    0,
    str(
        Path(__file__).resolve().parents[1]
        / "vendor/cadquery/skills/open3dbuilds/scripts"
    ),
)
from cli import replay
from open3dbuilds.live import Live, read_json, releases, running, present

project = Path(sys.argv[1]).resolve(strict=True)
action = sys.argv[2]
live = Live(project)
if live.root.is_symlink() or live.log.is_symlink() or not live.active:
    sys.exit("Open a trusted local project first")
if live.log.stat().st_size > 64 * 1024**2:
    sys.exit("Session too large")
versions = releases(project)
latest = versions[-1] if versions else None

if action == "status":
    info = read_json(live.root / "server.json") or {}
    url = None
    if (
        info.get("pid")
        and running(info["pid"])
        and re.fullmatch(r"[a-zA-Z0-9_-]{24}", info.get("token", ""))
        and 0 < info["port"] <= 65535
    ):
        url = f"http://127.0.0.1:{int(info['port'])}/{info['token']}/"
    notes = [present(n) for n in live.inbox(everything=True)[-20:]]
    print(
        json.dumps(dict(url=url, notes=notes, version=latest.name if latest else None))
    )
elif action == "replay":
    with tempfile.TemporaryDirectory() as folder:
        page = Path(folder) / "replay.html"
        replay(live, page)
        sys.stdout.buffer.write(page.read_bytes())
elif action == "step" and latest and latest.name == sys.argv[3]:
    assembly = latest / "files/assembly.step"
    if (
        not assembly.resolve(strict=True).is_relative_to(project)
        or assembly.stat().st_size > 16 * 1024**2
    ):
        sys.exit("Unavailable assembly")
    sys.stdout.buffer.write(assembly.read_bytes())
else:
    sys.exit("Refresh the session")
