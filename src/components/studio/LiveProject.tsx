"use client";
import {useState} from "react";

type Note={id:string;part?:string;point?:number[];text?:string;key?:string;value?:number;reply?:string;status:string};
type Session={url:string|null;version:string|null;notes:Note[]};

export function LiveProject({openModel,draft}:{openModel:(file:File)=>Promise<void>;draft:(text:string)=>void}){
  const [session,setSession]=useState<Session>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function load(action:"status"|"step"|"replay"){
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/engineering/live",{method:"POST",headers:{
        "X-Live-Action":action,"X-Live-Version":session?.version??""
      }});
      if(!response.ok) throw Error(response.status===403?
        "Set ENGINEERING_LIVE_PROJECT on your local server.":"Open the canvas locally and refresh. Check the version and file sizes.");
      if(action==="status") setSession(await response.json());
      else if(action==="step") await openModel(new File([await response.blob()],"assembly-"+session?.version+".step"));
      else {
        const {downloadBinaryFile}=await import("@/lib/kernel/exporters/export-step");
        downloadBinaryFile(new Uint8Array(await response.arrayBuffer()),"canvas-replay.html","text/html");
      }
    }catch(e){setSession(undefined);setError(e instanceof Error?e.message:"Session unavailable")}
    finally{setBusy(false)}
  }
  return <details className="mb-3 rounded-xl border border-black/10 p-3 text-xs">
    <summary className="cursor-pointer font-semibold">Local agent canvas</summary>
    <p className="my-2">Separate disk project configured on this server. Only open a trusted session. Replay includes model data and notes.</p>
    <fieldset disabled={busy} className="space-y-2">
      <button className="underline" onClick={()=>void load("status")} type="button">Refresh session</button>
      {session && <>
        <div className="flex flex-wrap gap-3">
          {session.url?<a className="underline" rel="noopener noreferrer" target="_blank" href={session.url}>Open live canvas</a>:"Canvas closed"}
          <button type="button" className="underline" onClick={()=>void load("replay")}>Download replay</button>
          {session.version && <button type="button" className="underline" onClick={()=>void load("step")}>Import assembly {session.version}</button>}
        </div>
        <p>Latest 20 notes · Refresh to see replies</p>
        <div className="max-h-44 overflow-auto">{session.notes.map(n=>{
          const text=[n.part,n.point?.join(", "),n.text??(n.key+" = "+n.value),n.reply].filter(Boolean).join(" · ");
          return <div key={n.id} className="my-2 break-words">{n.status} · {text}{" "}
            <button type="button" className="underline" onClick={()=>draft("Review this local canvas note before making changes:\n"+text)}>Append note to chat draft</button>
          </div>
        })}</div>
      </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>
}
