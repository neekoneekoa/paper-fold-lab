import { creaseMesh, cutMesh } from './crease-mesh.js';
import type { SimulationSettings } from './simulation-settings.ts';

export type Vec3 = [number, number, number];
export type Crease = { axis: 'x' | 'z'; at: number; moving: 1 | -1 };
export type PaperMesh = { positions: Vec3[]; triangles: number[]; creases?: [number, number][]; bendSpans?: [number, number, number][] };
export type PaperConfig = { width: number; height: number; thickness: number; crease?: Crease; mesh?: PaperMesh; floor?: number; hardness?:number; friction?:number; weight?:number; creasePressure?:number; subdivisions?:number; creaseSegment?:number[][]; cutSegments?:number[][][]; foldSegments?:{points:number[][];pressure:number}[]; holes?:{center:number[];radius:number}[]; clamps?:number[][][]; layerContact?:boolean; origin?:[number,number] };
export type PaperState = { positions: Vec3[]; velocities: Vec3[]; held: boolean; configuration?: string };

export type PaperAttachment = {
  source: PaperSolver; vertex: number; target: PaperSolver;
  vertices: number[]; weights: number[]; offset: Vec3;
};
export type PaperCollision = { a: PaperSolver; b: PaperSolver; thickness: number };
export type PaperJoint = {
  source: PaperSolver; vertex: number; target: PaperSolver;
  face: [number,number,number]; weights: Vec3; gap: number; strength: number;
};
type StepContext = { before: Vec3[]; weight: (index:number)=>number; grip: {vertex:number;target:Vec3}|null; goal?: Vec3 };
type Link = { a: number; b: number; length: number; lambda: number };
type Hinge = { a: number; b: number; c: number; d: number; compliance: number; lambda: number; restAngle: number };

const dt = 1 / 120;
const iterations = 32;
const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [a[0]+scale*b[0], a[1]+scale*b[1], a[2]+scale*b[2]];
const dot = (a: Vec3, b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

function samples(size: number, crease?: number, subdivisions?:number) {
  const limits = crease === undefined ? [0,size] : [0,crease,size];
  const values = [0];
  for (let i=1;i<limits.length;i++) {
    const start=limits[i-1], length=limits[i]-start, count=subdivisions&&crease===undefined?subdivisions:Math.ceil(length/10);
    for(let k=1;k<=count;k++)values.push(start+length*k/count);
  }
  return values;
}

/** Fixed-step XPBD paper prototype. Distances are mm, time is in seconds. */
export class PaperSolver {
  readonly triangles: number[] = [];
  readonly positions: Vec3[] = [];
  readonly rest: Vec3[] = [];
  private readonly velocities: Vec3[] = [];
  private readonly links: Link[] = [];
  private readonly bendSpans: {a:number;b:number;c:number;t:number}[] = [];
  private readonly hinges: Hinge[] = [];
  private readonly weights: number[] = [];
  private readonly fixed = new Set<number>();
  readonly pins = new Map<number, Vec3>();
  gravity: Vec3 = [0, -9810, 0];
  collisionsEnabled = true;
  projectContact?: (point: Vec3, vertex: number, finalPass?: boolean) => void;
  private grip: { vertex: number; target: Vec3 } | null = null;
  private held = false;
  readonly floor: number;
  private readonly friction: number;
  private readonly layerContact: boolean;
  private readonly configuration: string;
  readonly collisionRadius: number;
  private readonly linkedPairs = new Set<number>();
  private readonly beforeCache: Vec3[] = [];
  private readonly contactNormals: (Vec3 | undefined)[] = [];
  private readonly creaseContact?: { axis: 0|2; coordinate: number; moving: 1|-1; height: number; halfWidth: number; halfDepth: number };

  constructor(config: PaperConfig) {
    this.layerContact=config.layerContact===true;
    if((config.creaseSegment||config.cutSegments?.length||config.foldSegments?.length||config.holes?.length||config.clamps?.length)&&!config.mesh){
      const mesh=creaseMesh(config.width,config.height,config.thickness,config.subdivisions??8,config.creaseSegment);
      config={...config,mesh:config.cutSegments?.length||config.holes?.length||config.foldSegments?.length?cutMesh(mesh,config.width,config.height,config.cutSegments??[],config.holes,config.foldSegments?.map(fold=>fold.points)):mesh};
    }
    this.friction=config.friction??.35;
    this.floor=config.floor??config.thickness/2;
    this.configuration=JSON.stringify(config);
    this.collisionRadius=Math.max(.01,config.thickness/2);
    const c=config.crease;
    const xs=samples(config.width,c?.axis==='x'?c.at:undefined,config.subdivisions);
    const zs=samples(config.height,c?.axis==='z'?c.at:undefined,config.subdivisions);
    const initial=config.mesh?.positions??zs.flatMap(z=>xs.map(x=>[x-config.width/2,config.thickness/2,z-config.height/2] as Vec3));
    for(const point of initial){
      const p: Vec3=[...point];
      this.rest.push(p);this.positions.push([p[0]+(config.origin?.[0]??0),p[1],p[2]+(config.origin?.[1]??0)]);this.velocities.push([0,0,0]);this.weights.push(0);
    }
    const creaseEdges=new Set(config.mesh?.creases?.map(([a,b])=>a<b?`${a}:${b}`:`${b}:${a}`));
    const edges=new Map<string, {a:number;b:number;opposite:number}>();
    const triangle=(a:number,b:number,c:number)=>{
      this.triangles.push(a,b,c);
      const n=cross(add(this.rest[b],this.rest[a],-1),add(this.rest[c],this.rest[a],-1));
      const mass=Math.hypot(...n)/6*((config.weight??80)/80);
      for(const i of [a,b,c])this.weights[i]+=mass;
      for(const [u,v,w] of [[a,b,c],[b,c,a],[c,a,b]]){
        const key=u<v?`${u}:${v}`:`${v}:${u}`, previous=edges.get(key);
        if(previous){
          const creaseAxis=config.crease?.axis==='x'?0:2;
          const onCrease=creaseEdges.has(key) || config.crease && [u,v].every(i=>Math.abs(this.rest[i][creaseAxis]+(creaseAxis===0?config.width:config.height)/2-config.crease!.at)<1e-6);
          const pressure=onCrease?config.foldSegments?.reduce((result,fold)=>{
            const [a,b]=fold.points;
            const onFold=[u,v].every(i=>{
              const [x,,z]=this.rest[i];
              return Math.abs((b[0]-a[0])*(z+config.height/2-a[1])-(b[1]-a[1])*(x+config.width/2-a[0]))<1e-4;
            });
            return onFold?fold.pressure:result;
          },config.creasePressure??1)??config.creasePressure??1:1;
          this.hinges.push({a:previous.a,b:previous.b,c:previous.opposite,d:w,
            compliance:(onCrease?0.000035*pressure:0.000000025)*Math.pow(.2/config.thickness,3)/(config.hardness??1),lambda:0,
            restAngle:config.mesh?this.dihedral(previous.a,previous.b,previous.opposite,w):0});
        }else{
          edges.set(key,{a:u,b:v,opposite:w});
          this.links.push({a:u,b:v,length:Math.hypot(...add(this.rest[u],this.rest[v],-1)),lambda:0});
        this.linkedPairs.add(u < v ? u * 1000000 + v : v * 1000000 + u);
        }
      }
    };
    if(config.mesh){
      for(let i=0;i<config.mesh.triangles.length;i+=3)triangle(...config.mesh.triangles.slice(i,i+3) as [number,number,number]);
    }else for(let z=0;z<zs.length-1;z++)for(let x=0;x<xs.length-1;x++){
      const a=z*xs.length+x,b=a+1,c=a+xs.length,d=c+1;
      triangle(a,c,b);triangle(b,c,d);
    }
    // Longer bending spans propagate curvature across a panel without bridging a crease.
    const addSpan = (a: number, b: number, c: number) => {
      if(config.crease){
        const axis=config.crease.axis==='x'?0:2;
        const origin=config.crease.at-(axis===0?config.width:config.height)/2;
        if((this.rest[a][axis]-origin)*(this.rest[c][axis]-origin)<-1e-8)return;
      }
      this.bendSpans.push({a,b,c,t:Math.hypot(...add(this.rest[b],this.rest[a],-1))/Math.hypot(...add(this.rest[c],this.rest[a],-1))});
    };
    if(!config.mesh)for(let z=0;z<zs.length;z++)for(let x=0;x<xs.length;x++){
      const i=z*xs.length+x;
      for(const gap of [2,4]){
        if(x+2*gap<xs.length)addSpan(i,i+gap,i+2*gap);
        if(z+2*gap<zs.length)addSpan(i,i+gap*xs.length,i+2*gap*xs.length);
      }
    }
    for(const [a,b,c] of config.mesh?.bendSpans??[])addSpan(a,b,c);
    for(let i=0;i<this.weights.length;i++)this.weights[i]=1/Math.max(1e-9,this.weights[i]);
    for(const [a,b] of config.clamps??[]){
      let nearest=-1,best=Infinity,count=0;
      this.rest.forEach(([x,,z],i)=>{
        const p=[x+config.width/2,z+config.height/2];
        if(p.every((value,j)=>value>=Math.min(a[j],b[j])&&value<=Math.max(a[j],b[j]))){this.fixed.add(i);count++;}
        const distance=Math.hypot(p[0]-(a[0]+b[0])/2,p[1]-(a[1]+b[1])/2);
        if(distance<best){nearest=i;best=distance;}
      });
      if(!count&&nearest>=0)this.fixed.add(nearest);
    }
    if(c){
      const axis=c.axis==='x'?0:2;
      const center=(axis===0?config.width:config.height)/2;
      this.creaseContact={axis,coordinate:c.at-center,moving:c.moving,height:this.floor+config.thickness,halfWidth:config.width/2,halfDepth:config.height/2};
      for(let i=0;i<this.rest.length;i++)if((this.rest[i][axis]+center-c.at)*c.moving<=1e-6)this.fixed.add(i);
    }
  }

  packFrame() {
    const frame=new Float64Array(this.positions.length*6);
    this.positions.forEach((p,i)=>{
      frame.set(p,i*6);
      frame.set(this.velocities[i],i*6+3);
    });
    return frame;
  }

  applyFrame(frame: Float64Array) {
    if(frame.length!==this.positions.length*6)return false;
    for(let i=0;i<this.positions.length;i++)for(let axis=0;axis<3;axis++){
      this.positions[i][axis]=frame[i*6+axis];
      this.velocities[i][axis]=frame[i*6+3+axis];
    }
    return true;
  }

  getState(): PaperState {
    return {positions:this.positions.map(p=>[...p]),velocities:this.velocities.map(v=>[...v]),held:this.held,configuration:this.configuration};
  }

  restoreState(state: PaperState) {
    if(state.configuration!==undefined&&state.configuration!==this.configuration)return false;
    if(!Array.isArray(state.positions)||!Array.isArray(state.velocities))return false;
    if(state.positions.length!==this.positions.length || state.velocities.length!==this.positions.length)return false;
    if([...state.positions,...state.velocities].some(p=>!Array.isArray(p)||p.length!==3||p.some(v=>!Number.isFinite(v))))return false;
    state.positions.forEach((p,i)=>{this.positions[i]=[...p];this.velocities[i]=[...state.velocities[i]];});
    this.held=state.held;
    return true;
  }

  private dihedral(a:number,b:number,c:number,d:number) {
    const edge=add(this.rest[b],this.rest[a],-1);
    const n=cross(edge,add(this.rest[c],this.rest[a],-1));
    const m=cross(add(this.rest[d],this.rest[a],-1),edge);
    return Math.atan2(dot(edge,cross(n,m))/Math.max(1e-12,Math.hypot(...edge)),dot(n,m));
  }

  get clearance(){return this.collisionRadius*2;}

  get isHeld(){return this.held;}

  canGrab(vertex: number) { return !!this.positions[vertex]&&!this.fixed.has(vertex)&&!this.pins.has(vertex); }

  grab(vertex: number, target: Vec3) {
    if(!this.canGrab(vertex))return;
    this.held=false;
    this.grip={vertex,target};
  }

  move(target: Vec3) { if(this.grip)this.grip.target=target; }

  release(keep: boolean) {
    this.grip=null;this.held=keep;
    if(keep)for(const v of this.velocities)v.fill(0);
  }

  setSimulationSettings(settings: SimulationSettings) {
    this.gravity[1] = settings.gravityEnabled ? -settings.gravity * 1000 : 0;
    this.collisionsEnabled = settings.collisions;
  }

  private contactHeight(point: Vec3) {
    const crease=this.creaseContact;
    // The pinned half is a finite, horizontal lower layer in this demo.
    const overPaper=crease && Math.abs(point[0])<=crease.halfWidth && Math.abs(point[2])<=crease.halfDepth
      && (point[crease.axis]-crease.coordinate)*crease.moving < -1e-6;
    return overPaper ? crease.height : this.floor;
  }

  get blocked() {
    if(!this.grip||!this.collisionsEnabled)return null;
    const target=this.grip.target;
    const height=this.contactHeight(target);
    return target[1]<height-1e-5 ? height>this.floor?'paper':'table' : null;
  }

  step() { PaperSolver.stepAll([this]); }

  /** Interleave all bodies and glue constraints before updating velocities. */
  static stepAll(solvers: PaperSolver[], attachments: PaperAttachment[] = [], collisions: PaperCollision[] = [], joints: PaperJoint[] = [], layerPairs: PaperCollision[] = []) {
    const contexts=solvers.map(solver=>{
      solver.contactNormals.length=0;
      return solver.beginStep();
    });
    const active=solvers.flatMap((solver,i)=>contexts[i]?[{solver,context:contexts[i]!}]:[]);
    const movingJoints=joints.filter(({source,target})=>!source.held||!target.held);
    for(let pass=0;pass<iterations;pass++){
      for(const {solver,context} of active)solver.solvePass(context);
      for(const attachment of attachments)PaperSolver.solveAttachment(attachment);
      for(const joint of movingJoints)PaperSolver.solveJoint(joint);
    }
    for(const {solver,context} of active)if(solver.collisionsEnabled){
      solver.selfCollide();
      if(solver.layerContact)solver.separateLayers(context.before);
    }
    if(active.length&&layerPairs.length){
      const previous=new Map(active.map(({solver,context})=>[solver,context.before]));
      for(const {a,b,thickness} of layerPairs)if(a.collisionsEnabled&&b.collisionsEnabled&&(previous.has(a)||previous.has(b))){
        a.separateLayers(previous.get(a)??a.positions,b,previous.get(b)??b.positions,thickness);
        b.separateLayers(previous.get(b)??b.positions,a,previous.get(a)??a.positions,thickness);
      }
    }
    if(active.length)PaperSolver.collide(collisions.filter(({a,b})=>a.collisionsEnabled&&b.collisionsEnabled));
    for(const joint of movingJoints)PaperSolver.solveJoint(joint);
    for(const {solver,context} of active){
      // Attachments and other contacts can move a particle after the last solver pass.
      if(solver.collisionsEnabled&&solver.projectContact)solver.positions.forEach((point,index)=>{
        if(context.weight(index))solver.projectSurface(point,index,true);
      });
      solver.endStep(context);
    }
  }

  static collide(collisions: PaperCollision[]) {
    for(const {a,b,thickness} of collisions){
      const cellSize=Math.max(thickness,1e-6);
      const cells=new Map<string,{solver:PaperSolver;index:number;id:number}[]>();
      const addParticles=(solver:PaperSolver,offset:number)=>solver.positions.forEach((point,index)=>{
        const key=`${Math.floor(point[0]/cellSize)},${Math.floor(point[1]/cellSize)},${Math.floor(point[2]/cellSize)}`;
        const bucket=cells.get(key)??[];
        bucket.push({solver,index,id:offset+index});cells.set(key,bucket);
      });
      addParticles(a,0);addParticles(b,a.positions.length);
      for(const entries of cells.values())for(const entry of entries){
        const point=entry.solver.positions[entry.index];
        const cx=Math.floor(point[0]/cellSize),cy=Math.floor(point[1]/cellSize),cz=Math.floor(point[2]/cellSize);
        for(let x=cx-1;x<=cx+1;x++)for(let y=cy-1;y<=cy+1;y++)for(let z=cz-1;z<=cz+1;z++){
          const neighbors=cells.get(`${x},${y},${z}`)??[];
          for(const other of neighbors){
            if(entry.id>=other.id||entry.solver===other.solver)continue;
            const pa=entry.solver.positions[entry.index],pb=other.solver.positions[other.index];
            const dx=pa[0]-pb[0],dy=pa[1]-pb[1],dz=pa[2]-pb[2];
            const squared=dx*dx+dy*dy+dz*dz;
            if(squared>=thickness*thickness)continue;
            const distance=Math.sqrt(squared),wa=entry.solver.inverseMass(entry.index),wb=other.solver.inverseMass(other.index);
            if(wa+wb===0)continue;
            const correction=(thickness-distance)/(wa+wb);
            const nx=distance?dx/distance:0,ny=distance?dy/distance:1,nz=distance?dz/distance:0;
            pa[0]+=nx*correction*wa;pa[1]+=ny*correction*wa;pa[2]+=nz*correction*wa;
            pb[0]-=nx*correction*wb;pb[1]-=ny*correction*wb;pb[2]-=nz*correction*wb;
          }
        }
      }
    }
  }

  private inverseMass(index:number) {
    return this.held||this.fixed.has(index)||this.pins.has(index)?0:this.weights[index];
  }

  private static solveJoint({source,vertex,target,face,weights,gap,strength}:PaperJoint) {
    const [a,b,c]=face.map(id=>target.positions[id]);
    const normal=cross(add(b,a,-1),add(c,a,-1));
    const length=Math.hypot(...normal);
    if(length<1e-8)return;
    const goal:Vec3=[0,0,0];
    const mass=source.inverseMass(vertex);
    const targetMass=face.map(id=>target.inverseMass(id));
    const total=targetMass.reduce((sum,w,i)=>sum+w*weights[i]**2,mass);
    if(total<1e-12)return;
    for(let axis=0;axis<3;axis++)goal[axis]=a[axis]*weights[0]+b[axis]*weights[1]+c[axis]*weights[2]+gap*normal[axis]/length;
    const correction=add(goal,source.positions[vertex],-1);
    source.positions[vertex]=add(source.positions[vertex],correction,strength*mass/total);
    face.forEach((id,i)=>target.positions[id]=add(target.positions[id],correction,-strength*targetMass[i]*weights[i]/total));
  }

  private static solveAttachment(attachment: PaperAttachment) {
    const {source,vertex,target,vertices,weights,offset}=attachment;
    const goal: Vec3=[...offset];
    let denominator=source.inverseMass(vertex);
    vertices.forEach((id,i)=>{
      for(let axis=0;axis<3;axis++)goal[axis]+=target.positions[id][axis]*weights[i];
      denominator+=target.inverseMass(id)*weights[i]*weights[i];
    });
    if(denominator<1e-12)return;
    const correction=add(goal,source.positions[vertex],-1);
    source.positions[vertex]=add(source.positions[vertex],correction,source.inverseMass(vertex)/denominator);
    vertices.forEach((id,i)=>{
      target.positions[id]=add(target.positions[id],correction,-target.inverseMass(id)*weights[i]/denominator);
    });
  }

  private beginStep(): StepContext | undefined {
    if(this.held)return;
    if(this.pins.size===this.positions.length){
      for(const [i,target] of this.pins){this.positions[i]=[...target];this.velocities[i]=[0,0,0];}
      return;
    }
    while(this.beforeCache.length<this.positions.length)this.beforeCache.push([0,0,0]);
    const before=this.beforeCache.slice(0,this.positions.length);
    this.positions.forEach((point,index)=>{before[index][0]=point[0];before[index][1]=point[1];before[index][2]=point[2];});
    const weight=(i:number)=>(this.fixed.has(i)||this.pins.has(i))?0:this.weights[i];
    for(const [i,target] of this.pins)this.positions[i]=[...target];
    const grip=this.grip;
    let goal: Vec3 | undefined;
    if(grip){
      const p=before[grip.vertex],delta=add(grip.target,p,-1);
      const limit=Math.min(1,6/Math.max(1e-8,Math.hypot(...delta)));
      goal=add(p,delta,limit);
    }
    for(let i=0;i<this.positions.length;i++){
      if(!weight(i))continue;
      for(let axis=0;axis<3;axis++)this.velocities[i][axis]+=this.gravity[axis]*dt;
      this.positions[i]=add(this.positions[i],this.velocities[i],dt);
    }
    for(const link of this.links)link.lambda=0;
    for(const hinge of this.hinges)hinge.lambda=0;
    return {before,weight,grip,goal};
  }

  private solvePass({weight,grip,goal}: StepContext) {
    if(grip&&goal)this.positions[grip.vertex]=add(this.positions[grip.vertex],add(goal,this.positions[grip.vertex],-1),.85);
    for(const link of this.links){
      const {a,b,length}=link,pa=this.positions[a],pb=this.positions[b];
      const dx=pa[0]-pb[0],dy=pa[1]-pb[1],dz=pa[2]-pb[2];
      const size=Math.hypot(dx,dy,dz),wa=weight(a),wb=weight(b),alpha=1e-9/(dt*dt);
      if(wa+wb===0||size<1e-8)continue;
      const change=(-(size-length)-alpha*link.lambda)/(wa+wb+alpha);
      link.lambda+=change;
      const sa=wa*change/size,sb=wb*change/size;
      if(wa){pa[0]+=dx*sa;pa[1]+=dy*sa;pa[2]+=dz*sa;}
      if(wb){pb[0]-=dx*sb;pb[1]-=dy*sb;pb[2]-=dz*sb;}
    }
    for(const hinge of this.hinges)this.bend(hinge,weight);
    for(const {a,b,c,t} of this.bendSpans){
      const wa=weight(a),wb=weight(b),wc=weight(c),first=1-t;
      const denominator=wa*first*first+wb+wc*t*t;
      if(!denominator)continue;
      const pa=this.positions[a],pb=this.positions[b],pc=this.positions[c];
      const strength=.3/denominator;
      for(let axis=0;axis<3;axis++){
        const correction=(pa[axis]*first+pc[axis]*t-pb[axis])*strength;
        if(wa)pa[axis]-=correction*wa*first;
        if(wb)pb[axis]+=correction*wb;
        if(wc)pc[axis]-=correction*wc*t;
      }
    }
    if(!this.collisionsEnabled)return;
    for(let i=0;i<this.positions.length;i++){
      if(!weight(i))continue;
      const p=this.positions[i];
      this.projectSurface(p,i);
    }
  }

  private projectSurface(point: Vec3,index: number,finalPass=false) {
    const [x,y,z]=point;
    point[1]=Math.max(this.contactHeight(point),y);
    this.projectContact?.(point,index,finalPass);
    const delta: Vec3=[point[0]-x,point[1]-y,point[2]-z];
    const length=Math.hypot(...delta);
    if(length>1e-8)this.contactNormals[index]=[delta[0]/length,delta[1]/length,delta[2]/length];
  }

  private separateLayers(before:Vec3[],other=this,otherBefore=before,clearance=this.clearance) {
    const cell=10;
    const target=other.positions;
    const buckets=new Map<string,number[]>();
    const positions=this.positions;
    for(let i=0;i<other.triangles.length;i+=3){
      const ids=other.triangles.slice(i,i+3);
      const points=ids.flatMap(id=>[otherBefore[id],target[id]]);
      const limits=[0,2].map(axis=>points.reduce(([min,max],p)=>[Math.min(min,p[axis]),Math.max(max,p[axis])],[Infinity,-Infinity]));
      for(let x=Math.floor(limits[0][0]/cell);x<=Math.floor(limits[0][1]/cell);x++){
        for(let z=Math.floor(limits[1][0]/cell);z<=Math.floor(limits[1][1]/cell);z++){
          const key=x+':'+z;
          let bucket=buckets.get(key);
          if(!bucket){bucket=[];buckets.set(key,bucket);}
          bucket.push(i);
        }
      }
    }
    const barycentric=(p:Vec3,a:Vec3,b:Vec3,c:Vec3)=>{
      const ux=b[0]-a[0],uz=b[2]-a[2],vx=c[0]-a[0],vz=c[2]-a[2];
      const det=ux*vz-uz*vx;
      if(Math.abs(det)<1e-6)return;
      const x=p[0]-a[0],z=p[2]-a[2];
      const u=(x*vz-z*vx)/det,v=(ux*z-uz*x)/det;
      if(u<-.001||v<-.001||u+v>1.001)return;
      return [1-u-v,u,v];
    };
    for(let id=0;id<positions.length;id++){
      const p=positions[id],previous=before[id];
      const bucket=buckets.get(Math.floor(p[0]/cell)+':'+Math.floor(p[2]/cell));
      if(!bucket)continue;
      for(const index of bucket){
        const ids=other.triangles.slice(index,index+3);
        if(other===this&&ids.some(vertex=>vertex===id||this.linkedPairs.has(Math.min(id,vertex)*1000000+Math.max(id,vertex))))continue;
        const [a,b,c]=ids.map(i=>target[i]);
        const weights=barycentric(p,a,b,c);
        if(!weights)continue;
        const [pa,pb,pc]=ids.map(i=>otherBefore[i]);
        const oldWeights=barycentric(previous,pa,pb,pc);
        if(!oldWeights)continue;
        const oldGap=previous[1]-oldWeights[0]*pa[1]-oldWeights[1]*pb[1]-oldWeights[2]*pc[1];
        if(Math.abs(oldGap)<1e-5)continue;
        const sign=Math.sign(oldGap);
        const gap=(p[1]-weights[0]*a[1]-weights[1]*b[1]-weights[2]*c[1])*sign;
        if(gap>=clearance)continue;
        const points=[p,a,b,c],factors=[1,-weights[0],-weights[1],-weights[2]];
        const inv=[this.inverseMass(id),...ids.map(i=>other.inverseMass(i))];
        const total=inv.reduce((sum,w,i)=>sum+w*factors[i]**2,0);
        if(!total)continue;
        const correction=(clearance-gap)*sign/total;
        points.forEach((point,i)=>point[1]=Math.max(i===0?this.floor:other.floor,point[1]+correction*factors[i]*inv[i]));
        // A lower layer against the desk cannot absorb a downward correction.
        const remaining=clearance-sign*(p[1]-weights[0]*a[1]-weights[1]*b[1]-weights[2]*c[1]);
        if(remaining>0&&sign>0&&inv[0])p[1]+=remaining;
      }
    }
  }

  private selfCollide() {
    for(let i=0;i<this.positions.length;i++)for(let j=i+1;j<this.positions.length;j++){
      if(this.linkedPairs.has(i * 1000000 + j))continue;
      const pa=this.positions[i],pb=this.positions[j];
      const dx=pa[0]-pb[0],dy=pa[1]-pb[1],dz=pa[2]-pb[2];
      const distance=Math.hypot(dx,dy,dz);
      if(distance>=this.collisionRadius*2)continue;
      const wa=this.inverseMass(i),wb=this.inverseMass(j);
      if(wa+wb===0)continue;
      const safeDistance=distance||1e-6,correction=(this.collisionRadius*2-safeDistance)/(wa+wb);
      pa[0]+=dx/safeDistance*correction*wa;pa[1]+=dy/safeDistance*correction*wa;pa[2]+=dz/safeDistance*correction*wa;
      pb[0]-=dx/safeDistance*correction*wb;pb[1]-=dy/safeDistance*correction*wb;pb[2]-=dz/safeDistance*correction*wb;
    }
  }

  private endStep({before}: StepContext) {
    for(let i=0;i<this.positions.length;i++){
      const p=this.positions[i],velocity=add(p,before[i],-1).map(v=>v*.97/dt) as Vec3;
      const normal=this.contactNormals[i];
      if(normal){
        const speed=dot(velocity,normal);
        for(let axis=0;axis<3;axis++){
          const tangent=velocity[axis]-normal[axis]*speed;
          velocity[axis]=tangent*(1-this.friction)+normal[axis]*Math.max(0,speed);
        }
      }
      this.velocities[i]=velocity;
    }
  }

  private bend(hinge: Hinge, weight: (i:number)=>number) {
    const {a,b,c,d}=hinge;
    const pa=this.positions[a],pb=this.positions[b],pc=this.positions[c],pd=this.positions[d];
    const ex=pb[0]-pa[0],ey=pb[1]-pa[1],ez=pb[2]-pa[2];
    const ux=pc[0]-pa[0],uy=pc[1]-pa[1],uz=pc[2]-pa[2];
    const vx=pd[0]-pa[0],vy=pd[1]-pa[1],vz=pd[2]-pa[2];
    const nx=ey*uz-ez*uy,ny=ez*ux-ex*uz,nz=ex*uy-ey*ux;
    const mx=vy*ez-vz*ey,my=vz*ex-vx*ez,mz=vx*ey-vy*ex;
    const ee=ex*ex+ey*ey+ez*ez,nn=nx*nx+ny*ny+nz*nz,mm=mx*mx+my*my+mz*mz;
    if(Math.min(ee,nn,mm)<1e-10)return;
    const len=Math.sqrt(ee);
    const angle=Math.atan2((ex*(ny*mz-nz*my)+ey*(nz*mx-nx*mz)+ez*(nx*my-ny*mx))/len,nx*mx+ny*my+nz*mz);
    const cx=-len/nn*nx,cy=-len/nn*ny,cz=-len/nn*nz;
    const dx=-len/mm*mx,dy=-len/mm*my,dz=-len/mm*mz;
    const sc=(ux*ex+uy*ey+uz*ez)/ee,sd=(vx*ex+vy*ey+vz*ez)/ee;
    const bx=-cx*sc-dx*sd,by=-cy*sc-dy*sd,bz=-cz*sc-dz*sd;
    const ax=cx*(sc-1)+dx*(sd-1),ay=cy*(sc-1)+dy*(sd-1),az=cz*(sc-1)+dz*(sd-1);
    const wa=weight(a),wb=weight(b),wc=weight(c),wd=weight(d),alpha=hinge.compliance/(dt*dt);
    const denominator=alpha+wa*(ax*ax+ay*ay+az*az)+wb*(bx*bx+by*by+bz*bz)+wc*(cx*cx+cy*cy+cz*cz)+wd*(dx*dx+dy*dy+dz*dz);
    const error=Math.atan2(Math.sin(angle-hinge.restAngle),Math.cos(angle-hinge.restAngle));
    const change=(-error-alpha*hinge.lambda)/denominator;
    hinge.lambda+=change;
    if(wa){pa[0]+=ax*wa*change;pa[1]+=ay*wa*change;pa[2]+=az*wa*change;}
    if(wb){pb[0]+=bx*wb*change;pb[1]+=by*wb*change;pb[2]+=bz*wb*change;}
    if(wc){pc[0]+=cx*wc*change;pc[1]+=cy*wc*change;pc[2]+=cz*wc*change;}
    if(wd){pd[0]+=dx*wd*change;pd[1]+=dy*wd*change;pd[2]+=dz*wd*change;}
  }

  metrics() {
    const strains=this.links.map(({a,b,length})=>Math.abs(Math.hypot(...add(this.positions[a],this.positions[b],-1))/length-1)).sort((a,b)=>a-b);
    return {p95Strain:strains[Math.floor(strains.length*.95)],minHeight:Math.min(...this.positions.map(p=>p[1]))};
  }
}
