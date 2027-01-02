"""Real editor components with a gallery linkage and persistent hardware prices."""

import os

from browser_fixture import server
from playwright.sync_api import sync_playwright

fixture = """'use client';
import {useEffect} from 'react';
import {useWorkbenchStore} from '@/stores/useWorkbenchStore';
import {CostPlan} from '@/components/simulation/CostPlan';
import {JointControls} from '@/components/studio/JointControls';
import {JOINTED_DESK_LAMP_SPEC as lamp} from '@/lib/kernel/spec-examples/jointed-desk-lamp';
export default function Test(){
  const spec = useWorkbenchStore(s=>s.customSpec);
  useEffect(()=>useWorkbenchStore.getState().setCustomAssembly(lamp),[]);
  if(!spec?.joints) return null;
  return <main className="max-w-sm bg-white p-3 text-black">
    <JointControls joints={spec.joints} />
    <CostPlan parts={[]} instances={[]} projectId="demo" bom={[]} />
  </main>;
}"""
with server(fixture), sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
    )
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.goto("http://127.0.0.1:3190/test-local")
    page.get_by_text("Link joint travel").click()
    page.get_by_label("Driver").select_option("elbow")
    page.get_by_label("Follower").select_option("head")
    page.get_by_text("Link joints", exact=True).click()
    slider = page.get_by_role("slider", name="Elbow")
    assert slider.get_attribute("min") == "-55"
    slider.press("End")
    assert "-45" in page.locator("output").last.inner_text()
    page.get_by_text("Unlink", exact=True).click()
    assert slider.get_attribute("min") == "-60"
    plan = page.get_by_test_id("cost-plan")
    plan.locator("summary").click()
    page.get_by_label("Assembly copies").fill("3")
    page.get_by_text("Add hardware").click()
    page.get_by_label("Hardware name").fill("Bearing")
    page.get_by_label("Qty per assembly").fill("2")
    page.get_by_label("€/unit").fill("1.05")
    page.reload()
    plan.locator("summary").click()
    assert page.get_by_label("Hardware name").input_value() == "Bearing"
    with page.expect_download() as downloaded:
        page.get_by_text("Download cost CSV").click()
    text = downloaded.value.path().read_text()
    assert "Bearing" in text and "6.30" in text
    print("LINKAGE, PERSISTED HARDWARE AND COST CSV PASS")
