"""Round-trip a real author download through a phone-sized touch viewer."""

import json
import os

from browser_fixture import server
from playwright.sync_api import sync_playwright

fixture = """
"use client";
import {useEffect} from "react";
import {BoxGeometry, Matrix4} from "three";
import {ProjectsDrawer} from "@/components/studio/ProjectsDrawer";
import {useWorkbenchStore} from "@/stores/useWorkbenchStore";
import type {PartInstance, PackedPartMesh} from "@/workers/protocol";
export default function Page() {
  const notes = useWorkbenchStore(s => s.pinNotes);
  useEffect(() => {
    const cube = new BoxGeometry(10,10,10);
    useWorkbenchStore.setState({
      activeView: "workbench", projectsDrawerOpen: true,
      activeProjectId: "proj-review-test", activeVersion: 4, isBuilding: false,
      parts: [{partId: "part", positions: cube.attributes.position.array,
        indices: cube.index!.array} as PackedPartMesh],
      instances: [{partId: "part", name: "Housing", colorHex: "#bee3de",
        matrix16: new Float32Array(new Matrix4().toArray())} as PartInstance],
      pinNotes: [{id:"local",index:1,partId:"part",partLabel:"Housing",
        text:"Private draft",point:[0,0,5],normal:[0,0,1],status:"open",createdAt:"now"}],
    });
  }, []);
  return <><ProjectsDrawer/><output>{JSON.stringify(notes)}</output></>;
}
"""


def downloaded(page, label):
    with page.expect_download() as downloaded_file:
        page.get_by_role("button", name=label).click()
    item = downloaded_file.value
    return {
        "name": item.suggested_filename,
        "mimeType": "application/json",
        "buffer": item.path().read_bytes(),
    }


with server(fixture), sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
    )
    owner = browser.new_page()
    owner.goto("http://127.0.0.1:3190/test-local")
    owner.get_by_text("Team review").click()
    snapshot = downloaded(owner, "Download snapshot")
    assert b"Private draft" not in snapshot["buffer"]

    phone = browser.new_page(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    phone.on("pageerror", lambda e: print(str(e)[:200]))
    phone.goto("http://127.0.0.1:3190/review", timeout=90000)
    phone.get_by_label("Review snapshot").set_input_files(snapshot)
    canvas = phone.locator("canvas")
    canvas.wait_for()
    assert phone.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    for _ in range(10):
        canvas.tap()
        if phone.get_by_role("status").filter(has_text="Housing").is_visible():
            break
        phone.wait_for_timeout(400)
    phone.get_by_role("status").filter(has_text="Housing").wait_for(timeout=3000)
    phone.get_by_label("Comment", exact=True).fill("Round this corner")
    phone.get_by_role("button", name="Add comment").tap()
    phone.get_by_label("Reviewer name").fill("Lee")
    feedback = downloaded(phone, "Download feedback")
    assert "bodies" not in json.loads(feedback["buffer"])
    owner.get_by_label("Open feedback").set_input_files(feedback)
    merge = owner.get_by_role("button", name="Merge as pins")
    merge.wait_for()
    assert len(json.loads(owner.locator("output").inner_text())) == 1
    merge.click()
    owner.get_by_text("Added 1 review pin.").wait_for()
    pins = json.loads(owner.locator("output").inner_text())
    assert len(pins) == 2 and pins[0]["text"] == "Private draft"
    assert pins[1]["text"] == "[Lee] Round this corner"
    assert abs(max(map(abs, pins[1]["point"])) - 5) < 1e-6
    owner.get_by_label("Open feedback").set_input_files(feedback)
    owner.get_by_text("Feedback already merged.").wait_for()
    print("MOBILE REVIEW PASS")
