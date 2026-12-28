"use client";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { unzipSync, strFromU8 } from "fflate";
import { downloadBinaryFile } from "@/lib/kernel/exporters/export-step";

type Result = { html: string; zip: Uint8Array; peak?: number; displacement?: number; count: number };
const faces = ["-x","+x","-y","+y","-z","+z"];
export function EngineeringDialog({step,close}:{step:Uint8Array;close:()=>void}) {
  const [result,setResult] = useState<Result>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [fem,setFem] = useState(false);
  const abort = useRef<AbortController|null>(null);
  useEffect(()=>()=>abort.current?.abort(),[]);
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const n = (k:string)=>Number(data.get(k));
    const headers: Record<string,string> = {"Content-Type":"application/step"};
    if(fem) headers["X-Study"] = JSON.stringify({
      key:"part"+String(n("Part")).padStart(3,"0"),fixed:data.get("Fixed"),loaded:data.get("Loaded"),
      force:["X","Y","Z"].map(n),young:n("E"),poisson:n("ν"),size:n("Mesh")
    });
    setBusy(true);setError("");setResult(undefined);
    abort.current = new AbortController();
    try {
      const res = await fetch("/api/engineering",{method:"POST",headers,body:new Uint8Array(step),signal:abort.current.signal});
      if(!res.ok) throw new Error((await res.json()).message);
      const zip = new Uint8Array(await res.arrayBuffer());
      const files = unzipSync(zip);
      const report = JSON.parse(strFromU8(files["report.json"]));
      const study = report.studies?.[0];
      if(fem && !study) throw new Error("Missing FEM results");
      setResult({zip,html:strFromU8(files["index.html"]),count:report.parts.length,peak:study?.peak,displacement:study?.displacement});
    } catch(e) {setError(e instanceof Error?e.message:"Build failed");}
    finally {setBusy(false);}
  }
  return createPortal(<dialog ref={el=>{if(el && !el.open)el.showModal()}} onCancel={close}
    className="m-auto w-[94vw] max-w-5xl rounded-2xl bg-white p-5 text-sm text-black backdrop:bg-black/40">
    <div className="mb-3 flex justify-between"><strong>Engineering · Local CadQuery</strong>
      <button onClick={close}>{busy?"Cancel":"Close"} ×</button></div>
    <p>STEP snapshot · Only run trusted models on your local Linux server.</p>
    <form onSubmit={e=>{e.preventDefault();void submit(e.currentTarget)}} onChange={()=>{setResult(undefined);setError("")}}>
      <fieldset disabled={busy} className="my-3 space-y-3">
        <label><input type="checkbox" checked={fem} onChange={e=>setFem(e.target.checked)}/> Linear static FEM</label>
        {fem && <><p>Choose opposite planar faces and check the imported part number. Force in N, E in MPa, mesh in mm. Example values only.</p>
        <div className="flex flex-wrap gap-2">
        {["Fixed","Loaded"].map((k,i)=><label key={k}>{k}<select className="block rounded border p-2" name={k} defaultValue={faces[i]}>{faces.map(v=><option key={v}>{v}</option>)}</select></label>)}
        {Object.entries({Part:1,X:48,Y:0,Z:0,E:2400,"ν":0,Mesh:5}).map(([k,v])=><label key={k}>{k}
          <input required className="block w-20 rounded border p-2" type="number" step={k==="Part"?1:"any"} min={k==="Part"?1:undefined} name={k} defaultValue={v}/></label>)}
        </div></>}
        <button className="rounded-lg bg-black px-4 py-2 text-white">{busy?"Running local checks…":"Build and verify"}</button>
      </fieldset>
    </form>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {result && <><div className="my-2 flex flex-wrap justify-between">
      <strong>Verified · {result.count} part(s) {result.peak!=null && <> · Peak {result.peak.toPrecision(5)} MPa · Max displacement {result.displacement?.toPrecision(5)} mm</>}</strong>
      <button className="underline" onClick={()=>downloadBinaryFile(result.zip,"engineering-results.zip","application/zip")}>Download results</button></div>
      <iframe title="CadQuery Studio" sandbox="allow-scripts allow-downloads" className="h-[55vh] w-full rounded-lg border" srcDoc={result.html}/></>}
  </dialog>,document.body);
}
