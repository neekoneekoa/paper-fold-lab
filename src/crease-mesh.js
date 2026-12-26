// Intersect the line through the two handles with the sheet boundary.
export function spanCrease(a,b,width,height){
  const [dx,dz]=[b[0]-a[0],b[1]-a[1]];
  if(Math.hypot(dx,dz)<.25)return;
  let lo=-Infinity,hi=Infinity;
  for(const [i,d,size] of [[0,dx,width],[1,dz,height]]){
    if(Math.abs(d)<1e-8){
      if(a[i]<=.01||a[i]>=size-.01)return;
      continue;
    }
    const p=-a[i]/d,q=(size-a[i])/d;
    lo=Math.max(lo,Math.min(p,q));hi=Math.min(hi,Math.max(p,q));
  }
  if(!(hi>lo))return;
  const points=[lo,hi].map(t=>[a[0]+t*dx,a[1]+t*dz]);
  if(Math.hypot(points[1][0]-points[0][0],points[1][1]-points[0][1])<1)return;
  return points;
}

export function creaseMesh(width,height,thickness,subdivisions,segment){
  const [a,b]=segment??[[0,-2],[width,-2]];
  const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
  const signed=([x,z])=>((b[0]-a[0])*(z-a[1])-(b[1]-a[1])*(x-a[0]))/length;
  const positions=[],triangles=[],creases=[],lookup=new Map(),edges=new Set();
  const eps=1e-7;
  function vertex(p){
    const key=p.map(v=>v.toFixed(7)).join(',');
    if(!lookup.has(key)){
      lookup.set(key,positions.length);
      positions.push([p[0]-width/2,thickness/2,p[1]-height/2]);
    }
    return lookup.get(key);
  }
  function patch(face,side){
    const polygon=[];
    for(let i=0;i<face.length;i++){
      const p=face[i],q=face[(i+1)%face.length],sp=signed(p)*side,sq=signed(q)*side;
      if(sp>=-eps)polygon.push(p);
      if(sp*sq<0&&Math.abs(sp)>eps&&Math.abs(sq)>eps){
        const t=sp/(sp-sq);
        polygon.push(p.map((v,j)=>v+(q[j]-v)*t));
      }
    }
    if(polygon.length<3)return;
    const ids=polygon.map(vertex);
    for(let i=1;i<ids.length-1;i++)triangles.push(ids[0],ids[i],ids[i+1]);
    for(let i=0;i<ids.length;i++){
      const j=(i+1)%ids.length;
      if(Math.abs(signed(polygon[i]))>eps||Math.abs(signed(polygon[j]))>eps)continue;
      const pair=[ids[i],ids[j]].sort((u,v)=>u-v),key=pair.join(':');
      if(!edges.has(key)){edges.add(key);creases.push(pair);}
    }
  }
  const face=p=>{
    const distances=p.map(signed);
    if(distances.every(d=>d>=-eps)||distances.every(d=>d<=eps))patch(p,distances.some(d=>d>eps)?1:-1);
    else {patch(p,1);patch(p,-1);}
  };
  const n=Math.max(2,Math.min(16,Math.round(subdivisions)));
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const p=[x*width/n,z*height/n],q=[(x+1)*width/n,z*height/n];
    const r=[x*width/n,(z+1)*height/n],s=[(x+1)*width/n,(z+1)*height/n];
    face([p,r,q]);face([q,r,s]);
  }
  return {positions,triangles,creases};
}

export function clipStroke(a,b,width,height){
  let lo=0,hi=1;
  for(const [i,size] of [[0,width],[1,height]]){
    const d=b[i]-a[i];
    if(Math.abs(d)<1e-8){
      if(a[i]<0||a[i]>size)return;
      continue;
    }
    const p=-a[i]/d,q=(size-a[i])/d;
    lo=Math.max(lo,Math.min(p,q));hi=Math.min(hi,Math.max(p,q));
  }
  if(hi<lo)return;
  return [lo,hi].map(t=>a.map((v,i)=>Math.max(0,Math.min(i===0?width:height,v+(b[i]-v)*t))));
}

export function throughCut(points,width,height){
  const [a,b]=points;
  const span=spanCrease(a,b,width,height);
  if(!span)return;
  return span.every((p,i)=>Math.hypot(p[0]-points[i][0],p[1]-points[i][1])<=.025)?span:undefined;
}

export function cutMesh(mesh,width,height,cuts,holes=[],folds=[]){
  const epsilon=1e-7;
  const planeFor=([a,b])=>{
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
    return ([x,,z])=>(dx*(z+height/2-a[1])-dz*(x+width/2-a[0]))/length;
  };
  const planes=cuts.map(planeFor);
  const foldPlanes=folds.map(planeFor);
  const holePlanes=holes.map(({center,radius})=>Array.from({length:16},(_,i)=>{
    const angle=(i+.5)*Math.PI/8;
    return ([x,,z])=>radius*Math.cos(Math.PI/16)-(x+width/2-center[0])*Math.cos(angle)-(z+height/2-center[1])*Math.sin(angle);
  }));
  const originalCreases=(mesh.creases??[]).map(([a,b])=>[mesh.positions[a],mesh.positions[b]]);
  const positions=[],triangles=[],creases=[],index=new Map(),edges=new Set();
  function clip(poly,distance,side){
    const result=[];
    poly.forEach((p,i)=>{
      const q=poly[(i+1)%poly.length],a=distance(p)*side,b=distance(q)*side;
      if(a>=-epsilon)result.push(p);
      if((a>epsilon&&b< -epsilon)||(a< -epsilon&&b>epsilon)){
        const t=a/(a-b);
        result.push(p.map((v,j)=>v+(q[j]-v)*t));
      }
    });
    return result;
  }
  function insert(poly,region){
    const ids=poly.map(p=>{
      const key=region+':'+p.map(v=>Math.round(v*1e7)).join(',');
      if(!index.has(key)){index.set(key,positions.length);positions.push(p);}
      return index.get(key);
    });
    for(let i=1;i<ids.length-1;i++){
      const [a,b,c]=[poly[0],poly[i],poly[i+1]];
      if(Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))>epsilon)triangles.push(ids[0],ids[i],ids[i+1]);
    }
    ids.forEach((u,i)=>{
      const v=ids[(i+1)%ids.length],key=[u,v].sort((a,b)=>a-b).join(':');
      if(edges.has(key))return;
      const onSegment=(p,a,b)=>{
        const dx=b[0]-a[0],dz=b[2]-a[2],x=p[0]-a[0],z=p[2]-a[2];
        const t=(x*dx+z*dz)/(dx*dx+dz*dz);
        return Math.abs(x*dz-z*dx)<epsilon&&t>=-epsilon&&t<=1+epsilon;
      };
      if(foldPlanes.some(plane=>Math.abs(plane(positions[u]))<epsilon&&Math.abs(plane(positions[v]))<epsilon)||originalCreases.some(([a,b])=>onSegment(positions[u],a,b)&&onSegment(positions[v],a,b))){
        edges.add(key);creases.push([u,v]);
      }
    });
  }
  for(let i=0;i<mesh.triangles.length;i+=3){
    let parts=[{poly:mesh.triangles.slice(i,i+3).map(id=>mesh.positions[id]),region:''}];
    for(const plane of planes)parts=parts.flatMap(({poly,region})=>[-1,1].flatMap(side=>{
      const next=clip(poly,plane,side);
      return next.length>=3&&next.some(p=>plane(p)*side>epsilon)?[{poly:next,region:region+(side>0?'1':'0')}]:[];
    }));
    for(const plane of foldPlanes)parts=parts.flatMap(({poly,region})=>[-1,1].flatMap(side=>{
      const next=clip(poly,plane,side);
      return next.length>=3&&next.some(p=>plane(p)*side>epsilon)?[{poly:next,region}]:[];
    }));
    for(const hole of holePlanes)parts=parts.flatMap(({poly,region})=>{
      const outside=[];
      for(const plane of hole){
        if(!poly.length)break;
        const fragment=clip(poly,plane,-1);
        if(fragment.length>=3&&fragment.some(p=>plane(p)<-epsilon))outside.push({poly:fragment,region});
        poly=clip(poly,plane,1);
      }
      return outside;
    });
    parts.forEach(({poly,region})=>insert(poly,region));
  }
  return {positions,triangles,creases};
}
