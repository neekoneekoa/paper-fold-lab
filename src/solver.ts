export type Vec3 = [number, number, number];
export type Crease = { axis: 'x' | 'z'; at: number; moving: 1 | -1 };
export type PaperConfig = { width: number; height: number; thickness: number; crease?: Crease };
type Link = { a: number; b: number; length: number; lambda: number };
type Hinge = { a: number; b: number; c: number; d: number; compliance: number; lambda: number };

const dt = 1 / 120;
const iterations = 32;
const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [a[0]+scale*b[0], a[1]+scale*b[1], a[2]+scale*b[2]];
const dot = (a: Vec3, b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

function samples(size: number, crease?: number) {
  const limits = crease === undefined ? [0,size] : [0,crease,size];
  const values = [0];
  for (let i=1;i<limits.length;i++) {
    const start=limits[i-1], length=limits[i]-start, count=Math.ceil(length/10);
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
  private readonly bendSpans: [number, number, number][] = [];
  private readonly hinges: Hinge[] = [];
  private readonly weights: number[] = [];
  private readonly fixed = new Set<number>();
  private grip: { vertex: number; target: Vec3 } | null = null;
  private held = false;
  readonly floor: number;
  private readonly creaseContact?: { axis: 0|2; coordinate: number; moving: 1|-1; height: number; halfWidth: number; halfDepth: number };

  constructor(config: PaperConfig) {
    this.floor=config.thickness/2;
    const c=config.crease;
    const xs=samples(config.width,c?.axis==='x'?c.at:undefined);
    const zs=samples(config.height,c?.axis==='z'?c.at:undefined);
    for(const z of zs)for(const x of xs){
      const p: Vec3=[x-config.width/2,this.floor,z-config.height/2];
      this.rest.push(p);this.positions.push([...p]);this.velocities.push([0,0,0]);this.weights.push(0);
    }
    const edges=new Map<string, {a:number;b:number;opposite:number}>();
    const triangle=(a:number,b:number,c:number)=>{
      this.triangles.push(a,b,c);
      const n=cross(add(this.rest[b],this.rest[a],-1),add(this.rest[c],this.rest[a],-1));
      const mass=Math.hypot(...n)/6;
      for(const i of [a,b,c])this.weights[i]+=mass;
      for(const [u,v,w] of [[a,b,c],[b,c,a],[c,a,b]]){
        const key=u<v?`${u}:${v}`:`${v}:${u}`, previous=edges.get(key);
        if(previous){
          const creaseAxis=config.crease?.axis==='x'?0:2;
          const onCrease=config.crease && [u,v].every(i=>Math.abs(this.rest[i][creaseAxis]+(creaseAxis===0?config.width:config.height)/2-config.crease!.at)<1e-6);
          this.hinges.push({a:previous.a,b:previous.b,c:previous.opposite,d:w,
            compliance:(onCrease?0.000035:0.000000025)*Math.pow(.2/config.thickness,3),lambda:0});
        }else{
          edges.set(key,{a:u,b:v,opposite:w});
          this.links.push({a:u,b:v,length:Math.hypot(...add(this.rest[u],this.rest[v],-1)),lambda:0});
        }
      }
    };
    for(let z=0;z<zs.length-1;z++)for(let x=0;x<xs.length-1;x++){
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
      this.bendSpans.push([a,b,c]);
    };
    for(let z=0;z<zs.length;z++)for(let x=0;x<xs.length;x++){
      const i=z*xs.length+x;
      for(const gap of [2,4]){
        if(x+2*gap<xs.length)addSpan(i,i+gap,i+2*gap);
        if(z+2*gap<zs.length)addSpan(i,i+gap*xs.length,i+2*gap*xs.length);
      }
    }
    for(let i=0;i<this.weights.length;i++)this.weights[i]=1/this.weights[i];
    if(c){
      const axis=c.axis==='x'?0:2;
      const center=(axis===0?config.width:config.height)/2;
      this.creaseContact={axis,coordinate:c.at-center,moving:c.moving,height:this.floor+config.thickness,halfWidth:config.width/2,halfDepth:config.height/2};
      for(let i=0;i<this.rest.length;i++)if((this.rest[i][axis]+center-c.at)*c.moving<=1e-6)this.fixed.add(i);
    }
  }

  canGrab(vertex: number) { return !!this.positions[vertex]&&!this.fixed.has(vertex); }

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

  private contactHeight(point: Vec3) {
    const crease=this.creaseContact;
    // The pinned half is a finite, horizontal lower layer in this demo.
    const overPaper=crease && Math.abs(point[0])<=crease.halfWidth && Math.abs(point[2])<=crease.halfDepth
      && (point[crease.axis]-crease.coordinate)*crease.moving < -1e-6;
    return overPaper ? crease.height : this.floor;
  }

  get blocked() {
    if(!this.grip)return null;
    const target=this.grip.target;
    const height=this.contactHeight(target);
    return target[1]<height-1e-5 ? height>this.floor?'paper':'table' : null;
  }

  step() {
    if(this.held)return;
    const before=this.positions.map(p=>[...p] as Vec3);
    const weight=(i:number)=>this.fixed.has(i)?0:this.weights[i];
    const grip=this.grip;
    let goal: Vec3 | undefined;
    if(grip){
      const p=before[grip.vertex],delta=add(grip.target,p,-1);
      const limit=Math.min(1,6/Math.max(1e-8,Math.hypot(...delta)));
      goal=add(p,delta,limit);
    }
    for(let i=0;i<this.positions.length;i++){
      if(!weight(i))continue;
      this.velocities[i][1]-=9810*dt;
      this.positions[i]=add(this.positions[i],this.velocities[i],dt);
    }
    for(const link of this.links)link.lambda=0;
    for(const hinge of this.hinges)hinge.lambda=0;
    for(let pass=0;pass<iterations;pass++){
      if(grip&&goal)this.positions[grip.vertex]=add(this.positions[grip.vertex],add(goal,this.positions[grip.vertex],-1),.85);
      for(const link of this.links){
        const {a,b,length}=link, delta=add(this.positions[a],this.positions[b],-1), size=Math.hypot(...delta);
        const wa=weight(a),wb=weight(b),alpha=1e-9/(dt*dt);
        if(wa+wb===0||size<1e-8)continue;
        const change=(-(size-length)-alpha*link.lambda)/(wa+wb+alpha);
        link.lambda+=change;
        if(wa)this.positions[a]=add(this.positions[a],delta,wa*change/size);
        if(wb)this.positions[b]=add(this.positions[b],delta,-wb*change/size);
      }
      for(const hinge of this.hinges)this.bend(hinge,weight);
      for(const [a,b,c] of this.bendSpans){
        const wa=weight(a),wb=weight(b),wc=weight(c);
        const t=Math.hypot(...add(this.rest[b],this.rest[a],-1))/Math.hypot(...add(this.rest[c],this.rest[a],-1));
        const first=1-t, denominator=wa*first*first+wb+wc*t*t;
        if(!denominator)continue;
        const linear=add(this.positions[a],add(this.positions[c],this.positions[a],-1),t);
        const correction=add(linear,this.positions[b],-1);
        const stiffness=.3/denominator;
        if(wa)this.positions[a]=add(this.positions[a],correction,-wa*first*stiffness);
        if(wb)this.positions[b]=add(this.positions[b],correction,wb*stiffness);
        if(wc)this.positions[c]=add(this.positions[c],correction,-wc*t*stiffness);
      }
      for(let i=0;i<this.positions.length;i++){
        if(this.fixed.has(i))continue;
        const p=this.positions[i];
        p[1]=Math.max(this.contactHeight(p),p[1]);
      }
    }
    for(let i=0;i<this.positions.length;i++){
      const p=this.positions[i],velocity=add(p,before[i],-1).map(v=>v*.97/dt) as Vec3;
      if(p[1]<=this.contactHeight(p)+1e-7){velocity[0]*=.65;velocity[2]*=.65;velocity[1]=Math.max(0,velocity[1]);}
      this.velocities[i]=velocity;
    }
  }

  private bend(hinge: Hinge, weight: (i:number)=>number) {
    const {a,b,c,d}=hinge, p=this.positions[a], edge=add(this.positions[b],p,-1);
    const u=add(this.positions[c],p,-1), v=add(this.positions[d],p,-1);
    const n=cross(edge,u), m=cross(v,edge), ee=dot(edge,edge), nn=dot(n,n), mm=dot(m,m);
    if(Math.min(ee,nn,mm)<1e-10)return;
    const len=Math.sqrt(ee);
    const angle=Math.atan2(dot(edge,cross(n,m))/len,dot(n,m));
    const gc=add([0,0,0],n,-len/nn), gd=add([0,0,0],m,-len/mm);
    const sc=dot(u,edge)/ee,sd=dot(v,edge)/ee;
    const gb=add(add([0,0,0],gc,-sc),gd,-sd),ga=add(add([0,0,0],gc,sc-1),gd,sd-1);
    const gradients=[ga,gb,gc,gd], ids=[a,b,c,d], alpha=hinge.compliance/(dt*dt);
    const denominator=ids.reduce((sum,id,i)=>sum+weight(id)*dot(gradients[i],gradients[i]),alpha);
    const change=(-angle-alpha*hinge.lambda)/denominator;
    hinge.lambda+=change;
    ids.forEach((id,i)=>{const w=weight(id);if(w)this.positions[id]=add(this.positions[id],gradients[i],w*change);});
  }

  metrics() {
    const strains=this.links.map(({a,b,length})=>Math.abs(Math.hypot(...add(this.positions[a],this.positions[b],-1))/length-1)).sort((a,b)=>a-b);
    return {p95Strain:strains[Math.floor(strains.length*.95)],minHeight:Math.min(...this.positions.map(p=>p[1]))};
  }
}
