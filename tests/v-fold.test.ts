import test from 'node:test';
import assert from 'node:assert/strict';
import { createVFold } from '../src/v-fold.js';
import { PaperSolver } from '../src/solver.ts';

test('V-fold uses welded physical panels and glue anchors through opening and closure',()=>{
  const fold=createVFold(80,80,.2,0);
  try{
    assert.ok(fold.solver instanceof PaperSolver);
    assert.ok(fold.solver.positions.length>40);
    for(let degrees=0;degrees<=180;degrees+=3){
      const angle=degrees*Math.PI/180;
      fold.update(angle,4.84);
      for(let i=0;i<8;i++)fold.step();
      assert.equal(fold.mesh.position.y,4.84);
      for(const [id,target] of fold.solver.pins)assert.deepEqual(fold.solver.positions[id],target);
      assert.ok(fold.solver.positions.every(p=>p.every(Number.isFinite)));
      assert.ok(fold.solver.metrics().p95Strain<.06);
    }
    assert.ok(Math.max(...fold.solver.positions.map(p=>Math.abs(p[1])))<1e-5);
    const state=fold.getState();
    fold.update(Math.PI/2,4.84);
    for(let i=0;i<50;i++)fold.step();
    assert.notDeepEqual(fold.solver.positions,state.positions);
    assert.ok(fold.restoreState(state));
    assert.deepEqual(fold.getState(),state);
  }finally{fold.dispose();}
});

test('V-fold glue follows sampled physical page surfaces',()=>{
  const fold=createVFold(80,80,.2,0);
  try{
    fold.update(.5,0,(x,z)=>[x*Math.cos(.5),x*Math.sin(.5)+.3,z],(x,z)=>[x,.3,z]);
    fold.step();
    assert.ok(fold.solver.pins.size>10);
    for(const [id,target] of fold.solver.pins)assert.deepEqual(fold.solver.positions[id],target);
    assert.ok(fold.solver.positions.every(p=>p.every(Number.isFinite)));
  }finally{fold.dispose();}
});


test('quadrilateral V-fold has two welded four-sided panels and remains stable through closure',()=>{
  const triangle=createVFold(80,80,.2,0);
  const quad=createVFold(80,80,.2,0,{},'quadrilateral');
  try{
    const panelTriangles=(fold)=>{
      const geometry=fold.mesh.children[0].geometry;
      return geometry.index.array.slice(0,geometry.groups[0].count/2);
    };
    assert.equal(panelTriangles(quad).length,panelTriangles(triangle).length*2);
    assert.ok(quad.solver.positions.length>triangle.solver.positions.length);
    const edgeCounts=new Map();
    const indices=panelTriangles(quad);
    for(let i=0;i<indices.length;i+=3){
      for(const [a,b] of [[indices[i],indices[i+1]],[indices[i+1],indices[i+2]],[indices[i+2],indices[i]]]){
        const key=a<b?`${a}:${b}`:`${b}:${a}`;
        edgeCounts.set(key,(edgeCounts.get(key)??0)+1);
      }
    }
    assert.ok([...edgeCounts.values()].every(count=>count===1||count===2));
    assert.equal([...edgeCounts.values()].filter(count=>count===1).length,30);
    for(let degrees=0;degrees<=180;degrees+=6){
      quad.update(degrees*Math.PI/180,4.84);
      for(let i=0;i<16;i++)quad.step();
      assert.ok(quad.solver.positions.every(p=>p.every(Number.isFinite)));
      assert.ok(quad.solver.metrics().p95Strain<.06);
      for(const [id,target] of quad.solver.pins)assert.deepEqual(quad.solver.positions[id],target);
    }
    assert.ok(Math.max(...quad.solver.positions.map(p=>Math.abs(p[1])))<1e-5);
    const state=quad.getState();
    assert.equal(triangle.restoreState(state),false);
    assert.equal(quad.restoreState(state),true);
    assert.deepEqual(quad.getState(),state);
  }finally{triangle.dispose();quad.dispose();}
});
