import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {isAbsolute} from "node:path";

export const runtime="nodejs";
const execute=promisify(execFile);

export async function POST(req:Request){
  const host=req.headers.get("host")||"";
  const forwarded=req.headers.get("x-forwarded-host");
  const python=process.env.ENGINEERING_PYTHON;
  const project=process.env.ENGINEERING_LIVE_PROJECT;
  if(process.platform!=="linux" || !python || !project || !isAbsolute(project) || !isAbsolute(python) ||
    !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
    req.headers.get("origin")!=="http://"+host || (forwarded && forwarded!==host))
    return new Response(null,{status:403});
  const action=req.headers.get("x-live-action")||"";
  const version=req.headers.get("x-live-version")||"";
  if(!["status","step","replay"].includes(action) || (action==="step"&&!/^v\d{3,}$/.test(version)))
    return new Response(null,{status:400});
  try {
    const {stdout}=await execute(python,["-I","scripts/live_review.py",project,action,version],{
      encoding:"buffer",timeout:20000,maxBuffer:action==="status"?512*1024:32*1024**2,
      env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,HOME:process.env.HOME}
    });
    const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
    if(action==="status") return Response.json(JSON.parse(stdout.toString()),{headers});
    return new Response(new Uint8Array(stdout),{headers:{...headers,
      "Content-Type":"application/octet-stream","Content-Disposition":"attachment"}});
  }catch{return new Response(null,{status:409})}
}
