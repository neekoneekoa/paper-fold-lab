import * as THREE from 'three';
import { createPaperShell } from './paper-shell.js';
import { PaperSolver } from './solver.ts';
import { mechanismProperties } from './mechanism-properties.js';

// Panels and glue tabs share particle indices along every connecting edge.
export function createVFold(width,height,thickness,index,options={},shape='triangle'){
  const properties=mechanismProperties(options);
  const hasExplicitGlueFaces=Array.isArray(options.glueFaces);
  const facing=hasExplicitGlueFaces?1:(properties.facing==='down'?-1:1);
  const glueFaceOptions=new Map([['left',properties.glueFaces[0]],['right',properties.glueFaces[1]]]);
  const glueGap=.01;
  thickness=properties.paper?.thickness??thickness;
  const modifier=properties.modifiers;
  const reach=modifier?modifier.width/2:Math.min(width,height)*.3;
  const depth=modifier?.depth??reach*.8;
  const hasCrease=modifier?.hasCrease!==false&&modifier?.creaseEnabled!==false;
  const hasGlue=modifier?.hasGlue!==false&&modifier?.glueEnabled!==false;
  const rise=hasCrease?reach*.9:0;
  const modifiedQuad=modifier&&shape==='quadrilateral'&&!modifier.legacyLayout;
  const tabWidth=Math.min(5,reach*.2);
  const length=Math.hypot(depth,reach);
  const offset=[-depth/length*tabWidth,0,-reach/length*tabWidth];
  const origin=[0,0,0],left=[-reach,0,depth],right=[reach,0,depth];
  const apex=[0,rise,hasCrease?0:-reach*.9];
  const plus=(a,b)=>a.map((v,i)=>v+b[i]);
  const positions=[],panels=[],tabs=[],bendSpans=[],glue=new Map(),glueVertices=new Map(),lookup=new Map();
  const divisions=properties.subdivisions;
  function rotateObjectPoint(point){
    const [rx,ry,rz]=['x','y','z'].map(axis=>properties.rotation[axis]*Math.PI/180);
    let [x,y,z]=point;
    const cx=Math.cos(rx),sx=Math.sin(rx),cy=Math.cos(ry),sy=Math.sin(ry),cz=Math.cos(rz),sz=Math.sin(rz);
    [y,z]=[y*cx-z*sx,y*sx+z*cx];
    [x,z]=[x*cy+z*sy,-x*sy+z*cy];
    [x,y]=[x*cz-y*sz,x*sz+y*cz];
    return [x+properties.position.x,y+properties.position.y,z+properties.position.z];
  }
  function vertex(point,side){
    point=[point[0]*properties.scaleX,point[1]*properties.scaleZ*facing,point[2]*properties.scaleY-properties.offsetY];
    point=rotateObjectPoint(point);
    const key=point.map(v=>v.toFixed(6)).join(',');
    let id=lookup.get(key);
    if(id===undefined){id=positions.length;positions.push(point);lookup.set(key,id);}
    if(side){
      glue.set(id,side);
      if(!glueVertices.has(side))glueVertices.set(side,new Set());
      glueVertices.get(side).add(id);
    }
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
  let creaseLines;
  if(modifiedQuad){
    const halfDepth=depth/2;
    const nearLeft=[-reach,0,-halfDepth],farLeft=[-reach,0,halfDepth];
    const nearRight=[reach,0,-halfDepth],farRight=[reach,0,halfDepth];
    const creaseX=value=>Math.max(-reach+1,Math.min(reach-1,value));
    const near=[creaseX(modifier.creaseNearX),rise,-halfDepth];
    const far=[creaseX(modifier.creaseFarX),rise,halfDepth];
    function quad(a,b,c,d,indices,side){
      triangle(a,b,c,indices,side);
      triangle(a,c,d,indices,side);
    }
    if(hasCrease||hasGlue){
      quad(nearLeft,farLeft,far,near,panels);
      quad(near,far,farRight,nearRight,panels);
    }else quad(nearLeft,farLeft,farRight,nearRight,panels);
    creaseLines=[[near,far]];
    if(hasGlue){
      const leftTab=[-tabWidth,0,0],rightTab=[tabWidth,0,0];
      quad(plus(nearLeft,leftTab),plus(farLeft,leftTab),farLeft,nearLeft,tabs,'left');
      quad(nearRight,farRight,plus(farRight,rightTab),plus(nearRight,rightTab),tabs,'right');
      creaseLines.push([nearLeft,farLeft],[nearRight,farRight]);
    }
  }else{
    triangle(origin,left,apex,panels);
    triangle(origin,apex,right,panels);
    if(shape==='quadrilateral'){
      // Complete each panel into a rectangle, welded along the subdivision diagonal.
      triangle(left,plus(left,apex),apex,panels);
      triangle(apex,plus(right,apex),right,panels);
    }
    if(hasGlue){
      triangle(origin,plus(left,offset),left,tabs,'left');
      triangle(origin,offset,plus(left,offset),tabs,'left');
      const rightOffset=[-offset[0],0,offset[2]];
      triangle(origin,right,plus(right,rightOffset),tabs,'right');
      triangle(origin,plus(right,rightOffset),rightOffset,tabs,'right');
    }
    creaseLines=[[origin,apex],[origin,left],[origin,right]];
  }
  if(facing<0)for(const indices of [panels,tabs])for(let i=0;i<indices.length;i+=3){
    [indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  }
  function rotatePoint(point,rotation){
    const [rx,ry,rz]=rotation.map(value=>value*Math.PI/180);
    let [x,y,z]=point;
    const cx=Math.cos(rx),sx=Math.sin(rx),cy=Math.cos(ry),sy=Math.sin(ry),cz=Math.cos(rz),sz=Math.sin(rz);
    [y,z]=[y*cx-z*sx,y*sx+z*cx];
    [x,z]=[x*cy+z*sy,-x*sy+z*cy];
    [x,y]=[x*cz-y*sz,x*sz+y*cz];
    return [x,y,z];
  }
  for(const [side,ids] of glueVertices){
    const face=glueFaceOptions.get(side);
    const center=[0,0,0];
    ids.forEach(id=>center.forEach((_,axis)=>center[axis]+=positions[id][axis]/ids.size));
    ids.forEach(id=>{
      const relative=positions[id].map((value,axis)=>value-center[axis]);
      const rotated=rotatePoint(relative,[face.rotation.x,face.rotation.y,face.rotation.z]);
      positions[id]=rotated.map((value,axis)=>value+center[axis]+face.position[['x','y','z'][axis]]);
    });
  }
  const creases=(hasCrease?(hasGlue?creaseLines:creaseLines.slice(0,1)):[]).flatMap(([a,b])=>{
    const ids=Array.from({length:divisions+1},(_,i)=>vertex(a.map((v,k)=>v+(b[k]-v)*i/divisions)));
    return ids.slice(1).map((id,index)=>[ids[index],id]);
  });
  const solver=new PaperSolver({width,height,thickness,floor:-Infinity,
    hardness:properties.paper?.hardness,friction:properties.paper?.friction,weight:properties.paper?.weight,creasePressure:modifier?.pressure,
    mesh:{positions,triangles:[...panels,...tabs],creases,bendSpans}});
  const mesh=new THREE.Group();
  const uvs=positions.flatMap(([x,,z])=>[x/(reach*2)+.5,.5-z/depth]);
  const shell=createPaperShell(positions.length,[panels,tabs],thickness,uvs);
  const materials=[index%2?'#c7b1df':'#f1d6e8','#e5b56c'].map(color=>
    new THREE.MeshStandardMaterial({color,roughness:.86,flatShading:true}));
  const paper=new THREE.Mesh(shell.geometry,materials);
  paper.frustumCulled=false;
  paper.userData.paperShell=shell;
  mesh.add(paper);
  let angle=0;
  let base=0;
  let sampleRight;
  let sampleLeft;
  let attachments=[];
  let bondedVertices=new Map();
  let boundRight,boundLeft,boundWidth;
  let cosine=1,sine=0;
  function updatePins(){
    if(boundRight&&boundLeft)return;
    for(const [id,side] of glue){
      const [x,,z]=solver.rest[id];
      const sample=side==='right'?sampleRight:sampleLeft;
      const target=sample?sample(x,z):side==='right'?[x*Math.cos(angle),x*Math.sin(angle),z]:[x,0,z];
      solver.pins.set(id,[target[0],target[1],target[2]]);
    }
  }
  function sync(){
    shell.update(i=>solver.positions[i]);
  }
  // Page planes define unilateral contact, with glue particles exactly attached.
  const contactPoint=[0,0,0];
  const faceFacing=()=>hasExplicitGlueFaces?1:(properties.facing==='down'?-1:1);
  const panelNormals={
    left:(()=>{
      const normal=[
        left[1]*apex[2]-left[2]*apex[1],
        left[2]*apex[0]-left[0]*apex[2],
        left[0]*apex[1]-left[1]*apex[0],
      ];
      const length=Math.hypot(...normal)||1;
      return normal.map(value=>value/length);
    })(),
    right:(()=>{
      const normal=[
        apex[1]*right[2]-apex[2]*right[1],
        apex[2]*right[0]-apex[0]*right[2],
        apex[0]*right[1]-apex[1]*right[0],
      ];
      const length=Math.hypot(...normal)||1;
      return normal.map(value=>value/length);
    })(),
  };
  solver.projectContact=(point,vertex,finalPass)=>{
    if(boundRight&&boundLeft){
      // Book pages are world-space bodies; the mechanism uses the moving
      // spread's local origin. Glue constraints already hold their own side.
      contactPoint[0]=point[0];contactPoint[1]=point[1]+base;contactPoint[2]=point[2];
      if(finalPass||bondedVertices.get(vertex)!=='left')boundLeft.contact(contactPoint,solver.collisionRadius+boundLeft.solver.collisionRadius,faceFacing(vertex));
      if(finalPass||bondedVertices.get(vertex)!=='right')boundRight.contact(contactPoint,solver.collisionRadius+boundRight.solver.collisionRadius,faceFacing(vertex));
      point[0]=contactPoint[0];point[1]=contactPoint[1]-base;point[2]=contactPoint[2];
      return;
    }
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
    mesh,solver,properties,hasGlue,
    bindPages(rightPage,leftPage,bookWidth){
      if(boundRight!==rightPage||boundLeft!==leftPage||boundWidth!==bookWidth){
        solver.pins.clear();
        boundRight=rightPage;boundLeft=leftPage;boundWidth=bookWidth;
        attachments=[...glue].flatMap(([vertex,side])=>{
          const [x,y,z]=solver.rest[vertex];
          const page=side==='right'?rightPage:leftPage;
          const localX=side==='right'?x-bookWidth/2:x+bookWidth/2;
          // A glue tab only bonds where it overlaps the actual sheet.
          if(!page.contains(localX,z))return [];
          return [{source:solver,vertex,...page.binding(localX,z),offset:[0,-base,0],heightOffset:modifiedQuad?y-properties.position.y:0}];
        });
        bondedVertices=new Map(attachments.map(({vertex})=>[vertex,glue.get(vertex)]));
      }
      for(const attachment of attachments){
        const [a,b,c]=attachment.vertices.map(id=>attachment.target.positions[id]);
        const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
        const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
        // binding() lists both triangle halves with the same downward winding.
        const nx=uz*vy-uy*vz,ny=ux*vz-uz*vx,nz=uy*vx-ux*vy;
        const length=Math.hypot(nx,ny,nz)||1;
        const gap=(solver.collisionRadius+attachment.target.collisionRadius+glueGap)/length;
        const side=glue.get(attachment.vertex);
        if(!hasExplicitGlueFaces){
          const legacyGap=gap*faceFacing(attachment.vertex);
          attachment.offset[0]=nx*legacyGap;
          attachment.offset[1]=ny*legacyGap-base;
          attachment.offset[2]=nz*legacyGap;
        }else{
          const normal=panelNormals[side];
          const direction=glueFaceOptions.get(side)?.facing==='down'?-1:1;
          const lift=thickness*.5+.06;
          attachment.offset[0]=nx*gap+normal[0]*lift*direction;
          attachment.offset[1]=ny*gap-base+normal[1]*lift*direction+attachment.heightOffset;
          attachment.offset[2]=nz*gap+normal[2]*lift*direction;
        }
      }
      return attachments;
    },
    setWireframe(value){materials.forEach(material=>material.wireframe=value);},
    update(nextAngle,nextBase,rightSurface,leftSurface){
      angle=nextAngle;cosine=Math.cos(angle);sine=Math.sin(angle);base=nextBase;mesh.position.y=base;
      sampleRight=rightSurface;sampleLeft=leftSurface;
      updatePins();
    },
    step(){updatePins();solver.step();},
    sync,
    getState(){return solver.getState();},
    restoreState(state){const restored=solver.restoreState(state);sync();return restored;},
    dispose(){shell.geometry.dispose();materials.forEach(material=>material.dispose());},
  };
}
