export const printFields = [
  ["nozzle","Nozzle (mm)",0.05,5],
  ["layer","Layer height (mm)",0.01,2],
  ["walls","Walls",1,100],
  ["infill","Infill (%)",0,100],
  ["margin","Bed margin (mm)",0,100],
  ["reserve","Brim reserve (mm)",0,60],
  ["colors","Colors per plate",0,64]
] as const;

export function printOptions(raw:string){
  const options=JSON.parse(raw);
  if(!options || typeof options!=="object" || Array.isArray(options)) throw Error("Invalid print settings");
  const clean:Record<string,number|boolean>={};
  for(const [key,label,min,max] of printFields){
    if(!(key in options)) continue;
    const value=options[key];
    if(!Number.isFinite(value)||value<min||value>max||(["walls","colors"].includes(key)&&!Number.isInteger(value)))
      throw Error("Check "+label);
    clean[key]=value;
  }
  if(options.layer && options.nozzle && options.layer>options.nozzle*.8)
    throw Error("Use a layer height at most 80% of the nozzle diameter.");
  if(options.compare===true) clean.compare=true;
  return clean;
}
