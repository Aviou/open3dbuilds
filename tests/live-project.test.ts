import {it} from "node:test";
import assert from "node:assert/strict";
import {POST} from "@/app/api/engineering/live/route";

it("limits canvas access to the configured project and loopback origin",async()=>{
  const keys=["ENGINEERING_PYTHON","ENGINEERING_LIVE_PROJECT"];
  const before=keys.map(k=>process.env[k]);
  const post=(extra:Record<string,string>={})=>POST(new Request("http://localhost/api/engineering/live",{
    method:"POST",headers:{host:"localhost",origin:"http://localhost","x-live-action":"status",...extra}
  }));
  try{
    delete process.env.ENGINEERING_LIVE_PROJECT;
    process.env.ENGINEERING_PYTHON="/no-python";
    assert.equal((await post()).status,403);
    if(process.platform!=="linux") return;
    process.env.ENGINEERING_LIVE_PROJECT="/no-project";
    assert.equal((await post({origin:"https://example.com"})).status,403);
    assert.equal((await post({"x-forwarded-host":"example.com"})).status,403);
    assert.equal((await post({"x-live-action":"build"})).status,400);
    assert.equal((await post({"x-live-action":"step","x-live-version":"../source"})).status,400);
  }finally{
    keys.forEach((key,i)=>{
      if(before[i]===undefined) delete process.env[key];
      else process.env[key]=before[i];
    });
  }
});
