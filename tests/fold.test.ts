import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PaperSolver } from '../src/solver.ts';
import { normalizeSimulationSettings } from '../src/simulation-settings.ts';

test('gravity and collision controls affect the paper independently',()=>{
  const solver=new PaperSolver({width:20,height:20,thickness:.2});
  solver.setSimulationSettings(normalizeSimulationSettings({gravityEnabled:false,collisions:false}));
  solver.step();
  assert.deepEqual(solver.positions,solver.rest);
  solver.setSimulationSettings(normalizeSimulationSettings({gravity:4,collisions:false}));
  solver.step();
  assert.ok(solver.metrics().minHeight<solver.floor);
  solver.setSimulationSettings(normalizeSimulationSettings());
  solver.step();
  assert.equal(solver.metrics().minHeight,solver.floor);
});

test('fixed-step paper grip respects the table, and release can hold or relax a pose',()=>{
  const solver=new PaperSolver({width:42,height:42,thickness:.2,crease:{axis:'x',at:21,moving:1}});
  const i=solver.rest.findIndex(([x,,z])=>x===21&&z===-21);
  const fixed=solver.rest.findIndex(([x,,z])=>x===-21&&z===-21);
  assert.equal(solver.canGrab(fixed),false);
  assert.equal(solver.canGrab(i),true);
  solver.grab(i,[9,17,-21]);
  for(let n=0;n<100;n++)solver.step();
  assert.ok(solver.positions[i][1]>13);
  assert.deepEqual(solver.positions[fixed],solver.rest[fixed]);
  assert.ok(solver.metrics().p95Strain<.04);
  const held=structuredClone(solver.positions);
  solver.release(true);
  for(let n=0;n<10;n++)solver.step();
  assert.deepEqual(solver.positions,held);
  solver.grab(i,[18,-35,-21]);
  for(let n=0;n<45;n++)solver.step();
  assert.ok(solver.blocked);
  assert.equal(solver.metrics().minHeight,.1);
  assert.ok(solver.positions.every(p=>p.every(Number.isFinite)));
  solver.grab(i,[9,17,-21]);
  for(let n=0;n<70;n++)solver.step();
  const lifted=solver.positions[i][1];
  solver.release(false);
  for(let n=0;n<90;n++)solver.step();
  assert.ok(solver.positions[i][1]<lifted-8);
});

test('lifting a corner carries the far edge of the folding panel',()=>{
  const solver=new PaperSolver({width:80,height:80,thickness:.2,crease:{axis:'x',at:40,moving:1}});
  const corner=solver.rest.findIndex(([x,,z])=>x===40&&z===-40);
  const far=solver.rest.findIndex(([x,,z])=>x===40&&z===40);
  solver.grab(corner,[20,34.7,-40]);
  for(let n=0;n<120;n++)solver.step();
  assert.ok(solver.positions[corner][1]>30);
  assert.ok(solver.positions[far][1]>10);
  assert.ok(solver.metrics().p95Strain<.03);
});

test('overlapping the pinned half preserves layer spacing and allows backing away',()=>{
  const solver=new PaperSolver({width:80,height:80,thickness:.2,crease:{axis:'x',at:40,moving:1}});
  const edge=solver.rest.findIndex(([x,,z])=>x===40&&z===0);
  solver.grab(edge,[40,.1,0]);
  for(let degrees=10;degrees<=180;degrees+=10){
    const radians=degrees*Math.PI/180;
    solver.move([40*Math.cos(radians),.1+40*Math.sin(radians),0]);
    for(let n=0;n<12;n++)solver.step();
  }
  solver.move([-35,-5,0]);
  let overlapping=0;
  for(let step=0;step<40;step++){
    solver.step();
    assert.equal(solver.blocked,'paper');
    for(let index=0;index<solver.positions.length;index++){
      if(!solver.canGrab(index))continue;
      const [x,y,z]=solver.positions[index];
      if(x< -1e-6&&x>=-40&&Math.abs(z)<=40){
        overlapping++;
        assert.ok(y>=.3-1e-9);
      }
    }
  }
  assert.ok(overlapping>0);
  const height=solver.positions[edge][1];
  solver.move([-20,34.7,0]);
  for(let n=0;n<70;n++)solver.step();
  assert.equal(solver.blocked,null);
  assert.ok(solver.positions[edge][1]>height+12);
  solver.move([-25,-5,45]);
  assert.equal(solver.blocked,'table');
});
