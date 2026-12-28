// Appended to the pinned npm bundle's generated bindings in a temporary directory.
// No MCP server or model provider is started.
import {readFileSync as benchRead,writeFileSync as benchWrite} from "node:fs";
init_vcad_kernel_wasm();
initSync({module:benchRead("kernel.wasm")});
(()=>{
const name=process.argv[2];
const result={};
function build(){
  const box=Solid.cube(60,40,5);
  switch(name){
    case "plate": return box;
    case "cylinder": return Solid.cylinder(10,5,128);
    case "four-holes":{
      let out=box;
      for(const x of [5,55]) for(const y of [5,35]){
        out=out.difference(Solid.cylinder(1.6,7,128).translate(x,y,-1));
      }
      return out;
    }
    case "tray":return Solid.cube(66,46,22).difference(Solid.cube(62,42,21).translate(2,2,2));
    case "boss":return box.union(Solid.cylinder(4,8,128).translate(30,20,4));
    case "fillet":return box.fillet(1);
    default:throw Error("Unknown case");
  }
}
function record(key,fn){
  try{result[key]=fn()}catch(e){result[key]=String(e).slice(0,200)}
}
if(process.argv[3]==="direct") record("direct",()=>{
  const solid=build();
  const volume=solid.volume();
  benchWrite("direct.step",solid.toStepBuffer());
  return volume;
});
else record(process.argv[3],()=>{
  registerStepSource("ref.step",benchRead(process.argv[3]==="reverse"?"ref.step":"direct.step"));
  const body=Solid.fromRegisteredStep("ref.step",0);
  const volume=body.volume();
  benchWrite(process.argv[3]+".step",body.toStepBuffer());
  return volume;
});
benchWrite("kernel.json",JSON.stringify(result));
})();
