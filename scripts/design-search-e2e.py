"""Run native recipe, STEP upload, failed fit, moving assembly and bonded FEM in Chromium."""

import hashlib
import json
import os
import tempfile
import zipfile
from pathlib import Path

import cadquery as cq
from browser_fixture import server
from playwright.sync_api import expect, sync_playwright

fixture = """'use client';
import {useEffect} from 'react';
import {useWorkbenchStore as store} from '@/stores/useWorkbenchStore';
import ImportModal from '@/components/studio/ImportModal';
export default function Test(){
  const bore=store(s=>s.params.bore);
  const parts=store(s=>s.importedModel?.parts.length);
  const undo=store(s=>s.canUndo);
  useEffect(()=>{
    store.getState().setCustomAssembly({
      id:"plate-and-post",title:"Plate and post",description:"Two solids",
      params:[{key:"bore",label:"Bore",unit:"mm",min:2,max:12,value:4,step:0.5}],
      primitives:[
        {id:"plate",name:"Plate",kind:"box",position:[0,0,0],size:[40,30,3],colorHex:"#55aabb"},
        {id:"bore",name:"Hole",operation:"subtract",kind:"cylinder",position:[4,0,0],size:[4,4,20],
         sizeExpr:["bore","bore","20"],targetIds:["plate"],colorHex:"#000000"},
        {id:"post",name:"Post",kind:"box",position:[42,0,0],size:[10,10,8],colorHex:"#aabbcc"}
      ]
    });
    store.setState({activeView:"workbench",isBuilding:false,importModalOpen:true});
  },[]);
  return <><ImportModal/><output data-testid="updated">{bore}/{undo?"undo":"none"}/{parts}</output></>;
}"""


def result(p):
    p.get_by_text("Download results ZIP").or_(
        p.get_by_test_id("design-search").get_by_role("alert")
    ).first.wait_for(timeout=375000)
    if p.get_by_test_id("design-search").get_by_role("alert").count():
        raise AssertionError(
            p.get_by_test_id("design-search").get_by_role("alert").first.inner_text()
        )
    with p.expect_download() as downloaded:
        p.get_by_text("Download results ZIP").click()
    with zipfile.ZipFile(downloaded.value.path()) as z:
        files = {name: z.read(name) for name in z.namelist()}
    manifest = json.loads(files["manifest.json"])
    assert manifest["files"] == {
        name: hashlib.sha256(data).hexdigest()
        for name, data in files.items()
        if name != "manifest.json"
    }
    return files


def enter(p):
    p.goto("http://127.0.0.1:3190/test-local")
    p.get_by_text("Optimize parts and assemblies").click()


def ready(p):
    p.get_by_text("Design variables", exact=True).or_(
        p.get_by_test_id("design-search").get_by_role("alert")
    ).first.wait_for(timeout=90000)
    if p.get_by_test_id("design-search").get_by_role("alert").count():
        raise AssertionError(
            p.get_by_test_id("design-search").get_by_role("alert").first.inner_text()
        )


def solve(p):
    p.get_by_text("Optimize designs", exact=False).click()
    return result(p)


def native(p):
    enter(p)
    p.get_by_text("Use workbench parameters").click()
    ready(p)
    p.get_by_text("Add parameter", exact=True).click()
    p.get_by_label("Values (mm)", exact=False).fill("4, 6, 8")
    files = solve(p)
    row = json.loads(files["report.json"])["selected"]
    assert row["values"] == {"bore": 8}, row
    p.get_by_text("Apply parameters", exact=True).click()
    expect(p.get_by_test_id("updated")).to_contain_text("8/undo")
    print("NATIVE BORE AND APPLY PASS")


def slide(p):
    enter(p)
    p.get_by_text("Linear carriage example").click()
    ready(p)
    p.get_by_label("Motion sample").press("End")
    expect(p.get_by_label("Motion sample")).to_have_value("4")
    p.get_by_role("button", name="Solid 5", exact=True).click()
    files = solve(p)
    report = json.loads(files["report.json"])
    assert report["selected"]["values"] == {"v1": 1.5, "v2": 28}
    assert report["baseline"]["poses"][-1]["passed"] is False
    p.get_by_text("Open selected STEP", exact=True).click()
    expect(p.get_by_test_id("updated")).to_contain_text("/6", timeout=60000)
    print("SLIDE CLEARANCE AND STEP IMPORT PASS")
    return files["original.step"]


def upload(p, raw):
    enter(p)
    p.get_by_label("Study STEP").set_input_files(
        {"name": "model.step", "mimeType": "application/step", "buffer": raw}
    )
    ready(p)
    p.get_by_text("Limit the outer dimensions").click()
    p.get_by_label("Maximum X", exact=False).fill("10, 10, 10")
    p.get_by_text("Check current design", exact=False).click()
    files = result(p)
    assert json.loads(files["report.json"])["status"] == "infeasible"
    assert "selected.step" not in files
    print("INFEASIBLE USER STEP PASS")


def reference(p):
    enter(p)
    with tempfile.TemporaryDirectory() as work:
        model = Path(work) / "plate.step"
        gauge = Path(work) / "pin.step"
        cq.Workplane("XY").box(30, 30, 4).faces(">Z").workplane().hole(
            10
        ).val().exportStep(str(model))
        cq.Solid.makeCylinder(4, 6, (0, 0, -3)).exportStep(str(gauge))
        p.get_by_label("Study STEP").set_input_files(model)
        ready(p)
        p.get_by_label("Gauge STEP").set_input_files(gauge)
        p.get_by_label("Start offset X, Y, Z (mm)").fill("0,0,-12")
        p.get_by_label("Insertion travel X, Y, Z (mm)").fill("0,0,24")
        p.get_by_label("Gauge clearance (mm)").fill("0.5")
        p.get_by_label("Fit gauge preview").get_by_label("Motion sample").press("End")
        p.get_by_text("Check current design", exact=False).click()
        files = result(p)
        best = json.loads(files["report.json"])["selected"]
        assert abs(best["gauge"]["gap"] - 1) < 1e-5
        assert len(json.loads(files["selected.json"])["parts"]) == 1
        assert "gauge.step" not in files
        assert (
            json.loads(files["manifest.json"])["sources"]["gauge.step"]
            == hashlib.sha256(gauge.read_bytes()).hexdigest()
        )
        p.get_by_label("Gauge clearance (mm)").fill("1.1")
        expect(p.get_by_text("Download results ZIP")).to_have_count(0)
        p.get_by_text("Check current design", exact=False).click()
        files = result(p)
        assert json.loads(files["report.json"])["status"] == "infeasible"
        assert "selected.step" not in files
        print("REFERENCE STEP PATH, CLEARANCE AND STALE RESULT PASS")


def bonded(p):
    enter(p)
    p.get_by_text("Drilled joint example").click()
    ready(p)
    p.get_by_text("Check tipping at rest").click()
    p.get_by_label("Minimum tipping margin (mm)").fill("3")
    p.get_by_text("Add payload").click()
    p.get_by_label("Position X, Y, Z (mm)").fill("0, 3, 10")
    files = solve(p)
    best = json.loads(files["report.json"])["selected"]
    assert best["values"] == {"v1": 10} and len(best["fem"]["cases"]) == 2
    assert best["stability"]["passed"] and best["stability"]["margin"] > 3
    for i in [1, 2]:
        assert json.loads(files[f"field-{i}.json"])["elements"] > 0
        p.get_by_text(f"Stress {i}", exact=True).click()
        p.get_by_text("von Mises (MPa)", exact=True).wait_for()
        p.locator("dialog canvas").wait_for()
    print("BONDED TWO BODY TWO LOADS AND STRESS VIEW PASS")


with server(fixture), sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
    )
    page = browser.new_page(viewport={"width": 1440, "height": 920})
    page.on("pageerror", lambda e: print("Browser error", str(e)[:250]))
    modes = os.environ.get("DESIGN_CHECKS", "reference native slide bonded").split()
    try:
        if "reference" in modes:
            reference(page)
        if "native" in modes:
            native(page)
        if "slide" in modes:
            upload(page, slide(page))
        if "bonded" in modes:
            bonded(page)
    except Exception:
        print(page.locator("body").inner_text()[:1450])
        raise
