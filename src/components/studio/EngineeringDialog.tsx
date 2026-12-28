"use client";
import { viewerEdits, type ViewerBase } from "@/lib/viewer-edits";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { unzipSync, strFromU8 } from "fflate";
import { downloadBinaryFile } from "@/lib/kernel/exporters/export-step";

import { appendRevision, listRevisions, readRevision, type Revision } from "./engineeringHistory";

import { layoutFields, materials, printFields } from "@/lib/print-options";
import { feedback, type MeshPlan } from "@/lib/ai/engineering-feedback";
import { ThermalView, type Field } from "./ThermalView";

type SliceReport = {ok:boolean;error?:string;plates:{file:string;ok:boolean;error?:string}[]};
type Result = { base:ViewerBase; fit?:{fit:number;checked:number;results:{id:string;name:string;plates?:number;error?:string}[]}; draft:string;warnings:string[];mesh?:MeshPlan; thermal?:Field; cad?:Uint8Array;pdf?:Uint8Array;slice?:SliceReport;kit:Uint8Array; html: string; zip: Uint8Array; peak?: number; displacement?: number; count: number };
const faces = ["-x","+x","-y","+y","-z","+z"];
function unpack(zip:Uint8Array, fem:boolean):Result {
  const files = unzipSync(zip);
  const report = JSON.parse(strFromU8(files["report.json"]));
  const thermal:Field|undefined=files["thermal.json"]?JSON.parse(strFromU8(files["thermal.json"])):undefined;
  const study = thermal ?? report.studies?.[0];
  if(fem && !study) throw new Error("Missing FEM results");
  const mesh=files["mesh.json"]?JSON.parse(strFromU8(files["mesh.json"])):undefined;
  const slice=files["slice-check.json"]?JSON.parse(strFromU8(files["slice-check.json"])):undefined;
  const fit=files["printer-fit.json"]?JSON.parse(strFromU8(files["printer-fit.json"])):undefined;
  return {base:report,zip,fit,thermal,mesh,draft:feedback(report,study,slice,mesh),warnings:report.printWarnings??[],cad:files["assembly.FCStd"],pdf:files["views.pdf"],
    slice,kit:files["kit.zip"],html:strFromU8(files["index.html"]),count:report.parts.length,peak:study?.peak,displacement:study?.displacement};
}

export function EngineeringDialog({step,close,project,onDraft}:{onDraft?:(text:string)=>void;step:Uint8Array;close:()=>void;project?:string}) {
  const [options,setOptions]=useState({freecad:false,slicer:false});
  const [printers,setPrinters]=useState<{id:string;name:string;bed:number[];nozzles:number[]}[]>([]);
  useEffect(()=>{
    fetch("/api/engineering").then(r=>{
      if(!r.ok) throw Error("Catalog unavailable");
      setOptions(JSON.parse(r.headers.get("X-Engineering-Options") || "{}"));
      return r.json();
    }).then(setPrinters).catch(()=>setPrinters([]));
  },[]);
  const [history,setHistory] = useState<Revision[]>([]);
  const [source,setSource] = useState<{row:Revision;step:Uint8Array}>();
  const [notice,setNotice] = useState("");
  useEffect(()=>{
    let current=true;
    if(project) listRevisions(project).then(rows=>{if(current)setHistory(rows)}).catch(()=>setNotice("Browser storage unavailable. Download your results."));
    return ()=>{current=false};
  },[project]);
  async function restore(row?:Revision){
    setError("");setNotice("");setBusy(true);
    try {
      if(!row){setSketches("[]");setNotes("");setSource(undefined);setFem(false);setCoupled(false);setResult(undefined);return}
      const saved=await readRevision(row.id);
      const hasStudy=!!row.inputs.Part;
      const decoded=unpack(saved.zip,hasStudy);
      setSketches(row.inputs.sketches??"[]");setNotes(row.inputs.viewerNotes??"");setSource({row,step:saved.step});setFem(hasStudy);setCoupled(!!decoded.thermal);setResult(decoded);
    }catch{setError("Could not read this local revision.")}
    finally{setBusy(false)}
  }
  const [result,setResult] = useState<Result>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [coupled,setCoupled]=useState(false);
  const [fem,setFem] = useState(false);
  const abort = useRef<AbortController|null>(null);
  useEffect(()=>()=>abort.current?.abort(),[]);
  const formRef=useRef<HTMLFormElement>(null);
  const [sketches,setSketches]=useState("[]");
  const [notes,setNotes]=useState("");
  async function importEdits(file:File){
    const form=formRef.current;
    if(!result || !form) return;
    try {
      if(file.size>128*1024) throw Error("Change file exceeds 128 KiB.");
      const edits=viewerEdits(await file.text(),result.base);
      if(form!==formRef.current) return;
      const printer=form.elements.namedItem("printer") as HTMLSelectElement;
      if(!Array.from(printer.options).some(o=>o.value===edits.fields.printer))
        throw Error("Printer unavailable. Choose a listed printer in Studio.");
      for(const [name,value] of Object.entries(edits.fields))
        (form.elements.namedItem(name) as HTMLInputElement).value=value;
      for(const name of ["assembled","noEmbed"] as const)
        (form.elements.namedItem(name) as HTMLInputElement).checked=edits[name];
      setSketches(edits.fields.sketches);setNotes(edits.notes);
      setError("");setResult(undefined);
      setNotice("Viewer edits loaded. Review settings and rebuild to verify.");
    } catch(e){setError(e instanceof Error?e.message:"Invalid change file")}
  }
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const n = (k:string)=>Number(data.get(k));
    const headers: Record<string,string> = {"Content-Type":"application/step"};
    const settings:Record<string,number|boolean|string>={};
    for(const [key] of printFields) if(data.get(key)) settings[key]=n(key);
    if(data.get("material")) settings.material=String(data.get("material"));
    for(const [key] of layoutFields) if(data.get(key)) settings[key]=String(data.get(key)).trim();
    for(const key of ["compare","assembled","noEmbed"]) if(data.has(key)) settings[key]=true;
    headers["X-Print-Options"]=JSON.stringify(settings);
    if(n("scale")!==1 || data.get("sketches")!=="[]")
      headers["X-Geometry"]=JSON.stringify({scale:n("scale"),sketches:JSON.parse(String(data.get("sketches")))});
    if(data.has("freecad")) headers["X-FreeCAD"]="1";
    if(data.has("slice")) headers["X-Slice"]="1";
    if(data.get("printer")) headers["X-Printer"]=String(data.get("printer"));
    if(fem && data.has("autoMesh")) headers["X-Auto-Mesh"]="1";
    if(fem && coupled) headers["X-Thermal"]="1";
    if(fem) headers["X-Study"] = JSON.stringify({
      key:"part"+String(n("Part")).padStart(3,"0"),fixed:data.get("Fixed"),loaded:data.get("Loaded"),
      force:["X","Y","Z"].map(n),young:n("E"),poisson:n("ν"),size:n("Mesh"),
      ...(coupled?{k:n("k"),power:n("power"),sink:n("sink"),ambient:n("ambient"),film:n("film"),
        reference:n("reference"),alpha:n("alpha"),pressure:n("pressure")}:{})
    });
    setBusy(true);setError("");setResult(undefined);
    abort.current = new AbortController();
    try {
      const res = await fetch("/api/engineering",{method:"POST",headers,body:new Uint8Array(source?.step ?? step),signal:abort.current.signal});
      if(!res.ok) throw new Error((await res.json()).message);
      const zip = new Uint8Array(await res.arrayBuffer());
      setResult(unpack(zip,fem));
      if(project){
        try {
          const inputs=Object.fromEntries(Array.from(data,([k,v])=>[k,String(v)]));
          const snapshot={zip,step:source?.step ?? step};
          const row=await appendRevision(project,inputs,snapshot,source?.row.id);
          setSource({row,step:snapshot.step});
          setHistory(rows=>[row,...rows]);
          setNotice("Saved in this browser.");
        } catch {setNotice("Could not save locally. Download the results before closing.")}
      }else setNotice("No saved project. Download results before closing.");
    } catch(e) {setError(e instanceof Error?e.message:"Build failed");}
    finally {setBusy(false);}
  }
  return createPortal(<dialog ref={el=>{if(el && !el.open)el.showModal()}} onCancel={close}
    className="m-auto w-[94vw] max-w-5xl rounded-2xl bg-white p-5 text-sm text-black backdrop:bg-black/40">
    <div className="mb-3 flex justify-between"><strong>Engineering · Local CadQuery</strong>
      <button onClick={close}>{busy?"Cancel":"Close"} ×</button></div>
    <p>STEP snapshot · Only run trusted models on your local Linux server.</p>
    <label className="my-2 block">Engineering history
      <select disabled={busy} className="ml-2 rounded border p-2" value={source?.row.id ?? ""}
        onChange={e=>void restore(history.find(row=>row.id===e.target.value))}>
        <option value="">Current workbench STEP</option>
        {history.map((row,i)=><option key={row.id} value={row.id}>#{history.length-i} · {new Date(row.created).toLocaleString()} {row.inputs.Part?"· FEM":""} {row.parent?"· from "+row.parent.slice(0,6):""} · {row.id.slice(0,6)}</option>)}
      </select>
    </label>
    {source && <p>Restored engineering snapshot only. Rebuilding saves a new revision and leaves the workbench unchanged.</p>}
    {notice && <p role="status">{notice}</p>}
    {result && <label className="block">Import Studio changes
      <input type="file" accept=".json" disabled={busy} onChange={e=>{
        const file=e.target.files?.[0];e.target.value="";if(file) void importEdits(file);
      }}/>
    </label>}
    {notes && <pre className="whitespace-pre-wrap">Local viewer notes{"\n"}{notes}</pre>}
    <form ref={formRef} key={source?.row.id ?? "live"} onSubmit={e=>{e.preventDefault();void submit(e.currentTarget)}} onChange={()=>{setResult(undefined);setError("")}}>
      <fieldset disabled={busy} className="my-3 space-y-3">
        <label className="block">Uniform scale
          <input className="ml-2 rounded border p-2" name="scale" type="number" step="any" min=".01" max="100" required defaultValue={source?.row.inputs.scale??1}/>
        </label>
        <input type="hidden" name="sketches" value={sketches}/>
        {sketches!=="[]" && <details>
          <summary>{JSON.parse(sketches).length} sketch edits in model coordinates (mm)</summary>
          <pre className="whitespace-pre-wrap">{sketches}</pre>
          <button type="button" className="underline" onClick={()=>{setSketches("[]");setResult(undefined)}}>Clear sketches</button>
        </details>}
        <input type="hidden" name="viewerNotes" value={notes}/>
        <label className="block">Printer
          <select key={printers.length} className="ml-2 rounded border p-2" name="printer" defaultValue={source?.row.inputs.printer ?? ""}>
            <option value="">Engine default</option>
            {source?.row.inputs.printer && !printers.some(p=>p.id===source.row.inputs.printer) && <option value={source.row.inputs.printer}>{source.row.inputs.printer} · unavailable, choose another printer</option>}
            {printers.map(p=><option key={p.id} value={p.id}>{p.name} · {p.bed.join(" × ")} mm{p.nozzles.length?" · Ø "+p.nozzles.join("/")+" mm":""}</option>)}
          </select>
        </label>
        <label className="block">Print material (all parts, independent of FEM)
          <select className="ml-2 rounded border p-2" name="material" defaultValue={source?.row.inputs.material??""}>
            <option value="">Assumed PLA · select for slicing</option>
            {materials.map(m=><option key={m}>{m}</option>)}
          </select>
        </label>
        <details className="rounded border p-2">
          <summary className="cursor-pointer">Print settings and bed comparison</summary>
          <div className="my-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {printFields.map(([key,label,min,max])=><label key={key}>{label}
              <input className="block w-full rounded border p-2" placeholder="Default" name={key}
                type="number" step={key==="walls"||key==="colors"?1:"any"} min={min} max={max}
                defaultValue={source?.row.inputs[key]??""}/>
            </label>)}
          </div>
          <div className="my-2 grid gap-2 sm:grid-cols-2">
            {layoutFields.map(([key,label,example])=><label key={key}>{label}
              <input className="block w-full rounded border p-2" placeholder={example} name={key}
                maxLength={1024} defaultValue={source?.row.inputs[key]??""}/>
            </label>)}
          </div>
          <label className="block"><input type="checkbox" name="assembled" defaultChecked={!!source?.row.inputs.assembled}/> Keep flat parts in assembled positions</label>
          <label className="block"><input type="checkbox" name="noEmbed" defaultChecked={!!source?.row.inputs.noEmbed}/> Omit print hints in 3MF</label>
          <label><input type="checkbox" name="compare" defaultChecked={!!source?.row.inputs.compare}/> Compare printer beds after verification</label>
        </details>
        <div className="flex flex-wrap gap-4">
          <label><input type="checkbox" name="freecad" disabled={!options.freecad} defaultChecked={!!source?.row.inputs.freecad}/> FreeCAD + PDF {options.freecad?"":"(not configured)"}</label>
          <label><input type="checkbox" name="slice" disabled={!options.slicer} defaultChecked={!!source?.row.inputs.slice}/> Slicer check {options.slicer?"(select a printer)":"(not configured)"}</label>
        </div>
        <label><input type="checkbox" checked={fem} onChange={e=>setFem(e.target.checked)}/> Linear static FEM</label>
        {fem && <><p>Choose opposite planar faces and check the imported part number. Force in N, E in MPa, mesh in mm. Example values only.</p>
        <div className="flex flex-wrap gap-2">
        {["Fixed","Loaded"].map((k,i)=><label key={k}>{k}<select className="block rounded border p-2" name={k} defaultValue={source?.row.inputs[k] ?? faces[i]}>{faces.map(v=><option key={v}>{v}</option>)}</select></label>)}
        {Object.entries({Part:1,X:48,Y:0,Z:0,E:2400,"ν":0,Mesh:5}).map(([k,v])=><label key={k}>{k}
          <input required className="block w-20 rounded border p-2" type="number" step={k==="Part"?1:"any"} min={k==="Part"?1:undefined} name={k} defaultValue={source?.row.inputs[k] ?? v}/></label>)}
        </div>
        <label className="block"><input type="checkbox" name="autoMesh" defaultChecked={!!source?.row.inputs.autoMesh}/> Automatically adjust mesh size if the mesh fails preflight</label>
        <label className="block"><input type="checkbox" name="coupled" checked={coupled} onChange={e=>setCoupled(e.target.checked)}/> Steady heat + thermal expansion + pressure</label>
        {coupled && <div className="rounded-lg border p-3">
          <p>Fixed face is the heat sink. The loaded face receives heat, inward pressure and XYZ force together. Set unwanted forces to zero. Other faces exchange heat with ambient air.</p>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Object.entries({power:["Heat (W)",1.2],k:["Conductivity (W/m·K)",100],sink:["Sink (°C)",20],
            ambient:["Air (°C)",20],film:["Convection (W/m²·K)",0],reference:["Stress-free (°C)",20],
            alpha:["Expansion (µm/m·K)",0],pressure:["Pressure (MPa)",0]}).map(([name,[label,v]])=>
              <label key={name}>{label}<input required type="number" step="any" name={name} defaultValue={source?.row.inputs[name]??v} className="block w-full rounded border p-2"/></label>)}
          </div>
        </div>}</>}
        <button className="rounded-lg bg-black px-4 py-2 text-white">{busy?"Running local checks…":"Build and verify"}</button>
      </fieldset>
    </form>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {(result || error) && <details className="my-3 rounded border p-3">
      <summary className="cursor-pointer">Review agent feedback</summary>
      <pre className="my-2 whitespace-pre-wrap text-xs">{result?.draft ?? error}</pre>
      {onDraft && <button className="underline" onClick={()=>{onDraft(result?.draft ?? ("Diagnose the last local build failure. Keep design dimensions unchanged. "+error));close()}}>Append to chat draft</button>}
    </details>}
    {result?.mesh && <p role="status">Mesh target {result.mesh.requested} → {result.mesh.effective} mm · {result.mesh.attempts.length} preflight step(s). Check convergence before relying on peaks.</p>}
    {result?.warnings.map((warning,i)=><p key={i} className="text-amber-800">{warning}</p>)}
    {result && <><div className="my-2 flex flex-wrap justify-between">
      <strong>Geometry verified · {result.count} part(s) {result.peak!=null && <> · Peak {result.peak.toPrecision(5)} MPa · Max displacement {result.displacement?.toPrecision(5)} mm</>}</strong>
      <button className="underline" onClick={()=>downloadBinaryFile(result.kit,"kit.zip","application/zip")}>Download kit</button>
      <button className="underline" onClick={()=>downloadBinaryFile(result.zip,"engineering-results.zip","application/zip")}>Download results</button></div>
      <div className="my-2 flex gap-4">
        {result.cad && <button className="underline" onClick={()=>downloadBinaryFile(result.cad!,"assembly.FCStd","application/octet-stream")}>FreeCAD document</button>}
        {result.pdf && <button className="underline" onClick={()=>downloadBinaryFile(result.pdf!,"views.pdf","application/pdf")}>PDF views</button>}
      </div>
      {result.fit && <details className="my-2 rounded border p-2">
        <summary className="cursor-pointer">Bed fit · {result.fit.fit} of {result.fit.checked} printers</summary>
        <p>Geometry only, default nozzles, without custom keep-outs. Slicing is a separate check.</p>
        <div className="max-h-52 overflow-auto">
          {result.fit.results.map(r=><p key={r.id}>{r.name} · {r.plates!=null?r.plates+" plate(s)":r.error}</p>)}
        </div>
      </details>}
      {result.slice && <div role="status" className={result.slice.ok?"text-green-800":"text-red-700"}>
        Slicer check {result.slice.ok?"passed":"failed"} · {result.slice.error}
        {result.slice.plates.map((plate,i)=><p key={i}>{plate.file} · {plate.ok?"OK":plate.error || "Failed"}</p>)}
      </div>}
      {result.thermal && <ThermalView field={result.thermal}/>}
      <iframe title="CadQuery Studio" sandbox="allow-scripts allow-downloads" className="h-[55vh] w-full rounded-lg border" srcDoc={result.html}/></>}
  </dialog>,document.body);
}
