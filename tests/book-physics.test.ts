import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BookPhysics } from '../src/book-physics.js';
import { createVFold } from '../src/v-fold.js';
import { createPhysicalPage } from '../src/physical-page.js';
import { mechanismProperties,mechanismBounds,rotateAroundWorldAxis } from '../src/mechanism-properties.js';
import { worldAxes,worldAxisView } from '../src/world-axes.ts';

function scene(properties={}){
  return {width:80,thickness:.2,
    bodies:[
      {key:'left',page:null,position:[-40,0,0],visible:true,config:{width:80,height:80,thickness:.2}},
      {key:'right',page:0,position:[40,0,0],visible:true,config:{width:80,height:80,thickness:.2}},
    ],
    mechanisms:[{key:'v',page:0,width:80,height:80,thickness:.2,index:0,properties,
      visible:true,rightKey:'right',leftKey:'left'}],
    pose:{targets:[0],heights:[5],leftHeight:5,currentPage:1,turningPage:-1},
  };
}

test('pausing freezes books and resuming applies settings to pages and mechanisms',()=>{
  const physics=new BookPhysics();
  try{
    const config=scene();
    physics.configure(config);
    physics.step();
    const frame=physics.frame();
    physics.setSimulationSettings({enabled:false,gravityEnabled:false,collisions:false});
    physics.setPose({...config.pose,targets:[Math.PI/2]});
    assert.equal(physics.step(),false);
    assert.deepEqual(physics.frame(),frame);
    physics.setSimulationSettings({enabled:true,gravity:4,collisions:false});
    for(const solver of [physics.bodies.get('right')!.physical.solver,physics.mechanisms.get('v')!.fold.solver]){
      assert.equal(solver.gravity[1],-4000);
      assert.equal(solver.collisionsEnabled,false);
    }
    assert.equal(physics.step(),true);
    assert.ok(physics.angles[0]>frame.angles[0]);
  }finally{physics.close();}
});

test('view shortcuts and incremental rotations follow the positive world axes',()=>{
  const degrees={x:22,y:30,z:41};
  const orientation=({x,y,z})=>new THREE.Euler(x*Math.PI/180,y*Math.PI/180,z*Math.PI/180,'ZYX');
  const point=new THREE.Vector3(4,2,3);
  for(const {key,direction} of worldAxes){
    const axis=new THREE.Vector3(...direction);
    const expected=point.clone().applyEuler(orientation(degrees)).applyAxisAngle(axis,Math.PI/2);
    const actual=point.clone().applyEuler(orientation(rotateAroundWorldAxis(degrees,key,90)));
    assert.ok(actual.distanceTo(expected)<1e-8);
    const camera=new THREE.Vector3(...worldAxisView(key,220)!);
    assert.ok(camera.normalize().distanceTo(axis)<1e-4);
  }
  assert.deepEqual(worldAxisView('top',220),worldAxisView('y',220));
});

test('stored mechanism scales and spine offsets preserve project geometry',()=>{
  const original=createVFold(80,80,.2,0);
  const changed=createVFold(80,80,.2,0,{scaleX:1.2,scaleY:.8,scaleZ:1.3,offsetY:8,facing:'down'});
  try{
    assert.equal(original.solver.rest.length,changed.solver.rest.length);
    original.solver.rest.forEach((p,i)=>{
      const actual=changed.solver.rest[i];
      assert.ok(Math.abs(actual[0]-p[0]*1.2)<1e-8);
      assert.ok(Math.abs(actual[1]+p[1]*1.3)<1e-8);
      assert.ok(Math.abs(actual[2]-(p[2]*.8-8))<1e-8);
    });
    assert.equal(mechanismProperties().facing,'up');
    const bounds=mechanismBounds(80,80,{scaleY:2});
    assert.ok(bounds.minY<bounds.maxY);
  }finally{original.dispose();changed.dispose();}
});

test('book settles to sleep, retains bodies on edits, and wakes for an opening target',()=>{
  const physics=new BookPhysics();
  try{
    const config=scene();
    physics.configure(config);
    for(let i=0;i<300&&!physics.sleeping;i++)physics.step();
    assert.ok(physics.sleeping);
    const steps=physics.steps;
    assert.equal(physics.step(),false);
    assert.equal(physics.steps,steps);
    const fold=physics.mechanisms.get('v')!.fold;
    const state=fold.getState();
    physics.configure(config);
    assert.equal(physics.mechanisms.get('v')!.fold,fold);
    assert.deepEqual(fold.getState(),state);
    const page=physics.bodies.get('right')!.physical;
    fold.update(0,5);
    const attachments=fold.bindPages(page,physics.bodies.get('left')!.physical,80);
    assert.equal(attachments,fold.bindPages(page,physics.bodies.get('left')!.physical,80));
    for(const attachment of attachments){
      assert.ok(attachment.offset[1]+5>.15);
    }
    physics.setPose({...config.pose,targets:[Math.PI/2]});
    assert.equal(physics.sleeping,false);
    for(let i=0;i<100;i++)physics.step();
    assert.ok(physics.angles[0]>.5);
    assert.ok(fold.solver.positions.every(p=>p.every(Number.isFinite)));
    const frame=physics.frame();
    const packed=fold.solver.packFrame();
    fold.solver.positions[0][0]+=10;
    assert.ok(fold.solver.applyFrame(packed));
    assert.deepEqual(fold.solver.packFrame(),packed);
    assert.ok(frame.bodies.every(body=>body.frame instanceof Float64Array));
  }finally{physics.close();}
});

test('glue clearance follows the moving page normal and selected facing',()=>{
  for(const facing of ['up','down']){
    const physics=new BookPhysics();
    try{
      physics.configure(scene({facing}));
      physics.step();
      const right=physics.bodies.get('right')!.physical,left=physics.bodies.get('left')!.physical;
      const fold=physics.mechanisms.get('v')!.fold;
      right.mesh.parent!.rotation.z=.7;right.update(false,-Infinity);right.solver.step();
      fold.update(.7,5);
      const attachments=fold.bindPages(right,left,80);
      const sign=facing==='up'?1:-1;
      const rightGlue=attachments.find(a=>a.target===right.solver)!;
      const offset=rightGlue.offset.map((value,i)=>value+(i===1?5:0));
      assert.ok(Math.abs(Math.hypot(...offset)-.21)<1e-6);
      assert.ok(Math.abs(offset[0]+Math.sin(.7)*.21*sign)<1e-6);
      assert.ok(Math.abs(offset[1]-Math.cos(.7)*.21*sign)<1e-6);
    }finally{physics.close();}
  }
});

test('explicit glue direction places the glue face on opposite sides of its V panel',()=>{
  const up=createVFold(80,80,.2,0,{glueFaces:[
    {facing:'up',position:{x:0,y:0,z:0},rotation:{x:0,y:0,z:0}},
    {facing:'up',position:{x:0,y:0,z:0},rotation:{x:0,y:0,z:0}},
  ]});
  const down=createVFold(80,80,.2,0,{glueFaces:[
    {facing:'down',position:{x:0,y:0,z:0},rotation:{x:0,y:0,z:0}},
    {facing:'up',position:{x:0,y:0,z:0},rotation:{x:0,y:0,z:0}},
  ]});
  const material=new THREE.MeshBasicMaterial();
  const right=createPhysicalPage(80,80,.2,material);
  const left=createPhysicalPage(80,80,.2,material);
  try{
    up.update(0,5);down.update(0,5);
    const upAttachments=up.bindPages(right,left,80);
    const downAttachments=down.bindPages(right,left,80);
    assert.ok(upAttachments.some((attachment,index)=>
      attachment.offset.some((value,axis)=>Math.abs(value-downAttachments[index].offset[axis])>1e-6)));
  }finally{up.dispose();down.dispose();right.mesh.geometry.dispose();left.mesh.geometry.dispose();material.dispose();}
});

test('worker world restores physical positions and velocities across reconstruction',()=>{
  const physics=new BookPhysics(),restored=new BookPhysics();
  try{
    const config=scene({offsetY:6,scaleX:1.2});
    config.pose.targets=[.9];physics.configure(config);
    for(let i=0;i<80;i++)physics.step();
    const state={actualRotations:[...physics.angles],
      physicalPages:[...physics.bodies].map(([key,body])=>({key,state:body.physical.getState()})),
      mechanisms:[...physics.mechanisms].map(([key,item])=>({key,page:0,state:item.fold.getState()})),
    };
    restored.configure({...config,state});
    for(const [key,body] of physics.bodies)assert.deepEqual(restored.bodies.get(key)!.physical.getState(),body.physical.getState());
    assert.deepEqual(restored.mechanisms.get('v')!.fold.getState(),physics.mechanisms.get('v')!.fold.getState());
    physics.step();restored.step();
    assert.deepEqual(restored.frame(),{...physics.frame(),steps:restored.steps});
  }finally{physics.close();restored.close();}
});


test('worker keeps triangular and quadrilateral mechanisms as separate physical instances',()=>{
  const physics=new BookPhysics();
  try{
    const config=scene();
    config.mechanisms.push({...config.mechanisms[0],key:'quad',type:'v-fold-quad',properties:{offsetY:12,scaleX:.8}});
    physics.configure(config);
    for(let i=0;i<100;i++)physics.step();
    const triangle=physics.mechanisms.get('v')!.fold;
    const quad=physics.mechanisms.get('quad')!.fold;
    assert.ok(quad.solver.positions.length>triangle.solver.positions.length);
    physics.setPose({...config.pose,targets:[Math.PI/2]});
    for(let i=0;i<110;i++)physics.step();
    for(const fold of [triangle,quad]){
      assert.ok(fold.solver.positions.every(p=>p.every(Number.isFinite)));
      assert.ok(fold.solver.metrics().p95Strain<.08);
    }
    const before=quad.getState();
    physics.configure(config);
    assert.equal(physics.mechanisms.get('quad')!.fold,quad);
    assert.deepEqual(quad.getState(),before);
  }finally{physics.close();}
});

test('standard V-folds preserve page clearance at open, half-open and shut poses',()=>{
  for(const type of ['v-fold','v-fold-quad']){
    const physics=new BookPhysics();
    try{
      const config=scene();
      config.thickness=.1;
      for(const body of config.bodies)body.config.thickness=.1;
      config.mechanisms[0]={...config.mechanisms[0],thickness:.1,type};
      physics.configure(config);
      const fold=physics.mechanisms.get('v')!.fold;
      for(const angle of [0,Math.PI/2,Math.PI,0]){
        physics.setPose({...config.pose,targets:[angle]});
        for(let i=0;i<220&&!physics.sleeping;i++)physics.step();
        for(const {physical} of physics.bodies.values()){
          for(const [x,y,z] of fold.solver.positions){
            const point=[x,y+config.pose.heights[0],z];
            physical.contact(point,.1,1);
            assert.ok(Math.hypot(point[0]-x,point[1]-y-config.pose.heights[0],point[2]-z)<.001);
          }
        }
      }
    }finally{physics.close();}
  }
});
