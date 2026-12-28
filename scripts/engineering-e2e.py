"""Run from the root of a clean checkout with CadQuery, Playwright and Chromium."""

import os
import subprocess
import tempfile
import time
import sys
import urllib.request
from pathlib import Path
from contextlib import contextmanager
import cadquery as cq
from playwright.sync_api import sync_playwright


@contextmanager
def server():
    route = Path("src/app/test-local")
    route.mkdir()
    page = route / "page.tsx"
    try:
        page.write_text(
            '"use client";\nimport {EngineeringDialog} from "@/components/studio/EngineeringDialog";\nimport {useState} from "react";\nexport default function Test(){\nconst [data,set]=useState<Uint8Array>();\nreturn data?<EngineeringDialog project="demo" onDraft={text=>document.title=text} step={data} close={()=>set(undefined)}/>:<input type="file" onChange={async e=>set(new Uint8Array(await e.target.files![0].arrayBuffer()))}/>;\n}\n'
        )
        env = dict(os.environ, ENGINEERING_PYTHON=sys.executable)
        with subprocess.Popen(
            ["node_modules/.bin/next", "dev", "-H", "127.0.0.1", "-p", "3190"], env=env
        ) as proc:
            try:
                for _ in range(60):
                    if proc.poll() is not None:
                        raise RuntimeError("Server exited")
                    try:
                        with urllib.request.urlopen(
                            "http://127.0.0.1:3190/test-local", timeout=60
                        ):
                            break
                    except OSError:
                        time.sleep(1)
                else:
                    raise RuntimeError("Server not ready")
                yield
            finally:
                proc.terminate()
    finally:
        page.unlink(missing_ok=True)
        route.rmdir()
        Path(".next/types/app/test-local/page.ts").unlink(missing_ok=True)


with tempfile.TemporaryDirectory() as folder, server(), sync_playwright() as pw:
    path = Path(folder) / "model.step"
    cq.Workplane("XY").box(80, 16, 6).val().exportStep(str(path))
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader"],
    )
    p = b.new_page(viewport={"width": 1500, "height": 1000})
    p.on("pageerror", lambda e: print("ERR", str(e)[:150]))
    p.goto("http://127.0.0.1:3190/test-local", timeout=90000)
    p.locator("input").set_input_files(str(path))
    p.locator("select[name=printer]").select_option("a1-mini")
    p.get_by_label("Linear static FEM").check()
    if os.getenv("FREECAD_PYTHON"):
        p.locator("input[name=freecad]").check()
    p.get_by_text("Build and verify").click()
    p.get_by_text("Download results").wait_for(timeout=90000)
    p.frame_locator('iframe[title="CadQuery Studio"]').get_by_text(
        "Imported design · STEP", exact=True
    ).first.wait_for()
    print(p.locator("body").inner_text()[:380])
    print(p.frames[-1].locator("body").inner_text()[:400])
    if os.getenv("FREECAD_PYTHON"):
        for button, magic in [("FreeCAD document", b"PK"), ("PDF views", b"%PDF-")]:
            with p.expect_download() as downloaded:
                p.get_by_text(button, exact=True).click()
            assert downloaded.value.path().read_bytes().startswith(magic)
    p.reload()
    p.locator("input").set_input_files(str(path))
    sel = p.get_by_label("Engineering history")
    sel.locator("option").nth(1).wait_for(state="attached")
    sel.select_option(index=1)
    p.get_by_text("Download results").wait_for()
    assert p.locator("select[name=printer]").input_value() == "a1-mini"
    assert p.get_by_label("X", exact=True).input_value() == "48"
    if os.getenv("TEST_MESH"):
        p.locator("input[name=autoMesh]").check()
        p.locator("input[name=Mesh]").fill("0.5")
    p.get_by_label("X", exact=True).fill("96")
    p.get_by_text("Build and verify").click()
    p.get_by_text("Download results").wait_for(timeout=90000)
    assert "1.0000 MPa" in p.locator("body").inner_text()
    if os.getenv("TEST_MESH"):
        assert "Mesh target 0.5 → 2.339214" in p.locator("body").inner_text()
        p.get_by_text("Review agent feedback").click()
        assert "FEM peak: 1 MPa" in p.locator("details pre").inner_text()
    sel.select_option(index=2)
    p.get_by_text("Peak 0.50000", exact=False).wait_for()
    print("RESTORE PASS")
    if os.getenv("TEST_THERMAL"):
        p.locator("input[name=coupled]").check()
        p.get_by_label("X", exact=True).fill("0")
        p.locator("input[name=pressure]").fill("0.5")
        p.get_by_text("Build and verify").click()
        p.get_by_text("Heat to sink", exact=False).wait_for(timeout=90000)
        assert "30.000" in p.locator("section").inner_text()
        p.get_by_label("Surface field").select_option("stress")
        p.locator("section canvas").wait_for()
        assert "0.50000" in p.locator("section").inner_text()
        print("THERMAL PASS")
    if os.getenv("TEST_MESH"):
        p.locator("details:not([open]) summary").first.click() if not p.locator(
            "details[open]"
        ).count() else None
        p.get_by_text("Append to chat draft").click()
        assert "FEM peak:" in p.title()
        print("FEEDBACK PASS")
