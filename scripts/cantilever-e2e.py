"""Regression with the real import modal, local FEM and optional llama.cpp."""

import json
import os
import zipfile

from browser_fixture import server
from playwright.sync_api import sync_playwright

fixture = """'use client';
import {useEffect} from 'react';
import {useWorkbenchStore} from '@/stores/useWorkbenchStore';
import {DEFAULT_BYOK,byokFingerprint} from '@/lib/ai/byok';
import ImportModal from '@/components/studio/ImportModal';
export default function Test(){
  const design=useWorkbenchStore(s=>s.customSpec?.cantilever);
  useEffect(()=>{
    useWorkbenchStore.getState().setImportModalOpen(true);
    const id=process.env.NEXT_PUBLIC_TEST_BEAM_MODEL;
    if(id){
      const config={...DEFAULT_BYOK,protocol:"openai" as const,providerName:"Fixture",baseUrl:"http://127.0.0.1:8893/v1",modelId:id,verified:true,requiresKey:false};
      useWorkbenchStore.setState({byok:{...config,verifiedFingerprint:byokFingerprint(config)}});
    }
  },[]);
  return <><ImportModal/><output>{design?.thickness}</output></>;
}"""

with server(fixture), sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
    )
    p = browser.new_page(viewport={"width": 1280, "height": 920})
    p.on("pageerror", lambda e: print("Browser error", str(e)[:120]))
    p.goto("http://127.0.0.1:3190/test-local")
    p.get_by_text("Optimize a cantilever").click()
    p.locator("input[name=maxDeflection]").fill("1.91")
    if os.getenv("FREECAD_PYTHON"):
        p.locator("input[name=freecad]").check()
    if os.getenv("NEXT_PUBLIC_TEST_BEAM_MODEL"):
        p.locator("input[name=model]").check()
    p.get_by_text("Optimize and verify").click()
    p.locator('dialog [role="status"], dialog [role="alert"]').wait_for(timeout=260000)
    assert "15 mm" in p.locator("dialog").inner_text(), p.locator(
        "dialog"
    ).inner_text()[:1000]
    p.locator("dialog canvas").wait_for()
    with p.expect_download() as downloaded:
        p.get_by_text("Download study ZIP").click()
    with zipfile.ZipFile(downloaded.value.path()) as z:
        report = json.loads(z.read("report.json"))
        assert report["selected"]["thickness"] == 15
        assert report["candidates"][10]["checks"][-1]["passed"] is False
        assert {"selected.step", "selected.stl", "design.json", "field.json"} <= set(
            z.namelist()
        )
        if os.getenv("FREECAD_PYTHON"):
            assert z.read("selected.FCStd").startswith(b"PK")
        if os.getenv("NEXT_PUBLIC_TEST_BEAM_MODEL"):
            advice = json.loads(z.read("advice.json"))
            print("Advisory response", advice.get("proposal"), advice.get("warnings"))
            assert advice.get("review"), advice.get("warnings")
    p.get_by_text("Open as new parametric project").click()
    p.locator("output").filter(has_text="15").wait_for()
    print("CANTILEVER CORRECTION, EXPORT AND WORKBENCH PASS")
