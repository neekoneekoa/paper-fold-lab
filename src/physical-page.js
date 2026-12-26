import * as THREE from 'three';
import { createPaperShell } from './paper-shell.js';
import { PaperSolver } from './solver.ts';

export function createPhysicalPage(width,height,thickness,material,paper){
  const columns=Math.ceil(width/10),rows=Math.ceil(height/10);
  const positions=[],triangles=[];
  for(let z=0;z<=rows;z++)for(let x=0;x<=columns;x++){
    positions.push([width*(x/columns-.5),0,height*(z/rows-.5)]);
  }
  for(let z=0;z<rows;z++)for(let x=0;x<columns;x++){
    const a=z*(columns+1)+x,c=a+columns+1;
    triangles.push(a,c,a+1,a+1,c,c+1);
  }
  const bendSpans=[];
  for(let z=0;z<=rows;z++)for(let x=0;x<=columns;x++){
    const i=z*(columns+1)+x;
    for(const gap of [1,2,4]){
      if(x+2*gap<=columns)bendSpans.push([i,i+gap,i+2*gap]);
      if(z+2*gap<=rows)bendSpans.push([i,i+gap*(columns+1),i+2*gap*(columns+1)]);
    }
  }
  const solver=new PaperSolver({width,height,thickness,floor:-Infinity,mesh:{positions,triangles,bendSpans},
    hardness:paper?.hardness,friction:paper?.friction,weight:paper?.weight});
  const uvs=positions.flatMap(([x,,z])=>[x/width+.5,.5-z/height]);
  const shell=createPaperShell(positions.length,[triangles],thickness,uvs);
  const mesh=new THREE.Mesh(shell.geometry,material);
  mesh.frustumCulled=false;
  mesh.userData.paperShell=shell;
  const vector=new THREE.Vector3(),inverse=new THREE.Matrix4();
  let initialized=false;
  let supportHeight=0;
  let supportPage;
  solver.projectContact=point=>{
    point[1]=Math.max(supportHeight,point[1]);
    if(supportPage&&point[0]<-1e-6){
      supportPage.contact(point,solver.collisionRadius+supportPage.solver.collisionRadius,1);
    }
  };
  function update(active,ground,backingPage=null){
    supportPage=backingPage;
    supportHeight=ground;
    mesh.updateWorldMatrix(true,false);
    inverse.copy(mesh.matrixWorld).invert();
    if(!initialized){
      positions.forEach((p,i)=>{solver.positions[i]=vector.fromArray(p).applyMatrix4(mesh.matrixWorld).toArray();});
      initialized=true;
    }
    solver.pins.clear();
    positions.forEach((p,i)=>{
      const spine=p[0]===-width/2;
      const outerCorner=p[0]===width/2&&Math.abs(p[2])===height/2;
      if(!active||spine||outerCorner)solver.pins.set(i,vector.fromArray(p).applyMatrix4(mesh.matrixWorld).toArray());
    });
  }
  function sync(){
    mesh.updateWorldMatrix(true,false);
    inverse.copy(mesh.matrixWorld).invert();
    shell.update(i=>vector.fromArray(solver.positions[i]).applyMatrix4(inverse).toArray());
  }
  function contains(x,z){
    const tolerance=1e-7;
    return Math.abs(x)<=width/2+tolerance&&Math.abs(z)<=height/2+tolerance;
  }
  function binding(x,z){
    const u=THREE.MathUtils.clamp((x/width+.5)*columns,0,columns);
    const v=THREE.MathUtils.clamp((z/height+.5)*rows,0,rows);
    const ix=Math.min(columns-1,Math.floor(u)),iz=Math.min(rows-1,Math.floor(v));
    const a=iz*(columns+1)+ix,c=a+columns+1,tx=u-ix,tz=v-iz;
    const ids=tx+tz<=1?[a,a+1,c]:[c+1,c,a+1];
    const weights=tx+tz<=1?[1-tx-tz,tx,tz]:[tx+tz-1,1-tx,1-tz];
    return {target:solver,vertices:ids,weights};
  }
  // Sample the deformed page along its nominal normal. The nominal rectangle
  // limits contact to the sheet instead of creating an infinite plane.
  function contact(point, clearance, facing){
    vector.fromArray(point).applyMatrix4(inverse);
    const {x,z}=vector;
    if(Math.abs(x)>width/2||Math.abs(z)>height/2)return;
    const {vertices,weights}=binding(x,z);
    const [a,b,c]=vertices.map(id=>solver.positions[id]);
    const ux=c[0]-a[0],uy=c[1]-a[1],uz=c[2]-a[2];
    const vx=b[0]-a[0],vy=b[1]-a[1],vz=b[2]-a[2];
    const normal=[uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx];
    const length=Math.hypot(...normal);
    if(length<1e-8)return;
    let distance=0;
    for(let axis=0;axis<3;axis++){
      normal[axis]*=facing/length;
      distance+=(point[axis]-a[axis]*weights[0]-b[axis]*weights[1]-c[axis]*weights[2])*normal[axis];
    }
    if(distance<clearance){
      for(let axis=0;axis<3;axis++)point[axis]+=normal[axis]*(clearance-distance);
    }
  }
  function sample(x,z){
    const {vertices,weights}=binding(x,z);
    return [0,1,2].map(axis=>vertices.reduce((sum,id,i)=>sum+solver.positions[id][axis]*weights[i],0));
  }
  return {mesh,solver,update,sync,sample,binding,contains,contact,config:{width,height,thickness,...(paper?{paper}:{})},
    getState(){return solver.getState();},
    restoreState(state){initialized=solver.restoreState(state);sync();return initialized;},
  };
}
