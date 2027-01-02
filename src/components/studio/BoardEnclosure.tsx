"use client";
import {useEffect,useRef,useState} from "react";

type Source = {caseId:string;candidate:string;sha256:string;vias:number;segments:number;lengthMm:number;ignoredChecks:number};
type Report = {slotCount:number;corrections:{field:string;side?:string;before:unknown;after:unknown}[];outer:number[];board:{pcbEngine?:Source;width:number;height:number;thickness:number;holes:number[][];ports:{ref:string;side:string;width:number}[];review:string[]}};
type Output = {report:Report;archive:Uint8Array;model:File;bodies:File[]};
const fields = [
  ["wall","Wall",2,1,6],["gap","Side gap",1,.3,5],["lift","Stand-off",4,2,30],
  ["head","Above PCB",14,5,100],["port","Port height",7,1,97]
] as const;

export function BoardEnclosure({openModel}:{openModel:(file:File,bodies:File[])=>Promise<void>}){
  const [packaged,setPackaged]=useState(false);
  const [output,setOutput]=useState<Output>();
  const [problem,setProblem]=useState("");
  const [busy,setBusy]=useState(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function generate(form:HTMLFormElement){
    setBusy(true);setOutput(undefined);setProblem("");
    const data=new FormData(form);
    const options=Object.fromEntries(fields.map(([k])=>[k,Number(data.get(k))]));
    controller.current=new AbortController();
    try{
      const response=await fetch("/api/engineering",{method:"POST",
        headers:{
          "Content-Type":packaged?"application/x-pcb-engine-zip":"application/x-kicad-pcb",
          "X-Enclosure":JSON.stringify({...options,autoFit:data.has("autoFit"),caseId:data.get("caseId")}),
        },
        body:data.get("board") as File,signal:controller.current.signal});
      if(!response.ok)throw new Error((await response.json()).message);
      const archive=new Uint8Array(await response.arrayBuffer());
      const {unzipSync,strFromU8}=await import("fflate");
      const files=unzipSync(archive);
      setOutput({archive,report:JSON.parse(strFromU8(files["enclosure.json"])),
        bodies:["tray.step","lid.step"].map(name=>new File([new Uint8Array(files[name])],name)),
        model:new File([new Uint8Array(files["enclosure.step"])],"enclosure.step")});
    }catch(e){setProblem(e instanceof Error?e.message:"Generation failed");}
    finally{setBusy(false)}
  }
  const b=output?.report.board;
  const source=b?.pcbEngine;
  return <details className="mb-3 rounded-xl border border-black/10 p-3 text-xs">
    <summary className="cursor-pointer font-semibold">KiCad PCB → enclosure</summary>
    <p className="my-2">Local Linux server only. Select a trusted .kicad_pcb or PCB Engine ZIP. All dimensions in mm.</p>
    <form onSubmit={e=>{e.preventDefault();void generate(e.currentTarget)}} onChange={()=>{setOutput(undefined);setProblem("")}}>
      <fieldset disabled={busy}>
        <input required name="board" aria-label="KiCad board" type="file" accept=".kicad_pcb,.zip"
          onChange={e=>setPackaged(e.target.files?.[0]?.name.toLowerCase().endsWith(".zip")??false)}/>
        {packaged && <label className="my-2 block">PCB Engine case ID
          <input required name="caseId" maxLength={64} className="mt-1 block w-full rounded border p-1" placeholder="Case key from results.json"/>
        </label>}
        <div className="my-3 grid grid-cols-3 gap-2">
          {fields.map(([name,label,v,min,max])=><label key={name}>{label}
            <input className="mt-1 block w-full rounded border p-1" name={name} type="number" step="any" min={min} max={max} required defaultValue={v}/>
          </label>)}
        </div>
        <label className="my-2 block"><input type="checkbox" name="autoFit"/> Increase headroom and merge slots when the remaining web is thinner than the wall</label>
        <button className="rounded bg-black px-3 py-2 text-white">{busy?"Checking geometry…":"Generate enclosure"}</button>
      </fieldset>
    </form>
    {problem && <p role="alert" className="mt-2 text-red-700">{problem}</p>}
    {output && b && <div className="mt-3 space-y-2">
      {source && <div className="space-y-1 rounded border p-2">
        <p>PCB Engine · {source.caseId} · {source.candidate}</p>
        <p>Routing totals match · {source.segments} segments · {source.vias} vias · {source.lengthMm} mm</p>
        <p className="break-all">Board SHA-256 matches manifest · {source.sha256}</p>
        <p>Saved DRC lists no issues · {source.ignoredChecks} ignored checks. DRC was not rerun. Check fit and fabrication separately.</p>
      </div>}
      <p>PCB {b.width} × {b.height} × {b.thickness} mm · {b.holes.length} mounts · {output.report.slotCount} slots</p>
      <p>Enclosure {output.report.outer.map(n=>+n.toFixed(3)).join(" × ")} mm</p>
      {output.report.corrections.map((c,i)=><p key={i} className="text-amber-800">
        Adjusted {c.field==="head"?"headroom":c.side+" slot intervals"} from {JSON.stringify(c.before)} to {JSON.stringify(c.after)} mm
      </p>)}
      {b.ports.map((p,i)=><p key={i}>{p.ref} · {p.side} · courtyard {p.width.toFixed(2)} mm</p>)}
      <p className="text-amber-800">Check component heights, cable access, hardware and lid fit. No component models loaded. {b.review.join(". ")}</p>
      <button type="button" className="mr-3 underline" onClick={async()=>{
        const {downloadBinaryFile}=await import("@/lib/kernel/exporters/export-step");
        downloadBinaryFile(output.archive,"enclosure.zip","application/zip");
      }}>Download enclosure ZIP</button>
      <button type="button" className="underline" onClick={()=>void openModel(output.model,output.bodies)}>Open STEP in workbench</button>
    </div>}
  </details>;
}
