export type Revision = {
  id:string; project:string; created:number; parent?:string;
  inputs:Record<string,string>;
};
export type Snapshot = { step:Uint8Array; zip:Uint8Array };

function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("open3dbuilds-engineering",1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore("metadata",{keyPath:"id"}).createIndex("project","project");
      req.result.createObjectStore("snapshots");
    };
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
}

async function transaction<T>(mode:IDBTransactionMode, action:(tx:IDBTransaction)=>IDBRequest<T>):Promise<T>{
  const db=await openHistory();
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(["metadata","snapshots"],mode);
      tx.onabort=()=>reject(tx.error);
      try {
        const request=action(tx);
        tx.oncomplete=()=>resolve(request.result);
      } catch(e) { tx.abort(); reject(e); }
    });
  } finally { db.close(); }
}

export async function listRevisions(project:string):Promise<Revision[]>{
  const rows=await transaction("readonly",tx=>tx.objectStore("metadata").index("project").getAll(project));
  return rows.sort((a,b)=>b.created-a.created);
}

export async function appendRevision(project:string,inputs:Revision["inputs"],snapshot:Snapshot,parent?:string){
  const revision:Revision={id:crypto.randomUUID(),project,created:Date.now(),inputs,parent};
  await transaction("readwrite",tx=>{
    tx.objectStore("snapshots").add(snapshot,revision.id);
    return tx.objectStore("metadata").add(revision);
  });
  return revision;
}

export async function readRevision(id:string):Promise<Snapshot>{
  const data=await transaction("readonly",tx=>tx.objectStore("snapshots").get(id));
  if(!data) throw new Error("Missing local snapshot");
  return data;
}
