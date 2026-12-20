import * as THREE from 'three';
import { PaperSolver } from './solver.ts';
import { mechanismProperties } from './mechanism-properties.js';

// Panels and glue tabs share particle indices along every connecting edge.
export function createVFold(width,height,thickness,index,options={},shape='triangle'){
  const properties=mechanismProperties(options);
  const facing=properties.facing==='down'?-1:1;
  const clearance=thickness/2+.06;
  const reach=Math.min(width,height)*.3;
  const depth=reach*.8;
  const rise=reach*.9;
  const tabWidth=Math.min(5,reach*.2);
  const length=Math.hypot(depth,reach);
  const offset=[-depth/length*tabWidth,0,-reach/length*tabWidth];
  const origin=[0,0,0],left=[-reach,0,depth],right=[reach,0,depth],apex=[0,rise,0];
  const plus=(a,b)=>a.map((v,i)=>v+b[i]);
  const positions=[],panels=[],tabs=[],bendSpans=[],glue=new Map(),lookup=new Map();
  const divisions=5;
  function vertex(point,side){
    point=[point[0]*properties.scaleX,point[1]*properties.scaleZ*facing,point[2]*properties.scaleY-properties.offsetY];
    const key=point.map(v=>v.toFixed(6)).join(',');
    let id=lookup.get(key);
    if(id===undefined){id=positions.length;positions.push(point);lookup.set(key,id);}
    if(side)glue.set(id,side);
    return id;
  }
  function triangle(a,b,c,indices,side){
    const rows=[];
    for(let i=0;i<=divisions;i++){
      const row=[];
      for(let j=0;j<=divisions-i;j++){
        row.push(vertex(a.map((v,k)=>v+(b[k]-v)*i/divisions+(c[k]-v)*j/divisions),side));
      }
      rows.push(row);
    }
    for(let i=0;i<=divisions;i++)for(let j=0;j<=divisions-i;j++){
      for(const gap of [1,2]){
        if(j+2*gap<=divisions-i)bendSpans.push([rows[i][j],rows[i][j+gap],rows[i][j+2*gap]]);
        if(i+2*gap<=divisions-j)bendSpans.push([rows[i][j],rows[i+gap][j],rows[i+2*gap][j]]);
      }
    }
    for(let i=0;i<divisions;i++)for(let j=0;j<divisions-i;j++){
      indices.push(rows[i][j],rows[i+1][j],rows[i][j+1]);
      if(j<divisions-i-1)indices.push(rows[i+1][j],rows[i+1][j+1],rows[i][j+1]);
    }
  }
  triangle(origin,left,apex,panels);
  triangle(origin,apex,right,panels);
  if(shape==='quadrilateral'){
    // Complete each panel into a rectangle, welded along the subdivision diagonal.
    triangle(left,plus(left,apex),apex,panels);
    triangle(apex,plus(right,apex),right,panels);
  }
  triangle(origin,plus(left,offset),left,tabs,'left');
  triangle(origin,offset,plus(left,offset),tabs,'left');
  const rightOffset=[-offset[0],0,offset[2]];
  triangle(origin,right,plus(right,rightOffset),tabs,'right');
  triangle(origin,plus(right,rightOffset),rightOffset,tabs,'right');
  const creaseLines=[[origin,apex],[origin,left],[origin,right]];
  const creases=[];
  for(const [a,b] of creaseLines){
    const ids=[];
    for(let i=0;i<=divisions;i++)ids.push(vertex(a.map((v,k)=>v+(b[k]-v)*i/divisions)));
    for(let i=1;i<ids.length;i++)creases.push([ids[i-1],ids[i]]);
  }
  const solver=new PaperSolver({width,height,thickness,floor:-Infinity,
    mesh:{positions,triangles:[...panels,...tabs],creases,bendSpans}});
  const mesh=new THREE.Group();
  const attribute=new THREE.Float32BufferAttribute(new Float32Array(positions.length*3),3);
  function surface(indices,color){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',attribute);
    geometry.setIndex(indices);
    const material=new THREE.MeshStandardMaterial({color,roughness:.86,side:THREE.DoubleSide,flatShading:true,
      polygonOffset:indices===tabs,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
    const object=new THREE.Mesh(geometry,material);
    object.frustumCulled=false;
    mesh.add(object);
    return object;
  }
  surface(panels,index%2?'#c7b1df':'#f1d6e8');
  surface(tabs,'#e5b56c');
  let angle=0;
  let base=0;
  let sampleRight;
  let sampleLeft;
  let attachments=[];
  let boundRight,boundLeft,boundWidth;
  let cosine=1,sine=0;
  function updatePins(){
    if(attachments.length)return;
    for(const [id,side] of glue){
      const [x,,z]=solver.rest[id];
      const sample=side==='right'?sampleRight:sampleLeft;
      const target=sample?sample(x,z):side==='right'?[x*Math.cos(angle),x*Math.sin(angle),z]:[x,0,z];
      solver.pins.set(id,[target[0],target[1],target[2]]);
    }
  }
  function sync(){
    solver.positions.forEach((p,i)=>attribute.setXYZ(i,...p));
    attribute.needsUpdate=true;
    mesh.children.forEach(object=>object.geometry.computeVertexNormals());
  }
  // Page planes define unilateral contact, with glue particles exactly attached.
  solver.projectContact=point=>{
    if(point[1]*facing<0)point[1]=0;
    const normal=[-sine*facing,cosine*facing,0];
    const distance=point[0]*normal[0]+point[1]*normal[1];
    const along=point[0]*cosine+point[1]*sine;
    if(distance<0&&along>=0&&along<=width&&Math.abs(point[2])<=height/2){
      point[0]-=normal[0]*distance;
      point[1]-=normal[1]*distance;
    }
  };
  updatePins();
  sync();
  return {
    mesh,solver,properties,
    bindPages(rightPage,leftPage,bookWidth){
      if(boundRight!==rightPage||boundLeft!==leftPage||boundWidth!==bookWidth){
        solver.pins.clear();
        boundRight=rightPage;boundLeft=leftPage;boundWidth=bookWidth;
        attachments=[...glue].map(([vertex,side])=>{
          const [x,,z]=solver.rest[vertex];
          const page=side==='right'?rightPage:leftPage;
          const localX=side==='right'?x-bookWidth/2:x+bookWidth/2;
          return {source:solver,vertex,...page.binding(localX,z),offset:[0,-base,0]};
        });
      }
      for(const attachment of attachments){
        const [a,b,c]=attachment.vertices.map(id=>attachment.target.positions[id]);
        const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
        const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
        // binding() lists both triangle halves with the same downward winding.
        const nx=uz*vy-uy*vz,ny=ux*vz-uz*vx,nz=uy*vx-ux*vy;
        const length=Math.hypot(nx,ny,nz)||1;
        const gap=clearance*facing/length;
        attachment.offset[0]=nx*gap;
        attachment.offset[1]=ny*gap-base;
        attachment.offset[2]=nz*gap;
      }
      return attachments;
    },
    setWireframe(value){mesh.children.forEach(object=>object.material.wireframe=value);},
    update(nextAngle,nextBase,rightSurface,leftSurface){
      angle=nextAngle;cosine=Math.cos(angle);sine=Math.sin(angle);base=nextBase;mesh.position.y=base;
      sampleRight=rightSurface;sampleLeft=leftSurface;
      updatePins();
    },
    step(){updatePins();solver.step();},
    sync,
    getState(){return solver.getState();},
    restoreState(state){const restored=solver.restoreState(state);sync();return restored;},
    dispose(){mesh.children.forEach(object=>{object.geometry.dispose();object.material.dispose();});},
  };
}
