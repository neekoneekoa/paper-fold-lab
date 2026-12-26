import type { PaperJoint, PaperSolver, Vec3 } from './solver.ts';

export type PaperFace = {id:string; mesh:string; index:number; weights:Vec3; uv:[number,number]};
export type Staple = {faces:[PaperFace,PaperFace]; joints:{side:0|1;vertex:number;weights:Vec3;gap:number;strength:number}[]};
export const stapleReach=12;

export function meshKey(solver:PaperSolver){
  let hash=2166136261;
  for(const char of JSON.stringify([solver.rest,solver.triangles])){
    hash=Math.imul(hash^char.charCodeAt(0),16777619);
  }
  return (hash>>>0).toString(36);
}

export function readStaple(value:unknown):Staple|undefined{
  const data=value as Staple|undefined;
  const vector=(v:unknown)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<100);
  if(!data||!Array.isArray(data.faces)||data.faces.length!==2||!data.faces.every(face=>face&&
    typeof face.id==='string'&&typeof face.mesh==='string'&&Number.isSafeInteger(face.index)&&face.index>=0&&vector(face.weights)&&Array.isArray(face.uv)&&face.uv.length===2&&face.uv.every(Number.isFinite))||
    !Array.isArray(data.joints)||!data.joints.length||data.joints.length>150||!data.joints.every(joint=>joint&&
      (joint.side===0||joint.side===1)&&Number.isSafeInteger(joint.vertex)&&joint.vertex>=0&&
      vector(joint.weights)&&Number.isFinite(joint.gap)&&Math.abs(joint.gap)<=stapleReach&&
      joint.strength>0&&joint.strength<=1))return;
  return {faces:data.faces,joints:data.joints};
}

const minus=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const weighted=(points:Vec3[],weights:Vec3)=>points[0].map((_,i)=>points.reduce((sum,p,j)=>sum+p[i]*weights[j],0)) as Vec3;

export type PaperBody={solver:PaperSolver;mesh:string};
function resolveFace(bodies:Map<string,PaperBody>,face:PaperFace){
  const body=bodies.get(face.id);
  if(!body||body.mesh!==face.mesh)return;
  const ids=body.solver.triangles.slice(face.index*3,face.index*3+3) as Vec3;
  if(ids.length!==3)return;
  const rest=weighted(ids.map(id=>body.solver.rest[id]),face.weights);
  const position=weighted(ids.map(id=>body.solver.positions[id]),face.weights);
  return {...body,ids,rest,position};
}

export function createStaple(bodies:Map<string,PaperBody>,faces:Staple['faces']):Staple|undefined{
  const a=resolveFace(bodies,faces[0]),b=resolveFace(bodies,faces[1]);
  if(!a||!b||Math.hypot(...minus(a.position,b.position))>stapleReach)return;
  if(a.solver===b.solver){
    if(a.ids.some(id=>b.ids.includes(id)))return;
    const materialDistance=Math.hypot(...minus(a.rest,b.rest));
    const physicalDistance=Math.hypot(...minus(a.position,b.position));
    if(physicalDistance+1>=materialDistance){
      // Nearby points on the same flat, connected patch are not separate layers.
      const triangles=a.solver.triangles;
      const visited=new Set(a.ids);
      let changed=true;
      while(changed&&!b.ids.some(id=>visited.has(id))){
        changed=false;
        for(let i=0;i<triangles.length;i+=3){
          const ids=triangles.slice(i,i+3);
          if(!ids.some(id=>visited.has(id)))continue;
          for(const id of ids)if(!visited.has(id)){visited.add(id);changed=true;}
        }
      }
      if(b.ids.some(id=>visited.has(id)))return;
    }
  }
  const joints:Staple['joints']=[];
  for(const side of [0,1] as const){
    const [source,target]=side===0?[a,b]:[b,a];
    const [p,q,r]=target.ids.map(id=>target.solver.positions[id]);
    const u=minus(q,p),v=minus(r,p);
    const normal=cross(u,v),length=Math.hypot(...normal);
    if(length<1e-8)return;
    const uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),det=uu*vv-uv*uv;
    const candidates=new Set<number>(source.ids);
    // Expand only along this patch. Duplicated cut vertices have no shared edge.
    const limit=Math.max(stapleReach,...source.ids.map(id=>Math.hypot(...minus(source.solver.rest[id],source.rest))) );
    const triangles=source.solver.triangles;
    let expanded=true;
    while(expanded){
      expanded=false;
      for(let i=0;i<triangles.length;i+=3){
        const ids=triangles.slice(i,i+3);
        if(!ids.some(id=>candidates.has(id)))continue;
        for(const id of ids)if(!candidates.has(id)&&Math.hypot(...minus(source.solver.rest[id],source.rest))<limit){
          candidates.add(id);expanded=true;
        }
      }
    }
    for(const vertex of candidates){
      if(source.solver===target.solver&&(target.ids.includes(vertex)||
        (!source.ids.includes(vertex)&&Math.hypot(...minus(source.solver.rest[vertex],target.rest))<=Math.hypot(...minus(source.solver.rest[vertex],source.rest)))))continue;
      const delta=minus(source.solver.positions[vertex],p);
      const gap=dot(delta,normal)/length;
      const x=dot(delta,u),y=dot(delta,v);
      const w1=(x*vv-y*uv)/det,w2=(y*uu-x*uv)/det;
      const weights:Vec3=[1-w1-w2,w1,w2];
      if(weights.some(w=>Math.abs(w)>=100)||Math.abs(gap)>stapleReach)continue;
      const distance=Math.hypot(...minus(source.solver.rest[vertex],source.rest));
      const strength=Math.max(source.ids.includes(vertex) ? .35 : 0,1-distance/limit);
      if(strength>0)joints.push({side,vertex,weights,gap,strength});
    }
  }
  return readStaple({faces,joints});
}

export function bindStaple(bodies:Map<string,PaperBody>,staple:Staple):PaperJoint[]{
  const faces=staple.faces.map(face=>resolveFace(bodies,face));
  if(!faces[0]||!faces[1])return [];
  return staple.joints.flatMap(({side,vertex,weights,gap,strength})=>{
    const source=faces[side]!.solver,target=faces[1-side]!;
    if(!source.positions[vertex]||source===target.solver&&target.ids.includes(vertex))return [];
    return [{source,vertex,target:target.solver,face:target.ids,weights,gap,strength}];
  });
}
