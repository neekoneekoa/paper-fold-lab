import { distance, drawMark, normalizePattern, patternMark, patternSvg } from './paper-pattern.js';

export function downloadPattern(size,pattern){
  const url=URL.createObjectURL(new Blob([patternSvg(size,pattern)],{type:'image/svg+xml'}));
  const link=document.createElement('a');
  link.href=url;link.download='PaperFold-纸样.svg';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function paintPattern(canvas,{width,height},pattern,done){
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  if(!pattern.length){done();return;}
  const image=new Image();
  image.onload=()=>done(image);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+canvas.width+'" height="'+canvas.height+'" viewBox="0 0 '+width+' '+height+'" preserveAspectRatio="none">'+pattern.map((mark,index)=>drawMark(mark,index)+(mark.type==='crease'?mark.points.map(([x,z])=>'<circle cx="'+x+'" cy="'+z+'" r=".75" fill="#2878b1"/>').join(''):'')).join('')+'</svg>';
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}

function nearMark(mark,point){
  const [a,b]=[mark.points[0],mark.points.at(-1)];
  if(mark.type==='glue')return point.every((v,i)=>v>=Math.min(a[i],b[i])-2&&v<=Math.max(a[i],b[i])+2);
  if(mark.type==='compass'||mark.type==='punch')return Math.abs(distance(a,point)-distance(a,b))<=2;
  return mark.points.slice(1).some((end,i)=>{
    const start=mark.points[i],dx=end[0]-start[0],dy=end[1]-start[1];
    const t=Math.max(0,Math.min(1,((point[0]-start[0])*dx+(point[1]-start[1])*dy)/(dx*dx+dy*dy||1)));
    return distance(point,[start[0]+dx*t,start[1]+dy*t])<=2;
  });
}

export function paperPatternGesture(tool,pattern,points,{width,height}){
  if(tool==='bucket')return [...pattern.filter(mark=>mark.type!=='bucket'),{type:'bucket',points:[[0,0],[width,height]]}];
  if(tool==='eraser'||tool==='scraper'||tool==='uncrease'){
    const point=[Math.max(0,Math.min(width,points[0][0])),Math.max(0,Math.min(height,points[0][1]))];
    const index=pattern.findLastIndex(mark=>(tool!=='scraper'||mark.type==='glue')&&(tool!=='uncrease'||mark.type==='crease')&&!mark.applied&&nearMark(mark,point));
    return index<0?null:pattern.filter((_,i)=>i!==index);
  }
  const mark=patternMark(tool,points,width,height,{freeCrease:true});
  if(!mark)return null;
  const previous=pattern;
  return normalizePattern([...previous,mark]);
}
