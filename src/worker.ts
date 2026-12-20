import { PaperSolver } from './solver.ts';
import type { PaperConfig, Vec3 } from './solver.ts';

export type PaperCommand =
  | {type:'start';config:PaperConfig}
  | {type:'grab';vertex:number;target:Vec3}
  | {type:'move';target:Vec3}
  | {type:'release';keep:boolean}
  | {type:'cancel'};

let solver: PaperSolver | undefined;
let snapshot: Vec3[] | undefined;
let last=performance.now();
let carry=0;

self.onmessage=({data}:MessageEvent<PaperCommand>)=>{
  switch(data.type){
    case 'start':
      solver=new PaperSolver(data.config);snapshot=undefined;
      self.postMessage({type:'mesh',indices:solver.triangles,positions:solver.positions.flat()});
      break;
    case 'grab':
      if(solver?.canGrab(data.vertex)){
        snapshot=structuredClone(solver.positions);
        solver.grab(data.vertex,data.target);
      }
      break;
    case 'move': solver?.move(data.target);break;
    case 'release': solver?.release(data.keep);snapshot=undefined;break;
    case 'cancel':
      if(solver&&snapshot){
        solver.positions.splice(0,solver.positions.length,...snapshot);
        solver.release(true);snapshot=undefined;
      }
      break;
  }
};

setInterval(()=>{
  const now=performance.now();
  carry=Math.min(carry+now-last,32);
  last=now;
  if(!solver)return;
  const start=performance.now();
  let steps=0;
  while(carry>=1000/120){
    solver.step();carry-=1000/120;steps++;
  }
  if(!steps)return;
  const positions=new Float32Array(solver.positions.flat());
  self.postMessage({type:'frame',positions,blocked:solver.blocked,solveMs:performance.now()-start},{transfer:[positions.buffer]});
},1000/60);
