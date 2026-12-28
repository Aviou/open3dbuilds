"""Exercise the pinned CadQuery server, agent notes, replay and workbench import."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

import cadquery as cq
from playwright.sync_api import sync_playwright
from browser_fixture import server
from import_fixture import fixture

cli = "vendor/cadquery/skills/open3dbuilds/scripts/cli.py"
os.environ["OPEN3DBUILDS_PYTHON"] = sys.executable
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    project = root / "session"
    os.environ["ENGINEERING_LIVE_PROJECT"] = str(project)
    step = root / "sample.step"
    cq.Workplane("XY").box(50, 20, 6).val().exportStep(str(step))

    def run(command, *args):
        return subprocess.check_output(
            [sys.executable, cli, command, str(project), *args]
        )

    run("init", "--from-file", str(step))
    try:
        run("open", "--no-browser", "--lang", "en")
        run("build")
        print("Published test assembly")
        with server(fixture), sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.getenv("CHROMIUM"),
                args=["--enable-unsafe-swiftshader"],
            )
            p = browser.new_page()
            p.goto("http://127.0.0.1:3190/test-local")
            p.get_by_text("Local agent canvas").click()
            refresh = p.get_by_text("Refresh session")
            refresh.click()
            with p.context.expect_page() as tab:
                p.get_by_text("Open live canvas").click()
            canvas = tab.value
            note = canvas.locator("#compose textarea")
            note.fill("Check flange thickness")
            note.press("Enter")
            canvas.get_by_text("Check flange thickness", exact=True).first.wait_for()
            refresh.click()
            p.get_by_text("new · Check flange thickness", exact=False).wait_for()
            inbox = json.loads(run("notes"))["notes"]
            assert inbox[0]["text"] == "Check flange thickness"
            run("reply", inbox[0]["id"], "Verified flange")
            refresh.click()
            p.get_by_text("Verified flange", exact=False).wait_for()
            with p.expect_download() as downloaded:
                p.get_by_text("Download replay").click()
            assert 'id="replay"' in downloaded.value.path().read_text()
            p.get_by_text("Import assembly v001").click()
            p.locator("output").filter(has_text="1").wait_for(timeout=60000)
            print("CANVAS NOTE, REPLY, REPLAY AND ASSEMBLY PASS")
    finally:
        run("close")
