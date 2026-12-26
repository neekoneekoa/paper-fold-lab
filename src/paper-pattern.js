import { readStaple } from './staples.ts';
import { clipStroke, spanCrease } from './crease-mesh.js';

export const patternTools={
  pencil:['铅笔','拖出一条参考线'],
  pen:['水笔','拖动画笔迹'],
  crease:['压痕笔','拖画折痕，或拖动已有折痕和端点'],
  glue:['胶水','拖出矩形胶区'],
  knife:['小刀','拖出裁切标记'],
  ruler:['尺子','拖动测量两点间距离'],
  compass:['圆规','从圆心拖出半径'],
  punch:['打孔器','从孔中心拖出孔位标记'],
  bucket:['颜料桶','点击纸面预览底色'],
  bezier:['钢笔','拖出一段曲线'],
  clamp:['固定夹','拖出矩形区域，将纸面固定在桌上'],
  stapler:['订书机','点击重叠层装订，或按住 Shift 点选第一处'],
  edit:['编辑','拖动标记端点'],
  uncrease:['消除压痕','点击压痕擦除'],
  eraser:['橡皮','点击线条或标记移除'],
  scraper:['小刮刀','点击胶区清除'],
};
const palette={pencil:'#656565',pen:'#222222',crease:'#2878b1',glue:'#a85100',knife:'#ad2026',ruler:'#5a527c',compass:'#656565',punch:'#ad2026',bucket:'#b27634',bezier:'#403b76',clamp:'#31597e',stapler:'#35295a'};
const round=value=>Math.round(value*100)/100;
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

export function normalizePattern(value){
  if(!Array.isArray(value))return [];
  return value.slice(0,2000).filter(item=>Object.hasOwn(palette,item?.type)&&
    Array.isArray(item.points)&&item.points.length>=2&&item.points.length<=2000&&
    item.points.every(point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)))
    .map(({type,points,pressure,applied,staple})=>({type,points:points.map(point=>point.map(round)),...(type==='stapler'&&readStaple(staple)?{staple}:{}),...(['knife','punch'].includes(type)&&applied===true?{applied:true}:{}),...(type==='crease'&&Number.isFinite(pressure)?{pressure:Math.max(.1,Math.min(10,pressure))}:{})}));
}

export function patternMark(tool,points,width,height,{freeCrease=false}={}){
  const first=points[0],last=points.at(-1);
  if(!first||!last)return null;
  const moved=tool==='pen'?points.some(point=>distance(first,point)>=.25):distance(first,last)>=.25;
  if(!moved)return null;
  let ends=clipStroke(first,last,width,height);
  if(!ends||distance(...ends)<.25)return null;
  if(tool==='crease'&&freeCrease){
    const span=spanCrease(first,last,width,height);
    if(!span)return null;
    ends=clipStroke(first,last,width,height);
  }else if(tool==='crease'){
    const vertical=Math.abs(last[1]-first[1])>=Math.abs(last[0]-first[0]);
    const axis=vertical?0:1, size=vertical?width:height;
    const at=round((first[axis]+last[axis])/2);
    if(at<1||at>size-1)return null;
    ends=vertical?[[at,0],[at,height]]:[[0,at],[width,at]];
  }
  if(tool==='glue'&&(Math.abs(first[0]-last[0])<.5||Math.abs(first[1]-last[1])<.5))return null;
  const clipped=tool==='pen'?points.slice(1).flatMap((point,i)=>clipStroke(points[i],point,width,height)??[]):ends;
  return clipped.length>=2?{type:tool,points:clipped}:null;
}

export function patternCrease(pattern,{width,height}={}){
  const mark=pattern.findLast(item=>item.type==='crease');
  if(!mark)return undefined;
  const [a,b]=mark.points;
  if(a[0]===b[0]&&a[0]>0&&(width===undefined||a[0]<width))return {axis:'x',at:a[0],moving:1};
  if(a[1]===b[1]&&a[1]>0&&(height===undefined||a[1]<height))return {axis:'z',at:a[1],moving:1};
}

export function resizePattern(pattern,oldSize,newSize){
  return normalizePattern(pattern.map(({type,points,pressure,applied,staple})=>({type,pressure,applied,staple,points:points.map(([x,z])=>[
    x*newSize.width/oldSize.width,z*newSize.height/oldSize.height,
  ])})));
}

export function drawMark(mark,index){
  const {type,points}=mark;
  const [a,b]=[points[0],points.at(-1)];
  const color=palette[type];
  const attrs=' data-mark="'+index+'" stroke="'+color+'" stroke-width=".35"';
  if(type==='bucket')return '<rect width="100%" height="100%" fill="#ecd5b6"/>';
  if(type==='bezier')return '<path'+attrs+' fill="none" d="M '+a.join(' ')+' Q '+a[0]+' '+b[1]+' '+b.join(' ')+'"/>';
  if(type==='glue'||type==='clamp'){
    return '<rect'+attrs+' fill="#f3c885" fill-opacity=".7" x="'+Math.min(a[0],b[0])+'" y="'+Math.min(a[1],b[1])+'" width="'+Math.abs(a[0]-b[0])+'" height="'+Math.abs(a[1]-b[1])+'"/>';
  }
  if(type==='compass'||type==='punch'){
    return '<circle'+attrs+' fill="none" cx="'+a[0]+'" cy="'+a[1]+'" r="'+round(distance(a,b))+'"/>';
  }
  const line='<polyline'+attrs+(type==='crease'||type==='knife'&&!mark.applied?' stroke-dasharray="2 1"':'')+' fill="none" points="'+points.map(point=>point.join(',')).join(' ')+'"/>';
  if(type!=='ruler')return line;
  return line+'<text data-mark="'+index+'" fill="'+color+'" font-size="3" x="'+(a[0]+b[0])/2+'" y="'+((a[1]+b[1])/2-1)+'">'+round(distance(a,b))+' mm</text>';
}

export function patternSvg({width,height},pattern){
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+(width+10)+'mm" height="'+(height+10)+'mm" viewBox="-5 -5 '+(width+10)+' '+(height+10)+'">'+
    '<rect x="0" y="0" width="'+width+'" height="'+height+'" fill="white" stroke="#222" stroke-width=".3"/>'+
    pattern.map(drawMark).join('')+'</svg>';
}
