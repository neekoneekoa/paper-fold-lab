import test from 'node:test';
import assert from 'node:assert/strict';
import { PaperSolver } from '../src/solver.ts';
import { bindStaple, createStaple, meshKey, readStaple } from '../src/staples.ts';
import type { PaperFace } from '../src/staples.ts';

const config={width:40,height:40,thickness:.1,subdivisions:4};
function body(solver:PaperSolver){return {solver,mesh:meshKey(solver)};}
function face(id:string,solver:PaperSolver,index:number):PaperFace{
  return {id,index,mesh:meshKey(solver),weights:[.3,.3,.4],uv:[.5,.5]};
}

test('independent sheets keep their relative staple position when one is lifted',()=>{
  const a=new PaperSolver(config),b=new PaperSolver(config);
  for(const p of b.positions)p[1]+=.15;
  const bodies=new Map([['a',body(a)],['b',body(b)]]);
  const staple=createStaple(bodies,[face('a',a,10),face('b',b,10)]);
  assert.ok(staple);
  const loaded=readStaple(JSON.parse(JSON.stringify(staple)))!;
  const joints=bindStaple(bodies,loaded);
  assert.ok(joints.length>=6);
  assert.ok(new Set(joints.map(joint=>joint.strength)).size>1);
  a.grab(a.triangles[30],[a.positions[a.triangles[30]][0],10,a.positions[a.triangles[30]][2]]);
  for(let i=0;i<30;i++)PaperSolver.stepAll([a,b],[],[],joints);
  assert.ok(Math.max(...b.positions.map(p=>p[1]))>2);
  assert.ok(Math.abs(a.positions[a.triangles[30]][1]-b.positions[b.triangles[30]][1])<1.5);
  bodies.set('b',body(new PaperSolver({...config,subdivisions:5})));
  assert.equal(bindStaple(bodies,loaded).length,0);
});

test('one continuous sheet accepts a folded patch and rejects a flat adjoining patch',()=>{
  const solver=new PaperSolver(config);
  const bodies=new Map([['paper',body(solver)]]);
  assert.equal(createStaple(bodies,[face('paper',solver,0),face('paper',solver,4)]),undefined);
  for(const p of solver.positions)if(p[0]>0){p[0]*=-1;p[1]+=.15;}
  const staple=createStaple(bodies,[face('paper',solver,0),face('paper',solver,6)]);
  assert.ok(staple);
  assert.ok(bindStaple(bodies,staple).every(joint=>joint.source===joint.target));
});

test('through-cut patches bind within one paper without using vertices from the other patch',()=>{
  const solver=new PaperSolver({...config,cutSegments:[[[20,0],[20,40]]]});
  const bodies=new Map([['paper',body(solver)]]);
  const indices=solver.triangles;
  const patch=(side:number)=>Array.from({length:indices.length/3},(_,i)=>i).find(i=>{
    const x=indices.slice(3*i,3*i+3).map(id=>solver.rest[id][0]);
    return x.some(v=>v===0)&&x.every(v=>v*side>=0)&&x.some(v=>v*side>0)&&indices.slice(3*i,3*i+3).every(id=>solver.rest[id][2]<-5);
  })!;
  const faces:[PaperFace,PaperFace]=[face('paper',solver,patch(-1)),face('paper',solver,patch(1))];
  const staple=createStaple(bodies,faces);
  assert.ok(staple);
  const joints=bindStaple(bodies,staple);
  assert.ok(joints.length>=6);
  assert.ok(joints.every(({vertex,face})=>!face.includes(vertex)));
});
