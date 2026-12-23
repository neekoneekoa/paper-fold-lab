import * as THREE from 'three';

export const DEFAULT_PAPER_THICKNESS=.1;

// Keep the simulation on the midsurface and render two offset faces with a closed rim.
export function createPaperShell(vertexCount, parts, thickness, uvs){
  const geometry=new THREE.BufferGeometry();
  const surface=new THREE.BufferGeometry();
  const middle=new THREE.Float32BufferAttribute(new Float32Array(vertexCount*3),3);
  const position=new THREE.Float32BufferAttribute(new Float32Array(vertexCount*6),3);
  surface.setAttribute('position',middle);
  surface.setIndex(parts.flat());
  geometry.setAttribute('position',position);
  if(uvs)geometry.setAttribute('uv',new THREE.Float32BufferAttribute([...uvs,...uvs],2));

  const boundary=new Map();
  const groups=parts.map((indices,material)=>{
    const back=[];
    for(let i=0;i<indices.length;i+=3){
      const [a,b,c]=indices.slice(i,i+3);
      back.push(a+vertexCount,c+vertexCount,b+vertexCount);
      for(const [from,to] of [[a,b],[b,c],[c,a]]){
        const key=from<to?from+':'+to:to+':'+from;
        if(boundary.has(key))boundary.delete(key);
        else boundary.set(key,{from,to,material});
      }
    }
    return [...indices,...back];
  });
  const rim=groups.map(()=>[]);
  for(const {from,to,material} of boundary.values()){
    rim[material].push(to,from,from+vertexCount,to,from+vertexCount,to+vertexCount);
  }
  const indices=[];
  groups.forEach((face,material)=>{
    if(groups.length>1){
      geometry.addGroup(indices.length,face.length,material);
      geometry.addGroup(indices.length+face.length,rim[material].length,material);
    }
    indices.push(...face,...rim[material]);
  });
  geometry.setIndex(indices);

  geometry.addEventListener('dispose',()=>surface.dispose());
  surface.addGroup(0,surface.index.count,0);
  return {geometry,surface,update(readVertex){
    for(let i=0;i<vertexCount;i++)middle.setXYZ(i,...readVertex(i));
    middle.needsUpdate=true;
    surface.computeVertexNormals();
    const normals=surface.getAttribute('normal');
    for(let i=0;i<vertexCount;i++){
      const x=middle.getX(i),y=middle.getY(i),z=middle.getZ(i);
      const dx=normals.getX(i)*thickness/2,dy=normals.getY(i)*thickness/2,dz=normals.getZ(i)*thickness/2;
      position.setXYZ(i,x+dx,y+dy,z+dz);
      position.setXYZ(i+vertexCount,x-dx,y-dy,z-dz);
    }
    position.needsUpdate=true;
    geometry.computeVertexNormals();
  }};
}

export function paperOpacity(value){
  const opacity=Number(value??1);
  return Number.isFinite(opacity)?Math.max(0,Math.min(1,opacity)):1;
}

export function setPaperOpacity(material,value){
  const opacity=paperOpacity(value);
  const transparent=opacity<1;
  if(material.transparent!==transparent)material.needsUpdate=true;
  material.opacity=opacity;
  material.transparent=transparent;
  material.depthWrite=!transparent;
  material.visible=opacity>0;
}
