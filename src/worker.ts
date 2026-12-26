import { PaperSolver } from './solver.ts';
import type { PaperConfig, PaperState, Vec3 } from './solver.ts';
import { normalizeSimulationSettings, type SimulationSettings } from './simulation-settings.ts';
import { bindStaple, createStaple, meshKey, type PaperBody, type PaperFace, type Staple } from './staples.ts';

export type PaperCommand =
  | {type:'start';id:string;config:PaperConfig;state?:(PaperState & {mesh?:string})}
  | {type:'remove';id:string}
  | {type:'settings';settings:SimulationSettings}
  | {type:'staples';staples:Staple[]}
  | {type:'staple';faces:[PaperFace,PaperFace]}
  | {type:'grab';id:string;vertex:number;target:Vec3}
  | {type:'move';target:Vec3}
  | {type:'release';keep:boolean}
  | {type:'cancel'};

const bodies=new Map<string,PaperBody>();
let grabbed: PaperSolver | undefined;
let snapshot: Map<PaperSolver,PaperState> | undefined;
let staples:Staple[]=[];
let joints:ReturnType<typeof bindStaple>=[];
let last=performance.now();
let carry=0;
let settings=normalizeSimulationSettings();
let dirty=false;

function connectedSheets(solver:PaperSolver){
  const linked=new Set([solver]);
  let count=0;
  while(count!==linked.size){
    count=linked.size;
    for(const joint of joints)if(linked.has(joint.source)||linked.has(joint.target)){
      linked.add(joint.source);linked.add(joint.target);
    }
  }
  return linked;
}

function bindJoints(){joints=staples.flatMap(staple=>bindStaple(bodies,staple));}

self.onmessage=({data}:MessageEvent<PaperCommand>)=>{
  switch(data.type){
    case 'start': {
      const solver=new PaperSolver(data.config);
      solver.setSimulationSettings(settings);
      const mesh=meshKey(solver);
      if(data.state?.mesh!==mesh||!solver.restoreState(data.state))solver.release(true);
      bodies.set(data.id,{solver,mesh});
      bindJoints();
      last=performance.now();carry=0;dirty=true;
      self.postMessage({type:'mesh',id:data.id,mesh,indices:solver.triangles,rest:solver.rest.flat(),positions:solver.positions.flat(),held:solver.isHeld});
      break;
    }
    case 'remove': {
      const body=bodies.get(data.id);
      if(!body)break;
      snapshot?.delete(body.solver);
      if(grabbed===body.solver)grabbed=undefined;
      bodies.delete(data.id);
      bindJoints();
      dirty=true;
      break;
    }
    case 'settings':
      settings=data.settings;
      for(const {solver} of bodies.values())solver.setSimulationSettings(settings);
      carry=0;last=performance.now();dirty=true;
      break;
    case 'staples':
      staples=data.staples;
      bindJoints();
      break;
    case 'staple': {
      const staple=createStaple(bodies,data.faces);
      self.postMessage({type:'stapled',staple});
      break;
    }
    case 'grab': {
      const solver=bodies.get(data.id)?.solver;
      if(!solver?.canGrab(data.vertex))break;
      grabbed=solver;
      snapshot=new Map([...bodies.values()].map(({solver})=>[solver,solver.getState()]));
      // Wake every sheet connected to the active grab, including chains of staples.
      for(const body of connectedSheets(solver))body.release(false);
      solver.grab(data.vertex,data.target);
      break;
    }
    case 'move': grabbed?.move(data.target);break;
    case 'release':
      if(grabbed)for(const body of connectedSheets(grabbed))body.release(data.keep);
      grabbed=undefined;snapshot=undefined;dirty=true;
      break;
    case 'cancel':
      for(const [solver,state] of snapshot??[]){solver.release(false);solver.restoreState(state);}
      grabbed=undefined;snapshot=undefined;dirty=true;
      break;
  }
};

setInterval(()=>{
  const now=performance.now();
  carry=settings.enabled?Math.min(carry+now-last,32):0;
  last=now;
  if(!bodies.size)return;
  const start=performance.now();
  const solvers=[...bodies.values()].map(({solver})=>solver);
  const pairs=solvers.flatMap((a,i)=>solvers.slice(i+1).map(b=>({a,b,thickness:a.clearance/2+b.clearance/2})));
  let steps=0;
  if(solvers.every(solver=>solver.isHeld))carry=0;
  while(carry>=1000/120){
    PaperSolver.stepAll(solvers,[],[],joints,pairs);
    carry-=1000/120;steps++;
  }
  if(!steps&&!dirty)return;
  dirty=false;
  const papers=[...bodies].map(([id,{solver,mesh}])=>({id,mesh,positions:new Float32Array(solver.positions.flat()),held:solver.isHeld}));
  self.postMessage({type:'frame',papers,blocked:grabbed?.blocked??null,solveMs:performance.now()-start},{transfer:papers.map(p=>p.positions.buffer)});
},1000/60);
