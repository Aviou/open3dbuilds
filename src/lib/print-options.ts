export const materials=["PLA","PETG","ABS","ASA"] as const;
export const printFields = [
  ["nozzle","Nozzle (mm)",0.05,5],
  ["layer","Layer height (mm)",0.01,2],
  ["walls","Walls",1,100],
  ["infill","Infill (%)",0,100],
  ["margin","Bed margin (mm)",0,100],
  ["reserve","Brim reserve (mm)",0,60],
  ["colors","Colors per plate",0,64]
] as const;

export const layoutFields = [
  ["bed","Custom bed X Y Z (mm, choose Engine default)", "220 220 250"],
  ["exclude","Keep-outs X1 Y1 X2 Y2 (mm, separate with commas)", "0 0 15 20, 60 0 80 10"],
  ["only","Print only these part IDs", "part001 part002"],
  ["singleColor","Single plate color", "#336699"],
  ["partColors","Part colors", "part001=#336699 part002=#eeeeee"],
] as const;

export function printOptions(raw:string){
  const options=JSON.parse(raw);
  if(!options || typeof options!=="object" || Array.isArray(options)) throw Error("Invalid print settings");
  const clean:Record<string,unknown>={};
  for(const [key,label,min,max] of printFields){
    if(!(key in options)) continue;
    const value=options[key];
    if(!Number.isFinite(value)||value<min||value>max||(["walls","colors"].includes(key)&&!Number.isInteger(value)))
      throw Error("Check "+label);
    clean[key]=value;
  }
  if(options.layer && options.nozzle && options.layer>options.nozzle*.8)
    throw Error("Use a layer height at most 80% of the nozzle diameter.");
  if("material" in options){
    if(!materials.includes(options.material)) throw Error("Unknown print material");
    clean.material=options.material;
  }
  if(options.compare===true) clean.compare=true;
  for(const [key,label] of layoutFields){
    if(!(key in options)) continue;
    const value=options[key];
    const invalid=()=>new Error("Check "+label);
    if(typeof value!=="string" || !value.trim() || value.length>1024) throw invalid();
    if(key==="bed" || key==="exclude"){
      const rows=value.split(",").map(row=>{
        const cells=row.trim().split(/\s+/);
        const nums=cells.map(Number);
        if(cells.some(x=>!/^\d+(?:\.\d+)?$/.test(x)) || nums.some(x=>x>5000)) throw invalid();
        if(key==="bed"){
          if(nums.length!==3 || nums.some(x=>x<=0)) throw invalid();
        }else if(nums.length!==4 || nums[0]>=nums[2] || nums[1]>=nums[3]) throw invalid();
        return nums;
      });
      if(rows.length>(key==="bed"?1:16)) throw invalid();
      clean[key]=key==="bed"?rows[0]:rows;
    }else if(key==="singleColor"){
      if(!/^#[\da-f]{6}$/i.test(value)) throw invalid();
      clean[key]=value;
    }else{
      const items=value.trim().split(/\s+/);
      const pattern=key==="only"?/^part\d{3,5}$/:/^part\d{3,5}=#[\da-fA-F]{6}$/;
      if(items.some(x=>!pattern.test(x)) || new Set(items.map(x=>x.split("=")[0])).size!==items.length) throw invalid();
      clean[key]=items;
    }
  }
  if(clean.singleColor && clean.partColors) throw Error("Choose single or per-part colors.");
  if(options.assembled===true) clean.assembled=true;
  if(options.noEmbed===true) clean.noEmbed=true;
  return clean;
}
