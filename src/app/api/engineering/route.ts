import { geometryEdits } from "@/lib/viewer-edits";
import { printOptions } from "@/lib/print-options";
import { buildFailure } from "@/lib/ai/engineering-feedback";
import {promisify} from "node:util";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";

export const runtime = "nodejs";
let busy = false;
const limit = 16 * 1024 ** 2;
const error = (message: string, status: number) => Response.json({message}, {status});

function run(python: string, args: string[], signal: AbortSignal, board=false) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(python, [board?"scripts/enclosure.py":"scripts/engineering.py", ...args], {
      detached: true, stdio: ["ignore","ignore","pipe"],
      env: {
        OPEN3DBUILDS_HOME: process.env.OPEN3DBUILDS_HOME,
        KICAD_PYTHON: process.env.KICAD_PYTHON,
        FREECAD_PYTHON: process.env.FREECAD_PYTHON, FREECAD_LIB: process.env.FREECAD_LIB,
        SLICER_ENGINE: process.env.SLICER_ENGINE, SLICER_BINARY: process.env.SLICER_BINARY,
        SLICER_PROFILES: process.env.SLICER_PROFILES,
        NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, HOME: process.env.HOME, OPENBLAS_NUM_THREADS:"1" },
    });
    let log = "";
    child.stderr.on("data", chunk => { log = (log + chunk).slice(-4096); });
    const stop = () => {
      if (child.pid) try { process.kill(-child.pid, "SIGKILL"); } catch { /* already stopped */ }
    };
    const timer = setTimeout(stop, args.includes("--slice-check") ? 540000 : 180000);
    signal.addEventListener("abort", stop);
    if (signal.aborted) stop();
    child.on("error", err => reject(err));
    child.on("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (code === 0) resolve();
      else reject(new Error(log || "Engine stopped or timed out"));
    });
  });
}

async function machines(): Promise<Record<string,{name:string;bed:number[];nozzles:number[]}>> {
  const {stdout}=await promisify(execFile)(process.env.ENGINEERING_PYTHON!,["-I","scripts/engineering.py","catalog"],{
    timeout:10000,env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,HOME:process.env.HOME,
      OPEN3DBUILDS_HOME:process.env.OPEN3DBUILDS_HOME}
  });
  return JSON.parse(stdout);
}

function extras(){
  const env = process.env;
  return {
    freecad: Boolean(env.FREECAD_PYTHON?.startsWith("/")),
    slicer: Boolean(env.SLICER_BINARY?.startsWith("/") && env.SLICER_PROFILES?.startsWith("/") &&
      ["orca","bambu"].includes(env.SLICER_ENGINE || "")),
  };
}

export async function GET(req:Request) {
  const host=req.headers.get("host")||"";
  if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
    (req.headers.has("origin")&&req.headers.get("origin")!=="http://"+host) ||
    (req.headers.has("x-forwarded-host")&&req.headers.get("x-forwarded-host")!==host))
    return error("Local requests only",403);
  if (!process.env.ENGINEERING_PYTHON) return Response.json([]);
  try {
    return Response.json(Object.entries(await machines()).map(([id,{name,bed,nozzles}])=>({id,name,bed,nozzles})),{
      headers:{"X-Engineering-Options":JSON.stringify(extras()),"Cache-Control":"no-store"}
    });
  } catch { return Response.json([]); }
}

export async function POST(req: Request) {
  const packaged=req.headers.get("content-type")==="application/x-pcb-engine-zip";
  const board=packaged||req.headers.get("content-type")==="application/x-kicad-pcb";
  const host = req.headers.get("host") || "";
  const python = process.env.ENGINEERING_PYTHON;
  if (!python || process.platform !== "linux") return error("Enable ENGINEERING_PYTHON on a local Linux server.",403);
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
      req.headers.get("origin") !== "http://" + host || req.headers.get("x-forwarded-host") && req.headers.get("x-forwarded-host") !== host ||
      (!board && req.headers.get("content-type") !== "application/step")) return error("Local requests only",403);
  const size = Number(req.headers.get("content-length"));
  if (!Number.isInteger(size) || size < 1 || size > limit || !req.body) return error("Input must be 1 byte to 16 MiB",413);
  if (busy) return error("Another build is running",409);
  if(board){
    if(!process.env.KICAD_PYTHON?.startsWith("/")) return error("Configure KICAD_PYTHON on the local server.",403);
    let params;
    try{
      const {wall,gap,lift,head,port,autoFit,caseId}=JSON.parse(req.headers.get("x-enclosure")||"");
      if(packaged && (typeof caseId!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(caseId)))
        return error("Enter the case ID from results.json.",400);
      if(![wall,gap,lift,head,port].every(Number.isFinite)||wall<1||wall>6||gap<.3||gap>5||
        lift<2||lift>30||head<5||head>100||port<1||port>97||(autoFit!==true && port+3>head))
        return error("Check dimensions. Allow at least 3 mm above the connector.",400);
      params={wall,gap,lift,head,port,autoFit:autoFit===true,...(packaged?{caseId}:{})};
    }catch{return error("Invalid enclosure parameters.",400)}
    busy=true;
    let folder;
    try{
      const bytes=new Uint8Array(await req.arrayBuffer());
      if(bytes.length!==size) return error("Input length mismatch.",400);
      if(packaged && !(bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4))
        return error("Expected a PCB Engine ZIP.",400);
      if(!packaged && !/^\s*\(kicad_pcb\s/.test(new TextDecoder().decode(bytes.slice(0,128))))
        return error("Expected a KiCad PCB file.",400);
      folder=await mkdtemp(join(tmpdir(),"board-"));
      const src=join(folder,packaged?"input.zip":"input.kicad_pcb"), config=join(folder,"options.json");
      await writeFile(src,bytes);
      await writeFile(config,JSON.stringify(params));
      await run(python,[src,folder,config],req.signal,true);
      const files:Record<string,Uint8Array>={};
      for(const name of ["enclosure.step","tray.step","lid.step","tray.stl","lid.stl","enclosure.json"])
        files[name]=await readFile(join(folder,name));
      return new Response(new Uint8Array(zipSync(files)),{headers:{"Content-Type":"application/zip","Cache-Control":"no-store"}});
    }catch(e){
      if(packaged) return error("Check the ZIP, case ID, selected board hash, saved DRC results, routing totals and enclosure clearances.",422);
      console.error("Enclosure build",e);
      return error("Check the KiCad installation, closed outline, mounting holes and corner clearances.",422);
    }finally{
      busy=false;
      if(folder)await rm(folder,{recursive:true,force:true});
    }
  }
  let settings;
  try { settings=printOptions(req.headers.get("x-print-options")||"{}"); }
  catch(e){return error(e instanceof SyntaxError?"Invalid print settings":String(e),400)}
  const edits=req.headers.get("x-geometry");
  if(edits){
    try { settings.geometry=geometryEdits(edits); }
    catch {return error("Invalid geometry edits or sketch size limit exceeded.",400)}
  }
  const printer=req.headers.get("x-printer");
  if(printer && settings.bed) return error("Choose a printer or custom bed dimensions.",400);
  if(printer){
    try {
      if(!/^[a-z0-9-]+$/.test(printer) || !Object.hasOwn(await machines(),printer))
        return error("Unknown printer",400);
    } catch {return error("Cannot read the local printer catalog.",503)}
  }
  const freecad=req.headers.get("x-freecad")==="1";
  const slice=req.headers.get("x-slice")==="1";
  if(freecad && !extras().freecad) return error("FreeCAD is not configured.",400);
  if(slice && !settings.material) return error("Select a print material for slicing.",400);
  if(slice && (!printer || !extras().slicer)) return error("Choose a printer and configure the local slicer.",400);
  let study;
  const coupled = req.headers.get("x-thermal")==="1";
  const raw = req.headers.get("x-study");
  if(coupled && !raw) return error("Missing thermal inputs",400);
  if (raw) {
    try {
      const {key,fixed,loaded,force,young,poisson,size} = JSON.parse(raw);
      const face = (v: unknown) => typeof v === "string" && /^[+-][xyz]$/.test(v);
      if (typeof key !== "string" || !/^part\d{3}$/.test(key) || !face(fixed) || !face(loaded) || fixed === loaded ||
          !Array.isArray(force) || force.length !== 3 || !force.every(Number.isFinite) || (!coupled && !(Math.hypot(...force) > 0)) ||
          ![young,poisson,size].every(Number.isFinite) || young <= 0 || poisson < 0 || poisson >= .499 || size < .2 || size > 100)
        return error("Check part, faces, nonzero force and material values.",400);
      const base = {key,fixed,loaded,force,young,poisson,size};
      if(coupled){
        const {k,power,sink,ambient,film,reference,alpha,pressure}=JSON.parse(raw);
        if(![k,power,sink,ambient,film,reference,alpha,pressure].every(Number.isFinite) ||
          k<=0 || power<0 || film<0 || Math.min(sink,ambient,reference)<-273.15 || pressure<0)
          return error("Check conductivity, heat input, temperatures, convection and pressure.",400);
        study={...base,k,power,sink,ambient,film,reference,alpha,pressure};
      }else study=base;
    } catch { return error("Invalid study",400); }
  }
  if (busy) return error("Another build is running",409);
  busy = true;
  let dir;
  try {
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length !== size || !new TextDecoder().decode(bytes.slice(0,128)).includes("ISO-10303-21")) return error("Invalid STEP",400);
    dir = await mkdtemp(join(tmpdir(),"cad-"));
    const src = join(dir,"model.step"), dest = join(dir,"project");
    await writeFile(src, bytes);
    const args = [src,dest];
    if(freecad) args.push("--freecad");
    if(slice) args.push("--slice-check");
    if(printer) args.push("--printer",printer);
    if(Object.keys(settings).length){
      const file=join(dir,"print-options.json");
      await writeFile(file,JSON.stringify(settings));
      args.push("--print-options",file);
    }
    const autoMesh=!!study && req.headers.get("x-auto-mesh")==="1";
    if(autoMesh) args.push("--auto-mesh");
    if (study) {
      const file = join(dir,"case.json");
      await writeFile(file,JSON.stringify(study));
      args.push(coupled?"--thermal":"--study",file);
    }
    await run(python,args,req.signal);
    const optional:Record<string,Uint8Array>={};
    if(freecad){
      for(const name of ["assembly.FCStd","views.pdf"]) optional[name]=await readFile(join(dest,name));
    }
    if(settings.compare) optional["printer-fit.json"]=await readFile(join(dest,"printer-fit.json"));
    if(autoMesh) optional["mesh.json"]=await readFile(join(dest,"mesh.json"));
    if(coupled) optional["thermal.json"]=await readFile(join(dest,"thermal.json"));
    if(slice) optional["slice-check.json"]=await readFile(join(dest,"slice-check.json"));
    const zip = zipSync({
      ...optional,
      "index.html": await readFile(join(dest,"index.html")),
      "kit.zip": await readFile(join(dest,"kit.zip")),
      "report.json": await readFile(join(dest,"versions/v001/files/report.json")),
    },{level:1});
    return new Response(new Uint8Array(zip),{headers:{"Content-Type":"application/zip","Cache-Control":"no-store"}});
  } catch (e) {
    console.error("Engineering build",e);
    return error(buildFailure(e instanceof Error?e.message:""),422);
  } finally {
    busy = false;
    if (dir) await rm(dir,{recursive:true,force:true});
  }
}
