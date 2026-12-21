import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPhysicalPage } from '../src/physical-page.js';
import { DEFAULT_PAPER_THICKNESS, setPaperOpacity } from '../src/paper-shell.js';
import { PaperSolver } from '../src/solver.ts';

test('a standard sheet has a closed 0.1 mm shell around its physical midsurface',()=>{
  const material=new THREE.MeshBasicMaterial();
  const page=createPhysicalPage(20,20,DEFAULT_PAPER_THICKNESS,material);
  try{
    page.update(false,-Infinity);
    page.sync();
    const geometry=page.mesh.geometry;
    const positions=geometry.getAttribute('position');
    const count=page.solver.positions.length;
    assert.equal(DEFAULT_PAPER_THICKNESS,.1);
    assert.ok(Math.abs(positions.getY(0)-positions.getY(count)-.1)<1e-7);
    const edgeCounts=new Map<string,number>();
    const indices=geometry.index!.array;
    for(let i=0;i<indices.length;i+=3){
      const [a,b,c]=indices.slice(i,i+3);
      for(const [u,v] of [[a,b],[b,c],[c,a]]){
        const edge=[Math.min(u,v),Math.max(u,v)].join(':');
        edgeCounts.set(edge,(edgeCounts.get(edge)??0)+1);
      }
    }
    assert.ok([...edgeCounts.values()].every(count=>count===2));
  }finally{page.mesh.geometry.dispose();material.dispose();}
});

test('paper contact separates coinciding particles by their combined half-thickness',()=>{
  const a=new PaperSolver({width:20,height:20,thickness:.1});
  const b=new PaperSolver({width:20,height:20,thickness:.2});
  const clearance=a.collisionRadius+b.collisionRadius;
  b.positions[0]=[...a.positions[0]];
  PaperSolver.collide([{a,b,thickness:clearance}]);
  assert.ok(Math.abs(a.positions[0][1]-b.positions[0][1]-clearance)<1e-8);
});

test('page contact catches a point that crossed the interior of a rotating paper triangle',()=>{
  const material=new THREE.MeshBasicMaterial();
  const page=createPhysicalPage(20,20,.1,material);
  try{
    page.mesh.position.y=6;
    page.mesh.rotation.z=.55;
    page.update(false,-Infinity);
    page.solver.step();
    const x=2,z=3;
    const surface=page.sample(x,z);
    const normal=new THREE.Vector3(-Math.sin(.55),Math.cos(.55),0);
    const point=new THREE.Vector3().fromArray(surface).addScaledVector(normal,-.3).toArray();
    page.contact(point,.1,1);
    const separation=new THREE.Vector3().fromArray(point).sub(new THREE.Vector3().fromArray(surface)).dot(normal);
    assert.ok(Math.abs(separation-.1)<1e-8);
    const outside=[0,5,11];
    page.contact(outside,.1,1);
    assert.deepEqual(outside,[0,5,11]);
  }finally{page.mesh.geometry.dispose();material.dispose();}
});

test('page material switches between visible, translucent and completely hidden',()=>{
  const material=new THREE.MeshStandardMaterial();
  try{
    for(const opacity of [0,.5,1]){
      setPaperOpacity(material,opacity);
      assert.equal(material.opacity,opacity);
      assert.equal(material.visible,opacity>0);
      assert.equal(material.transparent,opacity<1);
      assert.equal(material.depthWrite,opacity===1);
    }
  }finally{material.dispose();}
});
