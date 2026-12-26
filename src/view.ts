import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { applyPaperAppearance } from './viewport-appearance.js';
import { createPaperShell } from './paper-shell.js';
import type { PaperConfig, Vec3 } from './solver.ts';
import PaperWorker from './worker.ts?worker&inline';
import type { PaperCommand } from './worker.ts';
import type { SimulationSettings } from './simulation-settings.ts';
import { paintPattern, paperPatternGesture } from './pattern-editor.js';
import { distance, patternMark, patternTools } from './paper-pattern.js';
import type { PaperFace, Staple } from './staples.ts';
import type { PaperState } from './solver.ts';
import { worldAxes, worldAxisView } from './world-axes.ts';

type PatternOptions = {
  getPattern: () => {type:string;points:number[][];pressure?:number;applied?:boolean}[];
  onPattern: (pattern: {type:string;points:number[][]}[],label:string)=>void;
  onSelect: (id:string)=>void;
  onStaple: (staple:Staple)=>void;
  onMesh: ()=>void;
  onTool: (tool:string)=>void;
  onReset: ()=>void;
  canEdit: ()=>boolean;
};

type Appearance=PaperConfig & {material?:string;texture?:string};
type Mark=ReturnType<PatternOptions['getPattern']>[number];
type PaperInput={id:string;config:Appearance;marks:Mark[];state?:PaperState & {mesh:string}};
type SceneBook={id:string;dimensions:{width:number;height:number;thickness:number};state?:{progress?:number}};
type Frame =
  | {type:'mesh';id:string;mesh:string;indices:number[];rest:number[];positions:number[];held:boolean}
  | {type:'stapled';staple?:Staple}
  | {type:'frame';papers:{id:string;mesh:string;positions:Float32Array;held:boolean}[];blocked:null | 'table' | 'paper';solveMs:number};

export function openPaperSimulation(host: HTMLElement, minimap: HTMLElement, axis: HTMLElement, initial:PaperInput[], keep: () => boolean, report: (text: string) => void, metric: (ms: number) => void, actions: PatternOptions, initialBooks:SceneBook[]=[]) {
  let config=initial[0]?.config??{width:80,height:80,thickness:.1};
  const renderer=new THREE.WebGLRenderer({antialias:true});
  const worker=new PaperWorker();
  const canvas=renderer.domElement;
  canvas.className='bench-sim-canvas';
  canvas.tabIndex=0;
  canvas.classList.toggle('folding',Boolean(config.crease||config.creaseSegment||config.foldSegments?.length));
  canvas.setAttribute('aria-label','实时纸张仿真');
  host.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#222a42');
  scene.fog=new THREE.Fog('#222a42',178,540);
  const camera=new THREE.OrthographicCamera(-90,90,90,-90,.1,2500);
  const viewHalfHeight=Math.max(75,Math.max(config.width,config.height)*.85);
  camera.position.set(125,110,140).multiplyScalar(Math.max(1,Math.max(config.width,config.height)/90));
  const orbit=new OrbitControls(camera,canvas);
  canvas.style.removeProperty('cursor');
  orbit.mouseButtons.LEFT=null;
  orbit.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
  orbit.update();
  scene.add(new THREE.HemisphereLight('#ffffff','#777777',1.25));
  const light=new THREE.DirectionalLight('#ffffff',1.15);
  light.position.set(-80,160,50);
  scene.add(light);
  const table=new THREE.Mesh(new THREE.PlaneGeometry(620,620),new THREE.MeshBasicMaterial({color:'#34415f'}));
  table.rotation.x=-Math.PI/2;
  table.position.y=-.12;
  scene.add(table);
  const desk=new THREE.GridHelper(600,60,'#8192b6','#4a597b');
  scene.add(desk);
  const border=new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-56,.015,-56),new THREE.Vector3(56,.015,-56),
    new THREE.Vector3(56,.015,56),new THREE.Vector3(-56,.015,56),
  ]);
  const matBorder=new THREE.LineLoop(border,new THREE.LineBasicMaterial({color:'#a7add2'}));
  scene.add(matBorder);
  function createPaper(input:PaperInput){
    const surface=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
    const rendered=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshStandardMaterial({color:'#fff3df'}));
    rendered.frustumCulled=false;
    const wire=new THREE.Mesh(surface.geometry,new THREE.MeshBasicMaterial({color:'#766454',wireframe:true,transparent:true,opacity:.18}));
    wire.frustumCulled=false;
    scene.add(rendered,wire);
    const canvas=document.createElement('canvas');
    canvas.width=1024;canvas.height=1024;
    const texture=new THREE.CanvasTexture(canvas);
    texture.colorSpace=THREE.SRGBColorSpace;
    surface.userData.paperId=input.id;
    return {...input,surface,rendered,wire,canvas,texture,revision:0,reference:[] as number[],
      shell:undefined as ReturnType<typeof createPaperShell>|undefined,mesh:'',held:input.state?.held??false};
  }
  // The left support stays flat while the right page rotates about the shared spine.
  const books=new Map<string,{group:THREE.Group;hinge:THREE.Group;progress:number}>();
  let selectedBook:string|null=null;
  function setBookProgress(book:ReturnType<typeof books.get>,value:number){
    if(!book)return;
    book.progress=Math.max(0,Math.min(100,value));
    book.hinge.rotation.z=(100-book.progress)/100*Math.PI;
  }
  function addBook(input:SceneBook){
    const {width,height,thickness}=input.dimensions;
    const group=new THREE.Group(),hinge=new THREE.Group();
    const geometry=new THREE.BoxGeometry(width,thickness,height);
    const material=new THREE.MeshStandardMaterial({color:'#fff3df',roughness:.86});
    const left=new THREE.Mesh(geometry,material),right=new THREE.Mesh(geometry,material);
    const base=2*thickness;
    left.position.set(-width/2,base-thickness,0);
    right.position.x=width/2;
    hinge.position.y=base;
    hinge.add(right);
    group.add(left,hinge);
    scene.add(group);
    const book={group,hinge,progress:100};
    books.set(input.id,book);
    setBookProgress(book,input.state?.progress??100);
  }
  function removeBook(id:string){
    const book=books.get(id);
    if(!book)return;
    const left=book.group.children[0] as THREE.Mesh<THREE.BoxGeometry,THREE.MeshStandardMaterial>;
    scene.remove(book.group);
    left.geometry.dispose();
    left.material.dispose();
    books.delete(id);
    if(selectedBook===id)selectedBook=null;
  }
  initialBooks.forEach(addBook);
  const papers=new Map(initial.map(input=>[input.id,createPaper(input)]));
  let active=papers.values().next().value!;
  let tool='hand';
  let selectOnly=false;
  const paperPlane=new THREE.Plane(new THREE.Vector3(0,1,0),-config.thickness/2);
  const projected=new THREE.Vector3();
  let gesture: {id:number;points:number[][];adjust?:{start:number[];points:number[][];index:number;pressure?:number;mark:Mark}}|undefined;
  let stapleStart:PaperFace|undefined;
  let staplePending=false;
  const mapRenderer=new THREE.WebGLRenderer({antialias:true});
  minimap.append(mapRenderer.domElement);
  const extent=Math.max(config.width,config.height)*.9;
  const mapCamera=new THREE.OrthographicCamera(-extent,extent,extent,-extent,.1,1600);
  mapCamera.position.set(110,150,125);mapCamera.lookAt(0,0,0);
  const axisCanvas=axis.querySelector('canvas')!;
  const axisContext=axisCanvas.getContext('2d')!;
  const directions=worldAxes.map(({key,direction,color})=>({
    vector:new THREE.Vector3(...direction),color,button:axis.querySelector<HTMLButtonElement>('[data-view='+key+']')!,
  }));
  let mapVisible=true;
  let shading='solid', mode='object', paperVisible=true;
  function refreshDisplay(paper:typeof active){
    const collision=mode==='collision';
    paper.rendered.visible=paperVisible&&!collision;
    paper.surface.visible=paperVisible&&mode!=='texture'&&!collision;
    paper.wire.visible=paperVisible&&(collision||mode==='edit');
    paper.wire.material.color.set(collision?'#f6a43f':'#766454');
    paper.wire.material.opacity=collision?1:.38;
    applyPaperAppearance([paper.rendered.material],shading,paper.config);
  }
  function disposePaper(paper:typeof active){
    paper.revision++;
    scene.remove(paper.wire,paper.rendered);
    paper.texture.dispose();
    paper.surface.geometry.dispose();paper.surface.material.dispose();
    paper.wire.material.dispose();
    paper.rendered.geometry.dispose();paper.rendered.material.dispose();
  }
  function selectPaper(id:string){
    const paper=papers.get(id);
    if(!paper)return;
    active?.rendered.material.emissive.set(0);
    if(paper!==active){
      gesture=pendingGrab=undefined;
      if(pointer!==null)finish(true);
    }
    active=paper;config=paper.config;
    paperPlane.constant=-config.thickness/2;
    active.rendered.material.emissive.set('#18243b');
    render();
  }
  let previousView='';
  function render(){
    renderer.render(scene,camera);
    const pose=camera.quaternion.toArray().join();
    if(pose!==previousView){
      previousView=pose;
      const inverse=camera.quaternion.clone().invert();
      axisContext.clearRect(0,0,88,88);
      for(const {vector,color,button} of directions){
        const projected=vector.clone().applyQuaternion(inverse);
        const x=44+projected.x*32,y=44-projected.y*32;
        axisContext.strokeStyle=color;axisContext.beginPath();axisContext.moveTo(44,44);axisContext.lineTo(x,y);axisContext.stroke();
        button.style.left=x+'px';button.style.top=y+'px';button.style.zIndex=String(Math.round((projected.z+1)*10)+1);
      }
    }
  }
  function renderMap(){
    if(!mapVisible)return;
    const w=minimap.clientWidth,h=minimap.clientHeight;
    if(!w||!h)return;
    if(mapRenderer.domElement.width!==w||mapRenderer.domElement.height!==h){
      mapRenderer.setSize(w,h,false);
      mapCamera.left=-extent*w/h;mapCamera.right=extent*w/h;mapCamera.updateProjectionMatrix();
    }
    mapRenderer.render(scene,mapCamera);
  }
  const resize=new ResizeObserver(()=>{
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);camera.left=-viewHalfHeight*w/h;camera.right=-camera.left;camera.top=viewHalfHeight;camera.bottom=-viewHalfHeight;camera.updateProjectionMatrix();render();renderMap();
  });
  resize.observe(host);
  orbit.addEventListener('change',render);
  orbit.addEventListener('start',()=>canvas.classList.add('orbiting'));
  orbit.addEventListener('end',()=>canvas.classList.remove('orbiting'));

  const send=(command: PaperCommand)=>worker.postMessage(command);
  const ray=new THREE.Raycaster();
  const point=new THREE.Vector3();
  const plane=new THREE.Plane();
  let pointer: number | null=null;
  let simulationEnabled=true;
  let blocked: null | 'table' | 'paper'=null;
  let angleDriving=false;
  let angleTarget: Vec3 | undefined;
  function aim(event: PointerEvent) {
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
  }
  function hits(event:PointerEvent){
    aim(event);
    return ray.intersectObjects([...papers.values()].filter(p=>p.surface.visible&&p.mesh).map(p=>p.surface));
  }
  function faceOf(hit:THREE.Intersection):PaperFace|undefined{
    const paper=papers.get(hit.object.userData.paperId);
    if(!paper||!hit.face||hit.faceIndex==null)return;
    const attr=paper.surface.geometry.getAttribute('position');
    const [a,b,c]=[hit.face.a,hit.face.b,hit.face.c].map(id=>new THREE.Vector3().fromBufferAttribute(attr,id));
    const weights=THREE.Triangle.getBarycoord(hit.point,a,b,c,new THREE.Vector3());
    if(weights&&hit.uv)return {id:paper.id,mesh:paper.mesh,index:hit.faceIndex,weights:weights.toArray(),uv:hit.uv.toArray()};
  }
  function stapleAt(event:PointerEvent,intersections:THREE.Intersection[]){
    if(staplePending||!actions.canEdit()||!intersections.length)return;
    const top=intersections[0],first=faceOf(top);
    if(!first)return;
    if(stapleStart){
      if(stapleStart.id===first.id&&stapleStart.index===first.index){
        report('请点选另一个纸面，或按 Esc 取消装订。');
        return;
      }
    }else{
      const second=event.shiftKey?undefined:intersections.slice(1).find(hit=>hit.distance-top.distance<=4&&
        (hit.object!==top.object||!!hit.uv&&!!top.uv&&hit.uv.distanceTo(top.uv)>.002));
      stapleStart=first;
      if(!second){report('已选第一处。请点选附近的第二处纸面。');return;}
      const face=faceOf(second);
      if(!face)return;
      staplePending=true;send({type:'staple',faces:[first,face]});
      return;
    }
    staplePending=true;send({type:'staple',faces:[stapleStart,first]});
  }
  function onLine([a,b]:number[][],p:number[]){
    const dx=b[0]-a[0],dz=b[1]-a[1];
    const t=((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1);
    return t>=0&&t<=1&&distance(p,[a[0]+t*dx,a[1]+t*dz])<=2;
  }
  function paperPoint(event:PointerEvent){
    if(!active?.surface.visible||!active.mesh)return;
    aim(event);
    const uv=ray.intersectObject(active.surface)[0]?.uv;
    if(uv)return [uv.x*config.width,(1-uv.y)*config.height];
    const [x,z]=config.origin??[0,0];
    return ray.ray.intersectPlane(paperPlane,projected)?[projected.x-x+config.width/2,projected.z-z+config.height/2]:undefined;
  }
  function showMarks(preview?:Mark|null,paper=active){
    if(!paper)return;
    const revision=++paper.revision;
    const marks=paper.marks.filter(mark=>mark!==gesture?.adjust?.mark);
    if(preview)marks.push(preview);
    paintPattern(paper.canvas,paper.config,marks,image=>{
      if(revision!==paper.revision)return;
      if(image)paper.canvas.getContext('2d')!.drawImage(image,0,0);
      paper.texture.needsUpdate=true;
      const material=paper.rendered.material;
      const map=marks.length?paper.texture:null;
      if(material.map!==map){material.map=map;material.needsUpdate=true;}
      render();renderMap();
    });
  }
  const menu=document.createElement('div');
  menu.className='fold-paper-menu';
  menu.hidden=true;
  const reset=document.createElement('button');
  reset.type='button';reset.textContent='重置纸张位置';
  reset.onclick=()=>{resetPaper(config.crease);actions.onReset();report('纸张已恢复到初始位置。');};
  menu.append(reset);host.append(menu);
  let rightStart: {x:number;y:number;hit:boolean}|undefined;
  canvas.addEventListener('contextmenu',event=>event.preventDefault());
  canvas.addEventListener('pointerdown',event=>{
    menu.hidden=true;
    if(event.button===2){
      rightStart={x:event.clientX,y:event.clientY,hit:Boolean(hits(event).length)};
      return;
    }
    if(event.button!==0||pointer!==null||gesture||!active)return;
    const intersections=hits(event);
    const hit=intersections[0];
    if(tool==='stapler'){event.stopImmediatePropagation();canvas.focus();stapleAt(event,intersections);return;}
    if(!hit?.face&&tool==='hand')return;
    if(hit)selectPaper(hit.object.userData.paperId);
    actions.onSelect(active.id);
    if(tool!=='hand'){
      if(!actions.canEdit())return;
      const p=paperPoint(event);
      if(!p)return;
      gesture={id:event.pointerId,points:[p]};
      if(tool==='crease'||tool==='edit'){
        const mark=actions.getPattern().findLast(item=>!item.applied&&(tool==='crease'?item.type==='crease'&&(item.points.some(point=>distance(p,point)<=3)||onLine(item.points,p)):!['bucket','stapler'].includes(item.type)&&item.points.some(point=>distance(p,point)<=3)));
        if(mark){
          const [a,b]=mark.points;
          const index=distance(p,a)<=3?0:distance(p,b)<=3?1:-1;
          const dx=b[0]-a[0],dz=b[1]-a[1];
          const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1)));
          if(index>=0||distance(p,[a[0]+t*dx,a[1]+t*dz])<=2){
            gesture.adjust={start:p,points:mark.points,index,pressure:mark.pressure,mark};
          }
        }
      }
      event.stopImmediatePropagation();
      canvas.setPointerCapture(event.pointerId);
      canvas.focus();
      return;
    }
    if(!simulationEnabled||selectOnly||!hit)return;
    pendingGrab={id:event.pointerId,x:event.clientX,y:event.clientY,hit};
    event.stopImmediatePropagation();
    canvas.setPointerCapture(event.pointerId);
    canvas.focus();
  },true);
  let pendingGrab: {id:number;x:number;y:number;hit:THREE.Intersection}|undefined;
  function beginGrab(event:PointerEvent,hit:THREE.Intersection){
    if(!hit.face)return;
    if(angleDriving){send({type:'release',keep:true});angleDriving=false;angleTarget=undefined;}
    aim(event);
    const attr=active.surface.geometry.getAttribute('position');
    const {axis,at,moving}=config.crease??{axis:'x',at:0,moving:1};
    const coordinate=axis==='x'?0:2, half=(axis==='x'?config.width:config.height)/2;
    const candidates=[hit.face.a,hit.face.b,hit.face.c].filter(id=>{
      if(!config.crease)return true;
      return (active.reference[id*3+coordinate]+half-at)*moving>1e-5;
    });
    if(!candidates.length){report('这一侧固定在桌面。请拖动折线另一侧。');return;}
    const vertex=candidates.reduce((a,b)=>{
      point.fromBufferAttribute(attr,a);const distance=point.distanceToSquared(hit.point);
      return point.fromBufferAttribute(attr,b).distanceToSquared(hit.point)<distance?b:a;
    });
    const grip=new THREE.Vector3().fromBufferAttribute(attr,vertex);
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()),grip);
    const anchor=ray.ray.intersectPlane(plane,new THREE.Vector3());
    if(!anchor)return;
    offset.copy(grip).sub(anchor);
    event.stopImmediatePropagation();
    pointer=event.pointerId;canvas.setPointerCapture(pointer);
    canvas.focus();orbit.enabled=false;canvas.classList.add('dragging');
    send({type:'grab',id:active.id,vertex,target:grip.toArray()});
  }
  function adjustCrease(adjust:NonNullable<NonNullable<typeof gesture>['adjust']>,point:number[]){
    const {index,start,pressure}=adjust;
    const points=adjust.points.map(p=>[...p]);
    if(index>=0)points[index]=point;
    else for(const [i,size] of [[0,config.width],[1,config.height]]){
      const low=Math.min(points[0][i],points[1][i]),high=Math.max(points[0][i],points[1][i]);
      const delta=Math.max(-low,Math.min(size-high,point[i]-start[i]));
      points.forEach(p=>p[i]+=delta);
    }
    const mark=patternMark(adjust.mark.type,points,config.width,config.height,{freeCrease:true});
    return mark?{...mark,pressure}:null;
  }
  const offset=new THREE.Vector3();
  canvas.addEventListener('pointermove',event=>{
    if(rightStart&&Math.hypot(event.clientX-rightStart.x,event.clientY-rightStart.y)>4)rightStart=undefined;
    if(gesture?.id===event.pointerId){
      const p=paperPoint(event);
      if(!p)return;
      if(gesture.adjust){gesture.points[1]=p;showMarks(adjustCrease(gesture.adjust,p));return;}
      const points=tool==='pen'?gesture.points:gesture.points.slice(0,1);
      if(tool==='pen'&&points.length>=1999)return;
      points.push(p);
      gesture.points=points;
      if(!['bucket','eraser','scraper','uncrease','edit'].includes(tool))showMarks(patternMark(tool,points,config.width,config.height,{freeCrease:true}));
      return;
    }
    if(pendingGrab?.id===event.pointerId&&Math.hypot(event.clientX-pendingGrab.x,event.clientY-pendingGrab.y)>4){
      const {hit}=pendingGrab;
      pendingGrab=undefined;
      beginGrab(event,hit);
    }
    if(pointer!==event.pointerId)return;
    aim(event);
    if(ray.ray.intersectPlane(plane,point))send({type:'move',target:point.add(offset).toArray()});
  });
  function finish(cancel: boolean) {
    if(pointer===null)return;
    const id=pointer;
    pointer=null;orbit.enabled=true;blocked=null;canvas.classList.remove('dragging','blocked');
    if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    if(cancel){send({type:'cancel'});report('已取消抓取。');}
    else{
      const hold=keep();
      send({type:'release',keep:hold});
      report(hold?'已保持当前试纸姿态。':'已释放抓点，纸张继续受重力与折痕约束。');
    }
  }
  canvas.addEventListener('pointerup',event=>{
    if(event.button===2){
      if(rightStart&&(rightStart.hit||tool!=='hand')&&Math.hypot(event.clientX-rightStart.x,event.clientY-rightStart.y)<=4){
        const rect=host.getBoundingClientRect();
        menu.replaceChildren();
        function option(title:string,run:()=>void){
          const button=document.createElement('button');button.type='button';button.textContent=title;
          button.onclick=()=>{menu.hidden=true;run();canvas.focus();};menu.append(button);
        }
        if(tool==='hand'){
          const hit=hits(event)[0];
          if(hit)actions.onSelect(hit.object.userData.paperId);
          option('选择工具',()=>{selectOnly=true;report('选择工具 · 左键选中纸张。');});
          option('抓取纸张',()=>{selectOnly=false;report('手工具 · 左键拖动纸张。');});
          menu.append(reset);
        }else{
          const actionsByTool:Record<string,string[][]>={crease:[['添加压痕','crease'],['消除压痕','uncrease']],uncrease:[['添加压痕','crease'],['消除压痕','uncrease']],glue:[['添加胶区','glue'],['清除胶区','scraper']],knife:[['标记切割线','knife'],['擦除标记','eraser']]};
          for(const [label,next] of actionsByTool[tool]??[['编辑端点','edit'],['擦除标记','eraser']])option(label,()=>actions.onTool(next));
        }
        menu.hidden=false;
        menu.style.left=Math.max(0,Math.min(event.clientX-rect.left,rect.width-menu.offsetWidth))+'px';
        menu.style.top=Math.max(0,Math.min(event.clientY-rect.top,rect.height-menu.offsetHeight))+'px';
        menu.querySelector('button')?.focus();
      }
      rightStart=undefined;
      return;
    }
    if(pendingGrab?.id===event.pointerId)pendingGrab=undefined;
    if(gesture?.id===event.pointerId){
      const p=paperPoint(event);
      const points=p?[...gesture.points,p]:gesture.points;
      const adjust=gesture.adjust;
      gesture=undefined;
      const mark=adjust&&points.length>1?adjustCrease(adjust,points.at(-1)!):null;
      const next=adjust?(mark?actions.getPattern().map(item=>item===adjust.mark?mark:item):null):tool==='edit'?null:paperPatternGesture(tool,actions.getPattern(),points,config);
      if(next&&actions.canEdit())actions.onPattern(next,patternTools[tool][0]);
      showMarks();
    }
    if(pointer===event.pointerId)finish(false);
  });
  menu.addEventListener('keydown',event=>{if(event.key==='Escape'){menu.hidden=true;canvas.focus();}});
  canvas.addEventListener('lostpointercapture',event=>{
    if(pendingGrab?.id===event.pointerId)pendingGrab=undefined;
    if(gesture?.id===event.pointerId){gesture=undefined;showMarks();}
    if(pointer===event.pointerId)finish(true);
  });
  function updateGeometry(paper:typeof active){
    const vertices=paper.surface.geometry.getAttribute('position');
    paper.shell?.update(i=>[vertices.getX(i),vertices.getY(i),vertices.getZ(i)]);
    paper.surface.geometry.computeBoundingSphere();
  }
  worker.onmessage=({data}:MessageEvent<Frame>)=>{
    if(data.type==='stapled'){
      staplePending=false;
      if(tool!=='stapler'||!stapleStart)return;
      stapleStart=undefined;
      if(data.staple){actions.onStaple(data.staple);report('已装订两个纸面。可在修改器中移除装订。');}
      else report('无法装订这两个点。请选取相距 12 mm 以内的两处纸面。');
      return;
    }
    if(data.type==='mesh'){
      const paper=papers.get(data.id);
      if(!paper)return;
      paper.mesh=data.mesh;paper.reference=data.rest;paper.held=data.held;
      const uvs:number[]=[];
      for(let i=0;i<data.rest.length;i+=3)uvs.push(data.rest[i]/paper.config.width+.5,.5-data.rest[i+2]/paper.config.height);
      paper.shell=createPaperShell(data.rest.length/3,[data.indices],paper.config.thickness,uvs);
      paper.surface.geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
      paper.rendered.geometry.dispose();
      paper.rendered.geometry=paper.shell.geometry;
      paper.surface.geometry.setIndex(data.indices);
      paper.surface.geometry.setAttribute('position',new THREE.Float32BufferAttribute(data.positions,3));
      updateGeometry(paper);
      actions.onMesh();
    }else{
      let changed=false;
      for(const frame of data.papers){
        const paper=papers.get(frame.id);
        if(!paper||paper.mesh!==frame.mesh)continue;
        const attr=paper.surface.geometry.getAttribute('position');
        if(!attr)return;
        if(!paper.held||!frame.held||attr.array.some((value,i)=>value!==frame.positions[i])){
          attr.array.set(frame.positions);attr.needsUpdate=true;
          updateGeometry(paper);changed=true;
        }
        paper.held=frame.held;
      }
      metric(data.solveMs);
      if((pointer!==null||angleDriving)&&blocked!==data.blocked){
        blocked=data.blocked;canvas.classList.toggle('blocked',!!blocked);
        report(blocked==='paper'?'接触下层纸 · 已限制继续下压。向上或反向拖动可退出。':blocked==='table'?'接触桌面 · 向上拖动可继续。':'正在调整纸面。');
      }
      if(!changed)return;
    }
    render();renderMap();
  };
  worker.onerror=()=>report('实时求解停止，请退出后重新打开试纸。');
  function paperState(paper:typeof active){
    const attr=paper.surface.geometry.getAttribute('position');
    if(!attr||!paper.mesh)return;
    const positions=Array.from({length:attr.count},(_,i)=>[attr.getX(i),attr.getY(i),attr.getZ(i)] as Vec3);
    return {mesh:paper.mesh,positions,velocities:positions.map(()=>[0,0,0] as Vec3),held:paper.held};
  }
  function resetPaper(crease: PaperConfig['crease'],meshSettings:Partial<Appearance>={},preservePose=false){
    if(!active)return;
    menu.hidden=true;
    gesture=pendingGrab=undefined;
    if(pointer!==null)finish(true);
    angleDriving=false;angleTarget=undefined;
    const state=preservePose?paperState(active):undefined;
    active.reference=[];active.mesh='';stapleStart=undefined;
    config=active.config={...config,crease,...meshSettings};
    send({type:'start',id:active.id,config,state});
    paperPlane.constant=-config.thickness/2;
    refreshDisplay(active);
    canvas.focus();
  }
  for(const paper of papers.values()){
    send({type:'start',id:paper.id,config:paper.config,state:paper.state});
    showMarks(null,paper);
  }
  return {
    resetPaper,
    selectPaper,
    addBook(input:SceneBook){addBook(input);render();renderMap();},
    removeBook(id:string){removeBook(id);render();renderMap();},
    selectBook(id:string|null){selectedBook=id;},
    setProgress(value:number){
      if(selectedBook)setBookProgress(books.get(selectedBook),value);
      render();renderMap();
    },
    addPaper(input:PaperInput){
      const paper=createPaper(input);
      papers.set(input.id,paper);
      refreshDisplay(paper);
      showMarks(null,paper);
      send({type:'start',id:input.id,config:input.config,state:input.state});
      selectPaper(input.id);
      const [x,z]=paper.config.origin??[0,0];
      const shift=new THREE.Vector3(x,0,z).sub(orbit.target);
      camera.position.add(shift);orbit.target.add(shift);orbit.update();
    },
    removePaper(id:string){
      const paper=papers.get(id);
      if(!paper)return;
      if(stapleStart?.id===id)stapleStart=undefined;
      papers.delete(id);
      if(active===paper)active=papers.values().next().value!;
      disposePaper(paper);
      send({type:'remove',id});
      render();renderMap();
    },
    getPaperStates(){
      return [...papers.values()].flatMap(paper=>{
        const state=paperState(paper);
        return state?[[paper.id,state] as const]:[];
      });
    },
    stapleStatus(staple:Staple){
      return staple.faces.every(face=>!papers.get(face.id)?.mesh||papers.get(face.id)?.mesh===face.mesh);
    },
    setStaples(staples:Staple[]){send({type:'staples',staples});},
    refreshMarks(marks:Mark[],id=active?.id){
      const paper=papers.get(id);
      if(!paper)return;
      paper.marks=marks;
      showMarks(null,paper);
    },
    setTool(next:string){
      menu.hidden=true;
      gesture=pendingGrab=undefined;
      tool=next;stapleStart=undefined;
      selectOnly=false;
      canvas.dataset.tool=next;
      if(next==='stapler')report('点击重叠纸面自动装订，或按住 Shift 点选第一处，再点第二处。');
      showMarks();
    },
    setSimulationSettings(settings:SimulationSettings){
      simulationEnabled=settings.enabled;
      if(!simulationEnabled){
        finish(false);
        if(angleDriving){send({type:'release',keep:false});angleDriving=false;angleTarget=undefined;}
        blocked=null;canvas.classList.remove('blocked');
      }
      send({type:'settings',settings});
    },
    setPaperAppearance(paper: typeof config){
      Object.assign(config,paper);
      refreshDisplay(active);
      showMarks();
    },
    setDisplay(display: {paper:boolean;desk:boolean;grid:boolean;shading:string;mode:string;map:boolean}){
      if((!display.paper||display.mode==='collision'||display.mode==='texture')&&pointer!==null)finish(true);
      shading=display.shading;
      mode=display.mode;
      canvas.dataset.shading=shading;
      canvas.dataset.mode=mode;
      paperVisible=display.paper;
      for(const paper of papers.values())refreshDisplay(paper);
      renderer.toneMapping=shading==='rendered'?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;
      table.visible=matBorder.visible=display.desk;desk.visible=display.desk&&display.grid;
      mapVisible=display.map;
      render();renderMap();
    },
    setView(view: string){
      const offset=worldAxisView(view,210)??(view==='side'?[0,12,210]:[125,110,140]);
      camera.position.set(...offset as Vec3).add(orbit.target);orbit.update();render();
    },
    aimFold(degrees: number){
      const reference=active?.reference;
      if(!reference)return;
      if(!simulationEnabled||!config.crease||!reference.length||pointer!==null)return;
      const angle=degrees*Math.PI/180;
      const axis=config.crease.axis==='x'?0:2;
      const half=(axis===0?config.width:config.height)/2;
      const edge=half*config.crease.moving;
      const vertex=(reference.findIndex((value,i)=>i%3===axis&&Math.abs(value-edge)<1e-5)-axis)/3;
      if(vertex<0)return;
      const origin=config.crease.at-half;
      const reach=edge-origin;
      angleTarget=[reference[vertex*3],config.thickness/2+Math.sin(angle)*Math.abs(reach),reference[vertex*3+2]];
      angleTarget[axis]=origin+Math.cos(angle)*reach;
      if(angleDriving)send({type:'move',target:angleTarget});
      else {send({type:'grab',id:active.id,vertex,target:angleTarget});angleDriving=true;}
    },
    finishAngle(){
      if(!angleDriving)return;
      angleDriving=false;angleTarget=undefined;
      const hold=keep();
      send({type:'release',keep:hold});
      report(hold?'已保持当前试纸姿态。':'纸张继续受重力与折痕约束。');
    },
    cancelDrag(){
      if(stapleStart){stapleStart=undefined;report('已取消装订选点。');return true;}
      if(angleDriving){angleDriving=false;angleTarget=undefined;send({type:'cancel'});report('已取消折叠目标。');return true;}
      if(pointer===null)return false;finish(true);return true;},
    close(){
      menu.remove();
      worker.terminate();resize.disconnect();orbit.dispose();
      for(const paper of papers.values())disposePaper(paper);
      for(const id of books.keys())removeBook(id);
      desk.geometry.dispose();desk.material.dispose();
      table.geometry.dispose();table.material.dispose();
      border.dispose();matBorder.material.dispose();
      renderer.dispose();renderer.forceContextLoss();canvas.remove();
      mapRenderer.dispose();mapRenderer.forceContextLoss();mapRenderer.domElement.remove();
    },
  };
}
