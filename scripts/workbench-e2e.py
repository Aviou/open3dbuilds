"""Start the production build on loopback and round-trip a design through the full editor."""

import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import expect, sync_playwright

url = "http://127.0.0.1:3191"
with (
    subprocess.Popen(
        ["node_modules/.bin/next", "start", "-H", "127.0.0.1", "-p", "3191"],
        env=dict(os.environ, ENGINEERING_PYTHON=sys.executable),
    ) as process,
    sync_playwright() as pw,
):
    try:
        for _ in range(60):
            if process.poll() is not None:
                raise RuntimeError("Server exited")
            try:
                with urllib.request.urlopen(url, timeout=10):
                    break
            except OSError:
                time.sleep(1)
        browser = pw.chromium.launch(
            executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
        )
        p = browser.new_page(viewport={"width": 1600, "height": 920})
        p.on("pageerror", lambda e: print("Browser error", str(e)[:200]))
        p.goto(url)
        p.get_by_test_id("home-import-btn").click()
        p.get_by_text("Optimize a cantilever").click()
        p.get_by_text("Optimize and verify").click()
        p.locator('dialog [role="status"], dialog [role="alert"]').wait_for(
            timeout=200000
        )
        assert "14 mm" in p.locator("dialog").inner_text(), p.locator(
            "dialog"
        ).inner_text()[:1000]
        p.get_by_text("Open as new parametric project").click()
        p.get_by_test_id("parts-btn").click(timeout=60000)
        drawer = p.get_by_test_id("parts-drawer")
        expect(drawer.get_by_text("Cantilever", exact=True).first).to_be_visible(
            timeout=60000
        )
        p.get_by_test_id("params-tab-btn").click()
        thickness = drawer.locator('input[type="range"]').nth(2)
        expect(thickness).to_have_value("14")
        thickness.press("ArrowRight")
        expect(thickness).to_have_value("15")
        p.get_by_test_id("workbench-import-btn").click()
        p.get_by_text("Optimize a cantilever").click()
        expect(
            p.get_by_text("Linked workbench dimensions", exact=False)
        ).to_be_visible()
        expect(p.locator("input[name=thickness]")).to_have_value("15")
        print("PRODUCTION HOME, OPTIMIZE, SLIDER AND RELINK PASS")
        p.close()
        p = browser.new_page(viewport={"width": 1600, "height": 920})
        p.goto(url)
        p.get_by_test_id("home-import-btn").click()
        p.get_by_text("Optimize parts and assemblies").click()
        p.get_by_text("Linear carriage example").click()
        p.get_by_text("Optimize designs", exact=False).click(timeout=90000)
        p.get_by_text("Open selected STEP", exact=True).click(timeout=370000)
        p.get_by_test_id("parts-btn").click(timeout=60000)
        expect(
            p.get_by_test_id("parts-drawer").get_by_text("Parts (6)", exact=True)
        ).to_be_visible(timeout=60000)
        print("PRODUCTION CARRIAGE, SELECTION AND SIX IMPORTED BODIES PASS")
    except Exception:
        if "p" in locals():
            print(p.locator("body").inner_text()[:1600])
        raise
    finally:
        process.terminate()
