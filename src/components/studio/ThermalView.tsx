"use client";
import {useMemo,useState} from "react";
import {Canvas} from "@react-three/fiber";
import {OrbitControls} from "@react-three/drei";
import {Box3,Color,DoubleSide,Vector3} from "three";

export type MechanicalField = {
  peak:number;displacement:number;elements:number;
  vertices:[number,number,number][];triangles:number[][];
  stress:number[];
};

export type Field = MechanicalField & {minimum:number;maximum:number;sinkW:number;airW:number;temperature:number[]};

export function ThermalView({field:f}:{field:Field|MechanicalField}){
  const [showStress,setStress]=useState(false);
  const heat="temperature" in f ? f : null;
  const stress=!heat || showStress;
  const lo=stress?0:heat.minimum,hi=stress?f.peak:heat.maximum;
  const [positions,colors]=useMemo(()=>{
    const box=new Box3();
    const nodes=f.vertices.map(v=>new Vector3(...v));
    box.setFromPoints(nodes);
    const center=box.getCenter(new Vector3());
    const scale=2/box.getSize(new Vector3()).length();
    const xyz=new Float32Array(f.triangles.length*9);
    const rgb=new Float32Array(xyz.length);
    const color=new Color();
    f.triangles.forEach((face,i)=>face.forEach((id,j)=>{
      const offset=9*i+3*j;
      nodes[id].clone().sub(center).multiplyScalar(scale).toArray(xyz,offset);
      const value=stress?f.stress[i]:heat.temperature[id];
      const ratio=hi-lo>1e-9?(value-lo)/(hi-lo):0;
      color.setHSL(.65*(1-ratio),.86,.51).toArray(rgb,offset);
    }));
    return [xyz,rgb];
  },[f,heat,lo,hi,stress]);
  return <section className="my-3 rounded-xl border p-3">
    <div className="flex flex-wrap items-center gap-3">
      {heat?<select aria-label="Surface field" className="rounded border p-2" value={stress?"stress":"temperature"} onChange={e=>setStress(e.target.value==="stress")}>
        <option value="temperature">Temperature (°C)</option>
        <option value="stress">von Mises (MPa)</option>
      </select>:<strong>von Mises (MPa)</strong>}
      <span>{lo.toPrecision(5)}</span>
      <div className="h-2 w-36 rounded" style={{background:"linear-gradient(90deg,blue,cyan,lime,yellow,red)"}}/>
      <span>{hi.toPrecision(5)}</span>
    </div>
    <div className="h-64">
      <Canvas frameloop="demand" camera={{position:[1.5,1.8,2.7],fov:42}}>
        <mesh key={String(stress)}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[positions,3]}/>
            <bufferAttribute attach="attributes-color" args={[colors,3]}/>
          </bufferGeometry>
          <meshBasicMaterial side={DoubleSide} vertexColors toneMapped={false}/>
        </mesh>
        <OrbitControls makeDefault/>
      </Canvas>
    </div>
    <p>{heat && <>Heat to sink {heat.sinkW.toPrecision(5)} W · Heat to air {heat.airW.toPrecision(5)} W · </>}{f.elements} tetrahedra</p>
    <p className="text-xs">Undeformed analysis domain. Surface stress uses adjacent element centroids. Legend includes internal extrema.</p>
  </section>;
}
