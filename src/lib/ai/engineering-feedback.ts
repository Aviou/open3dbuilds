/** Restrict CAD handoff to measured numbers and fixed vocabulary. Never forward raw logs. */
type Part = {size:number[]; overhangArea:number; watertight:boolean};
type Report = {parts:Part[]; printWarnings?:string[]; interference?:{maxOverlap:number}};
type Study = {peak:number; displacement:number; maximum?:number; minimum?:number};
export type MeshPlan = {requested:number;effective:number;attempts:{size:number;issue?:string}[]};

const number = (v:number)=>Number.isFinite(v)?Number(v.toPrecision(6)):"unknown";
export function feedback(report:Report,study?:Study,slice?:{ok:boolean},mesh?:MeshPlan){
  const summary=[
    "Review this local STEP snapshot against the current design before editing. The snapshot may be older.",
    "Keep mounting interfaces, external dimensions, clearances and load assumptions unchanged. Propose the smallest corrective change and list the checks to repeat.",
    `Parts: ${report.parts.length}. Print warnings: ${report.printWarnings?.length??0}. Slicer: ${slice?(slice.ok?"passed":"failed"):"not run"}.`
  ];
  if(report.interference) summary.push(`Maximum measured overlap: ${number(report.interference.maxOverlap)} mm³.`);
  for(const [i,p] of report.parts.slice(0,12).entries()){
    summary.push(`Part ${i+1}: ${p.size.slice(0,3).map(number).join(" × ")} mm. Watertight: ${p.watertight?"yes":"no"}. Overhang: ${number(p.overhangArea)} mm².`);
  }
  if(report.parts.length>12) summary.push("Only the first 12 parts are listed.");
  if(study){
    summary.push(`FEM peak: ${number(study.peak)} MPa. Maximum displacement: ${number(study.displacement)} mm.`);
    if(study.maximum!=null && study.minimum!=null) summary.push(`Temperature range: ${number(study.minimum)} to ${number(study.maximum)} °C.`);
  }
  if(mesh) summary.push(`Mesh target: ${number(mesh.requested)} → ${number(mesh.effective)} mm. Check mesh convergence.`);
  summary.push("Do not infer safety or material limits from these measurements.");
  return summary.join("\n");
}

export function buildFailure(log:string){
  if(/coarser mesh|larger target size|tetrahedra, choose|too many mechanical|mesh correction exhausted|coarsen the mesh/i.test(log))
    return "Mesh budget exceeded. Enable automatic mesh adjustment or increase the mesh size.";
  if(/volume mesh deviates|mesh volume error/i.test(log))
    return "The mesh differs too much from the solid. Refine the mesh or enable automatic adjustment.";
  if(/No triangular faces on patch|planar extremum/i.test(log))
    return "Selected face has no planar patch. Check the part orientation and choose another extremal face.";
  if(/Unknown study part|StopIteration|KeyError: 'part\d+'/i.test(log))
    return "Part not found. Build without FEM first and check the imported part order.";
  if(/unbalanced reactions|unbalanced mechanical|heat balance failed/i.test(log))
    return "Solver balance failed. Inspect supports, loads and mesh convergence.";
  if(/interference|collision|overlapping solids/i.test(log))
    return "Possible solid interference. Check assembly placement and required clearances.";
  if(/does not fit|outside the bed|exceeds the bed/i.test(log))
    return "Check print orientation and the selected printer's build volume.";
  return "Build failed. Check solid geometry, part number, planar faces and mesh size. See local server log.";
}
