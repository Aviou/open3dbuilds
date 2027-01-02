"""Exercise the local image adapter, contour plan and STEP workbench import."""

import io
import json
import os
import zipfile

from browser_fixture import server
from import_fixture import fixture
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

image = Image.new("L", (440, 240), 255)
pen = ImageDraw.Draw(image)
pen.rectangle((20, 20, 419, 219), 0)
pen.rectangle((60, 60, 99, 99), 255)
png = io.BytesIO()
image.save(png, "PNG")
with server(fixture), sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
    )
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.on("pageerror", lambda e: print(str(e)[:150]))
    page.goto("http://127.0.0.1:3190/test-local")
    page.get_by_text("Photo → flat part").click()
    source = page.get_by_label("Silhouette or profile")
    source.set_input_files(
        {"name": "test.png", "mimeType": "image/png", "buffer": png.getvalue()}
    )
    method = page.get_by_label("Manufacturing plan")
    method.select_option("cnc")
    page.locator("input[name=diameter]").fill("9")
    build = page.get_by_text("Build flat part")
    build.click()
    page.get_by_text("Check sheet size", exact=False).wait_for(timeout=90000)
    page.locator("input[name=diameter]").fill("2")
    build.click()
    page.get_by_text("80 × 40 × 4 mm", exact=False).wait_for(timeout=90000)
    page.get_by_text("CNC ·", exact=False).wait_for()
    with page.expect_download() as downloaded:
        page.get_by_text("Download profile ZIP").click()
    with zipfile.ZipFile(downloaded.value.path()) as z:
        plan = json.loads(z.read("plan.json"))
        assert plan["passCount"] == 4 and plan["contours"][0]["kind"] == "opening"
        assert set(z.namelist()) == {
            "plan.json",
            "profile.step",
            "profile.stl",
            "profile.svg",
            "profile.json",
        }
        doc = json.loads(z.read("profile.json"))
    doc["thickness"] = 6
    source.set_input_files(
        {
            "name": "test.json",
            "mimeType": "application/json",
            "buffer": json.dumps(doc).encode(),
        }
    )
    method.select_option("laser")
    build.click()
    page.get_by_text("80 × 40 × 6 mm", exact=False).wait_for(timeout=90000)
    page.get_by_text("LASER ·", exact=False).wait_for()
    assert page.get_by_role("img", name="Traced profile").is_visible()
    page.get_by_text("Open profile STEP").click()
    page.locator("output").filter(has_text="1").wait_for(timeout=60000)
    print("PHOTO, CNC, LASER, EDIT AND WORKBENCH PASS")
