import { printOptions } from "./print-options";

export type ViewerBase = {revision:string;sourceHash:string;version:string};
const coordinate=(x:unknown)=>typeof x==="number" && Number.isFinite(x) && Math.abs(x)<=10000;
function point(p:unknown,n:number){
  return Array.isArray(p) && p.length===n && p.every(coordinate);
}

export function geometryEdits(raw:string){
  if(raw.length>6000) throw Error("Use the local CLI for larger sketches.");
  const {scale,sketches}=JSON.parse(raw);
  if(!Number.isFinite(scale)||scale<0.01||scale>100||!Array.isArray(sketches)||sketches.length>16)
    throw Error("Invalid scale or sketch count.");
  return {params:{scale},sketches:sketches.map(({part,plane,op,kind,offset,depth,points})=>{
    if(typeof part!=="string"||!/^part\d{3,5}$/.test(part)||!["XY","XZ","YZ"].includes(plane)||
       !["cut","add"].includes(op)||!coordinate(offset)||!coordinate(depth)||Math.abs(depth)<.01||
       !Array.isArray(points)||!points.every(p=>point(p,2))||
       !(kind==="polygon"?points.length>=3&&points.length<=128:["rect","circle"].includes(kind)&&points.length===2))
      throw Error("Invalid sketch geometry.");
    return {part,plane,op,kind,offset,depth,points};
  })};
}

export function viewerEdits(raw:string,base:ViewerBase){
  const request=JSON.parse(raw);
  if(!base.revision||!base.sourceHash||request.base!==base.revision||
      request.sourceHash!==base.sourceHash||request.version!==base.version)
    throw Error("Open the matching engineering revision before importing this file.");
  const c=request.changes;
  const geometry=geometryEdits(JSON.stringify({scale:c.params.scale,sketches:c.sketches??[]}));
  const printer=["custom","common"].includes(c.printer)?"":c.printer;
  const fields:Record<string,string>={
    printer,bed:c.printer==="custom"?c.bed.join(" "):"",exclude:(c.keepouts??[]).map((r:number[])=>r.join(" ")).join(", "),
    only:(c.printIds??[]).join(" "),singleColor:c.singleColor??"",
    partColors:c.singleColor?"":Object.entries(c.colors??{}).map(([k,v])=>k+"="+v).join(" "),
    scale:String(geometry.params.scale),sketches:JSON.stringify(geometry.sketches)
  };
  const options:Record<string,unknown>={};
  for(const key of ["bed","exclude","only","singleColor","partColors"]) if(fields[key]) options[key]=fields[key];
  const values={nozzle:c.nozzle,margin:c.margin,reserve:c.reserve,colors:c.colorLimit,
    walls:c.sliceOverrides?.walls,layer:c.sliceOverrides?.layer,infill:c.sliceOverrides?.infill};
  for(const [k,v] of Object.entries(values)){
    fields[k]=v==null?"":String(v);
    if(v!=null) options[k]=v;
  }
  printOptions(JSON.stringify(options));
  const comments:unknown[]=request.comments??[];
  if(!Array.isArray(comments)||comments.length>100) throw Error("Invalid note count.");
  const notes=comments.map(value=>{
    const {part,point:pos,text}=value as {part:string;point:number[];text:string};
    if(!/^part\d{3,5}$/.test(part)||!point(pos,3)||typeof text!=="string"||text.length>800)
      throw Error("Invalid viewer note.");
    return part+" ("+pos.join(", ")+" mm) "+text;
  }).join("\n");
  return {fields,notes,assembled:c.assembled===true,noEmbed:c.embedSettings===false};
}
