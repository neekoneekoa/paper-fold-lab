import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshBasicMaterial } from 'three';
import { createVFold } from '../src/v-fold.js';
import { createPhysicalPage } from '../src/physical-page.js';
import { mechanismProperties } from '../src/mechanism-properties.js';
import { constrainPosition, paperProperties } from '../src/paper-properties.js';
import { PaperSolver } from '../src/solver.ts';

test('movement limits combine world axes, spread bounds and the spine',()=>{
  const {limits}=mechanismProperties({limits:{spine:true,boundary:true,range:true,distance:50}});
  assert.deepEqual(constrainPosition({x:90,y:-60,z:110},limits,80,70),{x:0,y:-50,z:35});
  assert.deepEqual(constrainPosition({x:90,y:-60,z:110},{...limits,spine:false},80,70),{x:50,y:-50,z:35});
});

test('V-fold modifiers form a rectangular sheet, add a straight crease, then bind glue on both pages',()=>{
  const dimensions={width:48,depth:30,creaseNearX:-3,creaseFarX:6,pressure:2};
  const flat=createVFold(80,80,.1,0,{modifiers:{...dimensions,hasCrease:false,hasGlue:false}},'quadrilateral');
  const creased=createVFold(80,80,.1,0,{modifiers:{...dimensions,hasGlue:false}},'quadrilateral');
  const glued=createVFold(80,80,.1,0,mechanismProperties({modifiers:dimensions,
    glueFaces:[{id:12,facing:'up',position:{y:2}},{id:19,facing:'down'}]}),'quadrilateral');
  const material=new MeshBasicMaterial();
  const left=createPhysicalPage(80,80,.2,material);
  const right=createPhysicalPage(80,80,.3,material);
  try{
    assert.equal(flat.hasGlue,false);
    assert.ok(flat.solver.rest.every(([x,y,z])=>y===0&&Math.abs(x)<=24&&Math.abs(z)<=15));
    for(const x of [-24,24])for(const z of [-15,15]){
      assert.ok(flat.solver.rest.some(p=>p[0]===x&&p[2]===z));
    }
    const ridge=creased.solver.rest.filter(point=>Math.abs(point[1]-21.6)<1e-8);
    assert.equal(ridge.length,6);
    assert.ok(ridge.every(([x,,z])=>Math.abs(x-(-3+9*(z+15)/30))<1e-8));
    assert.equal(creased.solver.pins.size,0);
    assert.ok(glued.solver.rest.length>creased.solver.rest.length);
    const attachments=glued.bindPages(right,left,80);
    assert.ok(attachments.some(a=>a.target===left.solver&&a.offset[1]>=2));
    assert.ok(attachments.some(a=>a.target===right.solver));
    assert.deepEqual(glued.properties.glueFaces.map(face=>face.id),[12,19]);
  }finally{
    for(const fold of [flat,creased,glued])fold.dispose();
    left.mesh.geometry.dispose();right.mesh.geometry.dispose();material.dispose();
  }
});

test('paper physical attributes are applied, including friction on custom contact planes',()=>{
  const sheet=paperProperties({material:'牛皮纸',texture:'镭射',thickness:.6,weight:200,hardness:4,friction:1});
  const material=new MeshBasicMaterial();
  const page=createPhysicalPage(80,80,sheet.thickness,material,sheet);
  assert.equal(page.solver.collisionRadius,.3);
  assert.deepEqual(page.config.paper,sheet);
  const slide=(friction:number)=>{
    const solver=new PaperSolver({width:20,height:20,thickness:.1,friction,floor:-Infinity});
    solver.projectContact=point=>{point[1]=Math.max(0,point[1]);};
    const state=solver.getState();
    state.velocities.forEach(v=>{v[0]=120;v[1]=-100;});
    assert.equal(solver.restoreState(state),true);
    solver.step();
    return Math.abs(solver.getState().velocities[0][0]);
  };
  assert.ok(slide(1)<slide(0)*.01);
  page.mesh.geometry.dispose();material.dispose();
});
