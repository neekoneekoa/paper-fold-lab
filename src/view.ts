import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { applyPaperAppearance } from './viewport-appearance.js';
import { createPaperShell } from './paper-shell.js';
import type { PaperConfig, Vec3 } from './solver.ts';
import PaperWorker from './worker.ts?worker&inline';
import type { PaperCommand } from './worker.ts';
import type { SimulationSettings } from './simulation-settings.ts';
import { worldAxes, worldAxisView } from './world-axes.ts';

type Frame =
  | {type:'mesh';indices:number[];positions:number[]}
  | {type:'frame';positions:Float32Array;blocked:null | 'table' | 'paper';solveMs:number};

export function openPaperSimulation(host: HTMLElement, minimap: HTMLElement, axis: HTMLElement, config: PaperConfig & {material?:string;texture?:string}, keep: () => boolean, report: (text: string) => void, metric: (ms: number) => void) {
  const renderer=new THREE.WebGLRenderer({antialias:true});
  const worker=new PaperWorker();
  const canvas=renderer.domElement;
  canvas.className='bench-sim-canvas';
  canvas.tabIndex=0;
  canvas.classList.toggle('folding',!!config.crease);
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
  const creaseGeometry=new THREE.BufferGeometry();
  const creaseLine=new THREE.Line(creaseGeometry,new THREE.LineDashedMaterial({color:'#9c3d76',dashSize:2,gapSize:1}));
  creaseLine.frustumCulled=false;
  scene.add(creaseLine);
  const surface=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const renderedPaper=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshStandardMaterial({color:'#fff3df'}));
  renderedPaper.frustumCulled=false;
  scene.add(renderedPaper);
  let shell: ReturnType<typeof createPaperShell> | undefined;
  const wire=new THREE.Mesh(surface.geometry,new THREE.MeshBasicMaterial({color:'#766454',wireframe:true,transparent:true,opacity:.18}));
  wire.frustumCulled=false;
  scene.add(wire);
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
  let shading='solid', mode='object', paperAppearance=config;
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
  canvas.addEventListener('pointerdown',event=>{
    if(!simulationEnabled||event.button!==0||pointer!==null||!surface.visible||!surface.geometry.hasAttribute('position'))return;
    if(angleDriving){send({type:'release',keep:true});angleDriving=false;angleTarget=undefined;}
    aim(event);
    const hit=ray.intersectObject(surface)[0];
    if(!hit?.face)return;
    const attr=surface.geometry.getAttribute('position');
    const {axis,at,moving}=config.crease??{axis:'x',at:0,moving:1};
    const coordinate=axis==='x'?0:2, half=(axis==='x'?config.width:config.height)/2;
    const candidates=[hit.face.a,hit.face.b,hit.face.c].filter(id=>{
      if(!config.crease)return true;
      return (reference[id*3+coordinate]+half-at)*moving>1e-5;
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
    send({type:'grab',vertex,target:grip.toArray()});
  },true);
  const offset=new THREE.Vector3();
  canvas.addEventListener('pointermove',event=>{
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
  canvas.addEventListener('pointerup',event=>{if(pointer===event.pointerId)finish(false);});
  canvas.addEventListener('lostpointercapture',event=>{if(pointer===event.pointerId)finish(true);});
  let reference: number[]=[];
  worker.onmessage=({data}:MessageEvent<Frame>)=>{
    if(data.type==='mesh'){
      reference=data.positions;
      report(config.crease?'已选中线。拖动右半张，或调整折叠目标。':'左键拖动纸面，右键转视角。');
      if(config.crease){
        const x=config.crease.at-config.width/2;
        creaseGeometry.setFromPoints([
          new THREE.Vector3(x,config.thickness/2+.24,-config.height/2),
          new THREE.Vector3(x,config.thickness/2+.24,config.height/2),
        ]);
        creaseLine.computeLineDistances();
      }
      const uvs:number[]=[];
      for(let i=0;i<data.positions.length;i+=3)uvs.push(data.positions[i]/config.width+.5,.5-data.positions[i+2]/config.height);
      shell=createPaperShell(data.positions.length/3,[data.indices],config.thickness,uvs);
      renderedPaper.geometry.dispose();
      renderedPaper.geometry=shell.geometry;
      surface.geometry.setIndex(data.indices);
      surface.geometry.setAttribute('position',new THREE.Float32BufferAttribute(data.positions,3));
    }else{
      const attr=surface.geometry.getAttribute('position');
      if(!attr)return;
      attr.array.set(data.positions);attr.needsUpdate=true;
      metric(data.solveMs);
      if((pointer!==null||angleDriving)&&blocked!==data.blocked){
        blocked=data.blocked;canvas.classList.toggle('blocked',!!blocked);
        report(blocked==='paper'?'接触下层纸 · 已限制继续下压。向上或反向拖动可退出。':blocked==='table'?'接触桌面 · 向上拖动可继续。':'正在调整纸面。');
      }
    }
    const vertices=surface.geometry.getAttribute('position');
    shell?.update(i=>[vertices.getX(i),vertices.getY(i),vertices.getZ(i)]);
    surface.geometry.computeBoundingSphere();
    render();renderMap();
  };
  worker.onerror=()=>report('实时求解停止，请退出后重新打开试纸。');
  send({type:'start',config});
  return {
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
      paperAppearance=paper;
      applyPaperAppearance([renderedPaper.material],shading,paperAppearance);
      render();renderMap();
    },
    setDisplay(display: {paper:boolean;desk:boolean;grid:boolean;shading:string;mode:string;map:boolean}){
      if((!display.paper||display.mode==='collision'||display.mode==='texture')&&pointer!==null)finish(true);
      shading=display.shading;
      mode=display.mode;
      canvas.dataset.shading=shading;
      canvas.dataset.mode=mode;
      const collision=mode==='collision';
      renderedPaper.visible=display.paper&&!collision;
      surface.visible=display.paper&&mode!=='texture'&&!collision;
      creaseLine.visible=display.paper&&!collision;
      wire.visible=display.paper&&(collision||mode==='edit');
      wire.material.color.set(collision?'#f6a43f':'#766454');
      wire.material.opacity=collision?1:.38;
      applyPaperAppearance([renderedPaper.material],shading,paperAppearance);
      renderer.toneMapping=shading==='rendered'?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;
      table.visible=matBorder.visible=display.desk;desk.visible=display.desk&&display.grid;
      mapVisible=display.map;
      render();renderMap();
    },
    setView(view: string){
      const offset=worldAxisView(view,210)??(view==='side'?[0,12,210]:[125,110,140]);
      camera.position.set(offset[0],offset[1],offset[2]);orbit.target.set(0,0,0);orbit.update();render();
    },
    aimFold(degrees: number){
      if(!simulationEnabled||!config.crease||!reference.length||pointer!==null)return;
      const angle=degrees*Math.PI/180, half=config.width/2;
      const vertex=reference.findIndex((value,i)=>i%3===0&&Math.abs(value-half)<1e-5)/3;
      if(vertex<0)return;
      angleTarget=[Math.cos(angle)*half,config.thickness/2+Math.sin(angle)*half,reference[vertex*3+2]];
      if(angleDriving)send({type:'move',target:angleTarget});
      else {send({type:'grab',vertex,target:angleTarget});angleDriving=true;}
    },
    finishAngle(){
      if(angleDriving)report('正在维持折叠目标。Esc 取消，或拖动纸面继续调整。');
    },
    cancelDrag(){
      if(angleDriving){angleDriving=false;angleTarget=undefined;send({type:'cancel'});report('已取消折叠目标。');return true;}
      if(pointer===null)return false;finish(true);return true;},
    close(){
      worker.terminate();resize.disconnect();orbit.dispose();
      surface.geometry.dispose();surface.material.dispose();wire.material.dispose();
      renderedPaper.geometry.dispose();renderedPaper.material.dispose();
      desk.geometry.dispose();desk.material.dispose();
      table.geometry.dispose();table.material.dispose();
      border.dispose();matBorder.material.dispose();
      creaseGeometry.dispose();creaseLine.material.dispose();
      renderer.dispose();renderer.forceContextLoss();canvas.remove();
      mapRenderer.dispose();mapRenderer.forceContextLoss();mapRenderer.domElement.remove();
    },
  };
}
