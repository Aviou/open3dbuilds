"""KiCad file to STEP via the real import modal and local browser kernel."""

import json
import os
import zipfile

from browser_fixture import server
from import_fixture import fixture
from playwright.sync_api import sync_playwright

with server(fixture), sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
    )
    page = browser.new_page()
    page.on("pageerror", lambda e: print(str(e)[:200]))
    page.goto("http://127.0.0.1:3190/test-local")
    page.get_by_text("KiCad PCB → enclosure").click()
    page.get_by_label("KiCad board").set_input_files(
        "tests/fixtures/enclosure.kicad_pcb"
    )
    page.locator("input[name=head]").fill("6")
    page.locator("input[name=autoFit]").check()
    page.get_by_text("Generate enclosure").click()
    page.get_by_text("Adjusted headroom from 6 to 10 mm").wait_for(timeout=90000)
    page.get_by_text("Download enclosure ZIP").wait_for(timeout=90000)
    with page.expect_download() as downloaded:
        page.get_by_text("Download enclosure ZIP").click()
    with zipfile.ZipFile(downloaded.value.path()) as z:
        report = json.loads(z.read("enclosure.json"))
        assert report["outer"] == [66, 46, 19.6]
        assert report["board"]["holes"] == [[5, 35, 3.2], [55, 5, 3.2]]
        assert report["board"]["ports"][0]["center"] == 26
        assert {
            "enclosure.step",
            "tray.stl",
            "lid.stl",
            "lid.step",
            "tray.step",
        } <= set(z.namelist())
    page.get_by_text("Open STEP in workbench").click()
    page.locator("output").filter(has_text="2").or_(
        page.get_by_test_id("import-error")
    ).wait_for(timeout=60000)
    assert page.locator("output").inner_text() == "2", page.locator("body").inner_text()
    print("KICAD IMPORT PASS")

    if os.getenv("PCB_ENGINE_ZIP"):
        archive = os.environ["PCB_ENGINE_ZIP"]
        with (
            zipfile.ZipFile(archive) as z,
            z.open(
                next(n for n in z.namelist() if n.split("/")[-1] == "results.json")
            ) as f,
        ):
            cases = json.loads(f.read(1024**2))["cases"]
        page.reload()
        page.get_by_text("KiCad PCB → enclosure").click()
        page.get_by_label("KiCad board").set_input_files(archive)
        page.locator("input[name=autoFit]").check()
        for case, values in cases.items():
            page.get_by_label("PCB Engine case ID").fill(case)
            page.get_by_text("Generate enclosure").click()
            page.get_by_text("Routing totals match", exact=False).wait_for(
                timeout=90000
            )
            with page.expect_download() as downloaded:
                page.get_by_text("Download enclosure ZIP").click()
            with zipfile.ZipFile(downloaded.value.path()) as z:
                with z.open("enclosure.json") as f:
                    source = json.loads(f.read(1024**2))["board"]["pcbEngine"]
                assert (
                    source["caseId"] == case
                    and source["candidate"] == values["selected"]
                )
                assert source["sha256"] == next(
                    r["sha256"]
                    for r in values["results"]
                    if r["candidate"] == values["selected"]
                )
        print("PCB ENGINE IMPORT PASS")
