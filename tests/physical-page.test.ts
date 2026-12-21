import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPhysicalPage } from '../src/physical-page.js';
import { PaperSolver } from '../src/solver.ts';
import { createVFold } from '../src/v-fold.js';

test('page interior responds to gravity while spine and driven corners stay attached',()=>{
  const material=new THREE.MeshBasicMaterial();
  const page=createPhysicalPage(80,80,.2,material);
  try{
    page.mesh.position.set(40,40,0);
    page.update(true,0);
    assert.ok(page.solver instanceof PaperSolver);
    const initial=structuredClone(page.solver.positions);
    for(let i=0;i<80;i++)page.solver.step();
    const center=page.solver.positions.findIndex((_,i)=>Math.abs(page.solver.rest[i][0])<6&&Math.abs(page.solver.rest[i][2])<6);
    assert.ok(page.solver.positions[center][1]<initial[center][1]-.01);
    for(const [id,target] of page.solver.pins)assert.deepEqual(page.solver.positions[id],target);
    assert.ok(page.solver.metrics().p95Strain<.04);
    const state=page.getState();
    const other=createPhysicalPage(80,80,.2,material);
    try{assert.ok(other.restoreState(state));assert.deepEqual(other.getState(),state);}
    finally{other.mesh.geometry.dispose();}
    page.mesh.position.y=3;
    page.update(false,-Infinity);
    page.solver.step();
    assert.equal(page.solver.pins.size,page.solver.positions.length);
    assert.ok(page.solver.positions.every(p=>Math.abs(p[1]-3)<1e-8));
    assert.ok(Math.abs(page.sample(0,0)[1]-3)<1e-8);
  }finally{page.mesh.geometry.dispose();material.dispose();}
});

test('invalid solver snapshots are rejected without changing live particles',()=>{
  const solver=new PaperSolver({width:20,height:20,thickness:.2});
  const before=solver.getState();
  const invalid=structuredClone(before);
  invalid.positions[0][0]=NaN;
  assert.equal(solver.restoreState(invalid),false);
  assert.deepEqual(solver.getState(),before);
});

test('book pages and V-fold solve together with two-way glue constraints',()=>{
  const material=new THREE.MeshBasicMaterial();
  const left=createPhysicalPage(80,80,.2,material),right=createPhysicalPage(80,80,.2,material);
  left.mesh.position.set(-40,5,0);
  const hinge=new THREE.Group();hinge.position.y=5;
  hinge.add(right.mesh);right.mesh.position.x=40;
  const fold=createVFold(80,80,.2,0);
  try{
    for(let i=0;i<=160;i++){
      const angle=Math.min(Math.PI,i*.025);
      hinge.rotation.z=angle;
      hinge.position.y=5+.2*5*(1-Math.cos(angle))/2;
      left.update(false,-Infinity);right.update(true,4.8,left);
      fold.update(angle,5);
      const attachments=fold.bindPages(right,left,80);
      assert.equal(fold.solver.pins.size,0);
      PaperSolver.stepAll([left.solver,right.solver,fold.solver],attachments);
      for(const a of attachments){
        const delta=a.source.positions[a.vertex].map((v,k)=>v-a.offset[k]-a.vertices.reduce((sum,id,j)=>sum+a.target.positions[id][k]*a.weights[j],0));
        assert.ok(Math.hypot(...delta)<.15);
      }
      assert.ok(right.solver.metrics().p95Strain<.02);
      assert.ok(fold.solver.metrics().p95Strain<.08);
    }
  }finally{left.mesh.geometry.dispose();right.mesh.geometry.dispose();material.dispose();fold.dispose();}
});

test('glue transfers corrections back into a movable target sheet',()=>{
  const target=new PaperSolver({width:20,height:20,thickness:.2,floor:-Infinity});
  const source=new PaperSolver({width:20,height:20,thickness:.2,floor:-Infinity});
  target.gravity=[0,0,0];source.gravity=[0,0,0];
  source.positions.forEach(p=>p[1]+=10);
  const sourceHeight=source.positions[4][1],targetHeight=target.positions[4][1];
  PaperSolver.stepAll([target,source],[{source,vertex:4,target,vertices:[4],weights:[1],offset:[0,0,0]}]);
  assert.ok(target.positions[4][1]>targetHeight+1);
  assert.ok(source.positions[4][1]<sourceHeight-1);
});
