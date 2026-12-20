import * as THREE from 'three';
import { PaperSolver } from './solver.ts';

export function createPhysicalPage(width,height,thickness,material){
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
  const solver=new PaperSolver({width,height,thickness,floor:-Infinity,mesh:{positions,triangles,bendSpans}});
  const geometry=new THREE.BufferGeometry();
  const attribute=new THREE.Float32BufferAttribute(new Float32Array(positions.length*3),3);
  geometry.setAttribute('position',attribute);
  geometry.setIndex(triangles);
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(positions.flatMap(([x,,z])=>[x/width+.5,.5-z/height]),2));
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;
  const vector=new THREE.Vector3(),inverse=new THREE.Matrix4();
  let initialized=false;
  let supportHeight=0;
  solver.projectContact=point=>{point[1]=Math.max(supportHeight,point[1]);};
  function update(active,ground){
    supportHeight=ground;
    mesh.updateWorldMatrix(true,false);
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
    solver.positions.forEach((p,i)=>{
      vector.fromArray(p).applyMatrix4(inverse);
      attribute.setXYZ(i,vector.x,vector.y,vector.z);
    });
    attribute.needsUpdate=true;
    geometry.computeVertexNormals();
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
  function sample(x,z){
    const {vertices,weights}=binding(x,z);
    return [0,1,2].map(axis=>vertices.reduce((sum,id,i)=>sum+solver.positions[id][axis]*weights[i],0));
  }
  return {mesh,solver,update,sync,sample,binding,config:{width,height,thickness},
    getState(){return solver.getState();},
    restoreState(state){initialized=solver.restoreState(state);sync();return initialized;},
  };
}
