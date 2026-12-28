"""Run from the root of a clean checkout with CadQuery, Playwright and Chromium."""

import os
import json
import math
import zipfile
import tempfile
from pathlib import Path
import subprocess
import sys
from contextlib import contextmanager
from playwright.sync_api import sync_playwright


from browser_fixture import server

COMPONENT = '"use client";\nimport {EngineeringDialog} from "@/components/studio/EngineeringDialog";\nimport {useState} from "react";\nexport default function Test(){\nconst [data,set]=useState<Uint8Array>();\nreturn data?<EngineeringDialog project="demo" onDraft={text=>document.title=text} step={data} close={()=>set(undefined)}/>:<input type="file" onChange={async e=>set(new Uint8Array(await e.target.files![0].arrayBuffer()))}/>;\n}\n'


@contextmanager
def beam():
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "model.step"
        subprocess.run(
            [
                sys.executable,
                "-c",
                'import sys,cadquery as cq; cq.Workplane("XY").box(80,16,6).val().exportStep(sys.argv[1])',
                str(path),
            ],
            check=True,
        )
        if os.getenv("TEST_CATALOG"):
            os.environ["OPEN3DBUILDS_HOME"] = folder
            machine = dict(
                name="Lab 220", brand="Fixture", bed=[220, 220, 220], nozzles=[0.6]
            )
            (Path(folder) / "printers.json").write_text(
                json.dumps({"machines": {"lab-220": machine}})
            )
        yield path


with (
    beam() as path,
    server(COMPONENT),
    sync_playwright() as pw,
):
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader"],
    )
    p = b.new_page(viewport={"width": 1500, "height": 1000})
    p.on("pageerror", lambda e: print("ERR", str(e)[:150]))
    p.goto("http://127.0.0.1:3190/test-local", timeout=180000)
    p.locator("input").set_input_files(str(path))
    p.locator("select[name=printer]").select_option("a1-mini")
    if os.getenv("TEST_CATALOG"):
        assert "Ø 0.6 mm" in p.locator("option[value=lab-220]").inner_text()
        assert p.locator("option[value=bambu-256]").count() == 1
    p.locator("select[name=material]").select_option("PLA")
    if os.getenv("TEST_PRINT"):
        p.get_by_text("Print settings and bed comparison").click()
        p.locator("input[name=walls]").fill("4")
        p.locator("input[name=infill]").fill("32")
        p.locator("input[name=compare]").check()
        p.locator("input[name=exclude]").fill("0 0 10 10")
        p.locator("input[name=only]").fill("part001")
        p.locator("input[name=partColors]").fill("part001=#336699")
    if os.getenv("TEST_SLICE"):
        p.locator("input[name=slice]").check()
    p.get_by_label("Linear static FEM").check()
    if os.getenv("FREECAD_PYTHON"):
        p.locator("input[name=freecad]").check()
    p.get_by_text("Build and verify").click()
    p.get_by_text("Download results").wait_for(timeout=180000)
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
    if os.getenv("TEST_SLICE"):
        assert "Slicer check passed" in p.locator("body").inner_text()
        print("SLICE PASS")
    p.reload()
    p.locator("input").set_input_files(str(path))
    sel = p.get_by_label("Engineering history")
    sel.locator("option").nth(1).wait_for(state="attached")
    sel.select_option(index=1)
    p.get_by_text("Download results").wait_for()
    assert p.locator("select[name=material]").input_value() == "PLA"
    assert p.locator("select[name=printer]").input_value() == "a1-mini"
    if os.getenv("TEST_PRINT"):
        assert p.locator("input[name=walls]").input_value() == "4"
        assert p.locator("input[name=infill]").input_value() == "32"
        p.get_by_text("Bed fit ·", exact=False).wait_for()
        assert p.locator("input[name=exclude]").input_value() == "0 0 10 10"
        assert p.locator("input[name=only]").input_value() == "part001"
        assert p.locator("input[name=partColors]").input_value() == "part001=#336699"
        print("PRINT OPTIONS PASS")
    assert p.get_by_label("X", exact=True).input_value() == "48"
    if os.getenv("TEST_MESH"):
        p.locator("input[name=autoMesh]").check()
        p.locator("input[name=Mesh]").fill("0.5")
    p.get_by_label("X", exact=True).fill("96")
    p.get_by_text("Build and verify").click()
    p.get_by_text("Download results").wait_for(timeout=180000)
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
        p.get_by_text("Heat to sink", exact=False).wait_for(timeout=180000)
        assert "30.000" in p.locator("section").inner_text()
        p.get_by_label("Surface field").select_option("stress")
        p.locator("section canvas").wait_for()
        assert "0.50000" in p.locator("section").inner_text()
        print("THERMAL PASS")
    if os.getenv("TEST_MESH"):
        if not p.get_by_text("Append to chat draft").is_visible():
            p.get_by_text("Review agent feedback").click()
        p.get_by_text("Append to chat draft").click()
        assert "FEM peak:" in p.title()
        print("FEEDBACK PASS")

    if os.getenv("TEST_EDITS"):
        if os.getenv("TEST_MESH"):
            p.locator("input").set_input_files(str(path))
            sel.locator("option").nth(1).wait_for(state="attached")
        sel.select_option(index=1)
        studio = p.frame_locator('iframe[title="CadQuery Studio"]')
        with p.expect_download() as downloaded:
            studio.get_by_text("Export change request", exact=True).first.click()
        edits = json.loads(downloaded.value.path().read_bytes())
        edits["changes"]["params"]["scale"] = 1.1
        edits["changes"]["sketches"] = [
            dict(
                part="part001",
                plane="XY",
                op="cut",
                kind="circle",
                offset=-5,
                depth=10,
                points=[[0, 0], [2, 0]],
            )
        ]
        edits["comments"] = [dict(part="part001", point=[0, 0, 0], text="Check bore")]

        def load_edit(data):
            p.get_by_label("Import Studio changes").set_input_files(
                dict(
                    name="changes.json",
                    mimeType="application/json",
                    buffer=json.dumps(data).encode(),
                )
            )

        load_edit(dict(edits, base="stale"))
        p.get_by_text("Open the matching", exact=False).wait_for()
        load_edit(edits)
        p.get_by_text("Check bore", exact=False).wait_for(timeout=5000)
        assert p.locator("input[name=scale]").input_value() == "1.1"
        p.locator("input[name=autoMesh]").check()
        p.get_by_text("Build and verify").click()
        p.get_by_text("Download results").wait_for(timeout=180000)
        with p.expect_download() as downloaded:
            p.get_by_text("Download results").click()
        with zipfile.ZipFile(downloaded.value.path()) as archive:
            part = json.loads(archive.read("report.json"))["parts"][0]
            assert math.isclose(
                part["volume"], (88 * 17.6 - 4 * math.pi) * 6.6, rel_tol=1e-5
            ), part["volume"]
        print("VIEWER EDIT PASS")
