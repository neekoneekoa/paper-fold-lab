import * as THREE from 'three';
import { applyPaperAppearance } from './viewport-appearance.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createVFold } from './v-fold.js';
import { DEFAULT_PAPER_THICKNESS } from './paper-shell.js';
import { createPhysicalPage } from './physical-page.js';
import BookWorker from './book-worker.js?worker&inline';
import { mechanismProperties,vFoldForms } from './mechanism-properties.js';
import { normalizeObservationView, observationViews } from './observation-view.js';
import { normalizeSimulationSettings } from './simulation-settings.ts';
import { worldAxes, worldAxisView } from './world-axes.ts';

const paperColor='#fff3df';

function makePageTexture(page){
  const canvas=document.createElement('canvas');
  canvas.width=900;
  canvas.height=640;
  const context=canvas.getContext('2d');
  context.fillStyle=paperColor;
  context.fillRect(0,0,canvas.width,canvas.height);
  context.fillStyle='#81768d';
  context.font='24px "Microsoft YaHei", sans-serif';
  context.textAlign='right';
  const symbols={star:['★','#bc7a12'],heart:['♥','#ac3155'],flower:['✿','#754caa']};
  for(const [index,id] of (page.decorations??[]).entries()){
    if(symbols[id]){
      const [glyph,color]=symbols[id];
      context.fillStyle=color;
      context.font='105px "Segoe UI Symbol", sans-serif';
      context.textAlign='center';
      context.fillText(glyph,150+index*130,165);
    }else{
      context.strokeStyle=id==='lace'?'#9b5685':'#497e9c';
      context.lineWidth=4;
      const y=id==='lace'?512:553;
      context.beginPath();
      for(let x=42;x<850;x+=30){
        context.moveTo(x-12,y);
        context.quadraticCurveTo(x,y+35,x+12,y);
        if(id==='lace'){
          context.moveTo(x+3,y+8);
          context.arc(x,y+8,3,0,Math.PI*2);
        }
      }
      context.stroke();
    }
  }
  context.fillStyle='#81768d';
  context.font='24px "Microsoft YaHei", sans-serif';
  context.textAlign='right';
  context.fillText(page.name??String(page.number),850,595,700);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}

export function openVMechanismSimulation(host,minimap,axis,{width=90,height=80,thickness=DEFAULT_PAPER_THICKNESS,pages=[],onPageChange=()=>{},onSelect=()=>{},onMetric=()=>{}}={},report=()=>{}){
  const renderer=new THREE.WebGLRenderer({antialias:true});
  const canvas=renderer.domElement;
  canvas.className='bench-sim-canvas';
  canvas.tabIndex=0;
  canvas.addEventListener('pointerdown',()=>canvas.focus({preventScroll:true}));
  canvas.setAttribute('aria-label','立体书仿真');
  host.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));

  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#222a42');
  scene.fog=new THREE.Fog('#222a42',180,520);
  const camera=new THREE.OrthographicCamera(-90,90,90,-90,.1,2400);
  const viewHalfHeight=Math.max(85,Math.max(width,height)*.95);
  camera.position.set(140,120,150);
  const orbit=new OrbitControls(camera,canvas);
  orbit.mouseButtons.LEFT=null;
  orbit.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
  orbit.update();
  scene.add(new THREE.HemisphereLight('#ffffff','#777777',1.25));
  const light=new THREE.DirectionalLight('#ffffff',1.15);
  light.position.set(-80,170,90);
  scene.add(light);
  light.castShadow=true;
  const shadowExtent=Math.max(width,height)*1.8;
  Object.assign(light.shadow.camera,{left:-shadowExtent,right:shadowExtent,top:shadowExtent,bottom:-shadowExtent,far:shadowExtent+400});
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.mapSize.set(2048,2048);
  light.shadow.normalBias=.045;
  light.shadow.bias=-.00005;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const renderTarget=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:4});
  const composer=new EffectComposer(renderer,renderTarget);
  composer.addPass(new RenderPass(scene,camera));
  const outline=new OutlinePass(new THREE.Vector2(1,1),scene,camera);
  outline.visibleEdgeColor.set('#ffd400');
  outline.hiddenEdgeColor.set('#000000');
  outline.edgeStrength=3;
  outline.edgeThickness=1;
  composer.addPass(outline);
  const outputPass=new OutputPass();
  composer.addPass(outputPass);

  const table=new THREE.Mesh(new THREE.PlaneGeometry(620,620),new THREE.MeshBasicMaterial({color:'#34415f'}));
  table.rotation.x=-Math.PI/2;
  table.position.y=-.12;
  table.receiveShadow=true;
  scene.add(table);
  const desk=new THREE.GridHelper(600,60,'#8192b6','#4a597b');
  scene.add(desk);

  const edgeMaterial=new THREE.MeshStandardMaterial({color:'#777777',roughness:.9,side:THREE.DoubleSide});
  const physicalPages=[];
  const coverMaterial=new THREE.MeshStandardMaterial({map:makePageTexture({number:'封面',objects:[]}),roughness:.86});
  const pageMeshes=[];
  const pageMaterials=[];
  const pageTextureKeys=[];
  const objectMaterial=new THREE.MeshStandardMaterial({color:'#f1d6e8',roughness:.86});
  const objectMeshes=[];
  const mechanisms=[];
  let shading='solid', mode='object';
  let selectedObject={type:'none'};
  const raycaster=new THREE.Raycaster();
  const pointer=new THREE.Vector2();
  function applyAppearance(root,paper){
    root.traverse(mesh=>{
      const shell=mesh.userData.paperShell;
      if(!shell)return;
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.geometry=mode==='collision'?shell.surface:shell.geometry;
      applyPaperAppearance(Array.isArray(mesh.material)?mesh.material:[mesh.material],shading,paper,mode==='collision',mesh.material===coverMaterial?'#bdbdbd':undefined);
    });
  }
  function syncSelection(){
    let mesh;
    if(selectedObject.type==='mechanism'){
      mesh=mechanisms.find(item=>item.id===selectedObject.id&&item.page===selectedObject.page)?.fold.mesh;
    }else if(selectedObject.type==='cover'){
      mesh=leftPage;
    }else if(selectedObject.type==='page'){
      mesh=selectedObject.page===currentPage-2?leftPage:pageMeshes[selectedObject.page]?.children[0];
    }
    outline.selectedObjects=mesh?.visible?[mesh]:[];
  }
  function setSelection(selection){
    selectedObject=selection;
    canvas.dataset.selectedObjectType=selection.type;
    canvas.dataset.selectedObjectPage=String(selection.page??'');
    canvas.dataset.selectedObjectId=String(selection.id??'');
    render();
  }
  canvas.addEventListener('click',event=>{
    const bounds=canvas.getBoundingClientRect();
    pointer.set((event.clientX-bounds.left)/bounds.width*2-1,1-(event.clientY-bounds.top)/bounds.height*2);
    raycaster.setFromCamera(pointer,camera);
    const candidates=new Map([
      [leftPage,currentPage===1?{type:'cover'}:{type:'page',page:currentPage-2}],
      ...pageMeshes.map((page,index)=>[page.children[0],{type:'page',page:index}]),
      ...mechanisms.map(item=>[item.fold.mesh.children[0],{type:'mechanism',id:item.id,page:item.page}]),
    ]);
    const visible=[...candidates.keys()].filter(mesh=>mesh.visible&&mesh.parent.visible&&
      (Array.isArray(mesh.material)?mesh.material:[mesh.material]).some(material=>material.visible&&material.opacity>0));
    for(const mesh of visible)mesh.geometry.computeBoundingSphere();
    const hit=raycaster.intersectObjects(visible,false)[0];
    const selection=hit?candidates.get(hit.object):{type:'none'};
    onSelect(selection);
    setSelection(selection);
  });
  function syncPageObjects(page,index){
    const hinge=pageMeshes[index];
    const signature=JSON.stringify(page.objects.map(data=>[data.id,data.type,data.width,data.height,data.thickness,data.visible,data.properties,data.paper]));
    if(hinge.userData.objectSignature===signature){
      page.objects.forEach((data,objectIndex)=>{
        const item=mechanisms.find(item=>item.page===index&&item.objectIndex===objectIndex);
        if(item){item.visible=data.visible;item.fold.mesh.name=data.name;item.id=data.id;}
        const object=hinge.children.find(child=>child.userData.objectIndex===objectIndex);
        if(object){object.visible=data.visible;object.name=data.name;}
      });
      return;
    }
    hinge.userData.objectSignature=signature;
    const previous=new Map();
    for(const item of mechanisms.filter(item=>item.page===index))previous.set(item.key,item.fold.getState());
    for(const object of hinge.children.slice(1))previous.set(object.userData.key,object.userData.physical.getState());
    const sheetDepth=page.objects.reduce((sum,data)=>sum+(!vFoldForms[data.type]&&data.visible?data.thickness:0),0);
    hinge.children[0].position.y=-sheetDepth;
    let sheetOffset=0;
    for(const object of hinge.children.slice(1)){
      physicalPages.splice(physicalPages.indexOf(object.userData.physical),1);
      object.userData.paperShell.geometry.dispose();object.material.dispose();
      objectMeshes.splice(objectMeshes.indexOf(object),1);
      hinge.remove(object);
    }
    for(let i=mechanisms.length-1;i>=0;i--){
      const item=mechanisms[i];
      if(item.page!==index)continue;
      scene.remove(item.fold.mesh);
      item.fold.dispose();
      mechanisms.splice(i,1);
    }
    page.objects.forEach((data,objectIndex)=>{
      const key=JSON.stringify([data.id??objectIndex,data.type,data.width,data.height,data.thickness,data.properties]);
      if(vFoldForms[data.type]){
        const fold=createVFold(width,height,thickness,objectIndex,data.properties,vFoldForms[data.type].shape);
        if(previous.has(key))fold.restoreState(previous.get(key));
        fold.mesh.name=data.name;
        applyAppearance(fold.mesh,data.properties?.paper);
        scene.add(fold.mesh);
        mechanisms.push({fold,type:data.type,page:index,objectIndex,key,id:data.id,visible:data.visible,properties:mechanismProperties(data.properties)});
      }else{
        const physical=createPhysicalPage(data.width,data.height,data.thickness,objectMaterial.clone(),data.paper);
        const object=physical.mesh;
        Object.assign(object.userData,{physical,key,objectIndex,paper:data.paper});
        applyAppearance(object,data.paper);
        physical.key=`object:${index}:${key}`;
        physicalPages.push(physical);
        if(previous.has(key))physical.restoreState(previous.get(key));
        object.position.set(width*.5,-sheetOffset,0);
        object.visible=data.visible;
        if(data.visible)sheetOffset+=data.thickness;
        object.name=data.name;
        hinge.add(object);
        objectMeshes.push(object);
      }
    });
  }
  const pageNumbers=pages.length?pages:Array.from({length:10},(_,index)=>({number:index+1,objects:[]}));
  function spreadSpacing(bookPages){
    return Math.max(...bookPages.map(page=>(page.paper?.thickness??thickness)+
      page.objects.reduce((sum,data)=>sum+(!vFoldForms[data.type]?data.thickness:0),0)))+.04;
  }
  let pageSpacing=spreadSpacing(pageNumbers);
  const pagePapers=pageNumbers.map(page=>page.paper);
  for(const page of pageNumbers){
    const texture=makePageTexture(page);
    const face=new THREE.MeshStandardMaterial({map:texture,roughness:.86,metalness:0});
    const physical=createPhysicalPage(width,height,page.paper?.thickness??thickness,face,page.paper);
    const mesh=physical.mesh;
    mesh.userData.physical=physical;
    physical.key=`page:${pageMeshes.length}`;
    physicalPages.push(physical);
    mesh.position.x=width/2;
    mesh.position.y=0;
    const hinge=new THREE.Group();
    hinge.position.y=thickness*(pageNumbers.length-page.number)*.42;
    hinge.add(mesh);
    scene.add(hinge);
    pageMeshes.push(hinge);
    pageMaterials.push(face);
    pageTextureKeys.push(JSON.stringify([page.name??String(page.number),page.decorations??[]]));
  }
  pageNumbers.forEach(syncPageObjects);
  let leftPhysical=createPhysicalPage(width,height,thickness,coverMaterial);
  let leftPage=leftPhysical.mesh;
  leftPage.userData.physical=leftPhysical;
  leftPhysical.key='left-support';
  physicalPages.push(leftPhysical);
  leftPage.position.set(-width/2,thickness/2,0);
  scene.add(leftPage);
  const spine=new THREE.Mesh(new THREE.BoxGeometry(thickness*2,height*.035,height),edgeMaterial);
  spine.position.set(0,thickness/2,0);
  scene.add(spine);

  const mapRenderer=new THREE.WebGLRenderer({antialias:true});
  minimap.append(mapRenderer.domElement);
  const extent=Math.max(width,height)*1.2;
  const mapCamera=new THREE.OrthographicCamera(-extent,extent,extent,-extent,.1,1600);
  mapCamera.position.set(120,170,130);
  mapCamera.lookAt(0,0,0);
  const axisCanvas=axis.querySelector('canvas');
  const axisContext=axisCanvas.getContext('2d');
  const directions=worldAxes.map(({key,direction,color})=>({
    vector:new THREE.Vector3(...direction),color,button:axis.querySelector('[data-view='+key+']'),
  }));
  let mapVisible=true;
  let previousPose='';
  let progress=50;
  let currentPage=1;
  let turning=false;
  let turningPage=-1;
  let animationFrame;
  let closed=false;
  let renderingClip=false;
  const physicsWorker=new BookWorker();
  let physicsRevision=0,physicsQueued=false,rebuildPhysics=false,pendingPhysicsState;
  let lastMapTime=0,receivedFrames=0;
  let physicsSettings=normalizeSimulationSettings(), settingsChanged=false;
  let pagesSignature='';

  function physicsPose(){
    return {targets:pageMeshes.map(page=>page.userData.targetAngle),
      heights:pageMeshes.map(page=>page.position.y),leftHeight:leftPage.position.y,currentPage,turningPage};
  }
  function physicsScene(){
    const bodies=[];
    for(const [index,page] of pageMeshes.entries())for(const object of page.children){
      const physical=object.userData.physical;
      bodies.push({key:physical.key,config:physical.config,page:index,position:object.position.toArray(),visible:object.visible});
    }
    bodies.push({key:leftPhysical.key,config:leftPhysical.config,page:null,position:[-width/2,0,0],visible:true});
    return {width,thickness,bodies,pose:physicsPose(),state:pendingPhysicsState,settings:physicsSettings,
      mechanisms:mechanisms.map(item=>{
        const page=pageMeshes[item.page];
        const surface=(page.children.filter(object=>object.visible&&object.userData.physical).at(-1)??page.children[0]).userData.physical;
        return {key:item.key,type:item.type,page:item.page,width,height,thickness,index:item.objectIndex,
          properties:item.properties,visible:item.visible&&item.fold.hasGlue,rightKey:surface.key,leftKey:leftPhysical.key};
      })};
  }
  function schedulePhysics(rebuild=false,state){
    rebuildPhysics ||= rebuild;
    if(state)pendingPhysicsState=state;
    if(physicsQueued)return;
    physicsQueued=true;
    queueMicrotask(()=>{
      physicsQueued=false;
      if(closed)return;
      if(rebuildPhysics||!physicsRevision){
        physicsWorker.postMessage({type:'configure',revision:++physicsRevision,scene:physicsScene()});
        rebuildPhysics=false;pendingPhysicsState=undefined;
      }else physicsWorker.postMessage({type:'pose',revision:physicsRevision,pose:physicsPose(),
        settings:settingsChanged?physicsSettings:undefined});
      settingsChanged=false;
    });
  }
  physicsWorker.onmessage=({data})=>{
    if(closed)return;
    if(data.type==='error'){report('立体书求解停止。'+data.message);return;}
    if(data.type!=='frame'||data.revision!==physicsRevision)return;
    if(renderingClip)return;
    applyPhysicsFrame(data);
    canvas.dataset.physicsSteps=String(data.steps);
    canvas.dataset.physicsFrames=String(++receivedFrames);
    canvas.dataset.physicsSleeping=String(data.sleeping);
    canvas.dataset.physicsThread='worker';
    onMetric(data.solveMs,data.sleeping);
    render();
    const now=performance.now();
    if(data.sleeping||now-lastMapTime>1000/15){renderMap();lastMapTime=now;}
  };
  function applyPhysicsFrame(data){
    const byKey=new Map(physicalPages.map(physical=>[physical.key,physical]));
    data.angles.forEach((angle,index)=>{if(pageMeshes[index])pageMeshes[index].rotation.z=angle;});
    for(const item of data.bodies){
      const physical=byKey.get(item.key);
      if(physical){physical.solver.applyFrame(item.frame);physical.sync();}
    }
    const foldsByKey=new Map(mechanisms.map(item=>[item.key,item]));
    for(const frame of data.mechanisms){
      const item=foldsByKey.get(frame.key);
      if(!item)continue;
      item.fold.mesh.position.y=pageMeshes[item.page].position.y;
      item.fold.solver.applyFrame(frame.frame);item.fold.sync();
    }
  }
  physicsWorker.onerror=()=>report('立体书后台求解停止，请重新打开工作区。');

  function arrangePages(){
    const spreadHeight=pageSpacing*(pageMeshes.length+1);
    const backingPaper=pagePapers[currentPage-2];
    const backingMaterial=currentPage===1?coverMaterial:pageMaterials[currentPage-2];
    if(JSON.stringify(leftPhysical.config.paper)!==JSON.stringify(backingPaper)){
      physicalPages.splice(physicalPages.indexOf(leftPhysical),1);
      leftPage.userData.paperShell.geometry.dispose();scene.remove(leftPage);
      leftPhysical=createPhysicalPage(width,height,backingPaper?.thickness??thickness,backingMaterial,backingPaper);
      leftPhysical.key='left-support';
      leftPage=leftPhysical.mesh;
      leftPage.userData.physical=leftPhysical;
      leftPage.position.x=-width/2;
      physicalPages.push(leftPhysical);scene.add(leftPage);
      rebuildPhysics=true;
    }
    leftPage.position.y=spreadHeight;
    leftPage.material=backingMaterial;
    applyAppearance(leftPage,backingPaper);
    pageMeshes.forEach((page,index)=>{
      const turned=index<currentPage-1;
      page.userData.targetAngle=turned?Math.PI:0;
      const distance=Math.abs(index-(currentPage-1));
      page.position.y=spreadHeight-distance*pageSpacing-(turned?pageSpacing:0);
    });
    pageMeshes[currentPage-1].userData.targetAngle=(100-progress)/100*Math.PI;
  }

  function render(){
    for(const item of mechanisms){
      // Display mechanisms from the active spread during page turns.
      item.fold.mesh.visible=item.visible&&(item.page===currentPage-1||item.page===turningPage);
      if(!item.fold.hasGlue)item.fold.mesh.position.y=pageMeshes[item.page].position.y+thickness;
    }
    syncSelection();
    if(shading!=='rendered'&&outline.selectedObjects.length)composer.render();
    else renderer.render(scene,camera);
    const pose=camera.quaternion.toArray().join();
    if(pose===previousPose)return;
    previousPose=pose;
    const inverse=camera.quaternion.clone().invert();
    axisContext.clearRect(0,0,88,88);
    for(const {vector,color,button} of directions){
      const projected=vector.clone().applyQuaternion(inverse);
      const x=44+projected.x*32;
      const y=44-projected.y*32;
      axisContext.strokeStyle=color;
      axisContext.beginPath();
      axisContext.moveTo(44,44);
      axisContext.lineTo(x,y);
      axisContext.stroke();
      button.style.left=x+'px';
      button.style.top=y+'px';
      button.style.zIndex=String(Math.round((projected.z+1)*10)+1);
    }
  }
  function renderMap(){
    if(!mapVisible)return;
    const w=minimap.clientWidth,h=minimap.clientHeight;
    if(!w||!h)return;
    if(mapRenderer.domElement.width!==w||mapRenderer.domElement.height!==h){
      mapRenderer.setSize(w,h,false);
      mapCamera.left=-extent*w/h;
      mapCamera.right=extent*w/h;
      mapCamera.updateProjectionMatrix();
    }
    mapRenderer.render(scene,mapCamera);
  }
  function setProgress(value){
    if(closed||!Number.isFinite(Number(value)))return;
    cancelAnimationFrame(animationFrame);
    turning=false;
    turningPage=-1;
    progress=Math.max(0,Math.min(100,Number(value)));
    arrangePages();
    schedulePhysics();
    report(progress===0?'书页已闭合。':progress===100?'书页已展开。':'立体书保持半开姿态。');
    render();
    renderMap();
  }
  function setPage(value){
    if(closed||!Number.isInteger(Number(value)))return;
    const next=Math.max(1,Math.min(pageMeshes.length,Number(value)));
    cancelAnimationFrame(animationFrame);
    turning=false;
    turningPage=-1;
    currentPage=next;
    arrangePages();
    schedulePhysics();
    render();
    renderMap();
  }
  function turnPage(direction){
    if(turning||!physicsSettings.enabled)return;
    const next=currentPage+direction;
    if(next<1||next>pageMeshes.length)return;
    turning=true;
    const active=pageMeshes[direction>0?currentPage-1:currentPage-2];
    turningPage=pageMeshes.indexOf(active);
    const start=active.userData.targetAngle;
    const end=direction>0?Math.PI:0;
    const began=performance.now();
    const duration=520;
    function frame(now){
      if(closed)return;
      const amount=Math.min(1,(now-began)/duration);
      const eased=amount*amount*(3-2*amount);
      active.userData.targetAngle=start+(end-start)*eased;
      schedulePhysics();
      render();
      renderMap();
      if(amount<1){animationFrame=requestAnimationFrame(frame);return;}
      setPage(next);
      setProgress(progress);
      onPageChange(currentPage);
      turning=false;
    }
    animationFrame=requestAnimationFrame(frame);
  }
  const resize=new ResizeObserver(()=>{
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);
    composer.setSize(w,h);
    camera.left=-viewHalfHeight*w/h;
    camera.right=-camera.left;
    camera.top=viewHalfHeight;
    camera.bottom=-viewHalfHeight;
    camera.updateProjectionMatrix();
    render();
    renderMap();
  });
  resize.observe(host);
  orbit.addEventListener('change',()=>{render();renderMap();});
  orbit.addEventListener('start',()=>canvas.classList.add('orbiting'));
  orbit.addEventListener('end',()=>canvas.classList.remove('orbiting'));
  setProgress(progress);

  function getCameraView(){
    return { position:camera.position.toArray(), target:orbit.target.toArray(), zoom:camera.zoom };
  }
  function setCameraView({position,target,zoom}){
    camera.position.fromArray(position);
    orbit.target.fromArray(target);
    camera.zoom=zoom;
    camera.updateProjectionMatrix();
    orbit.update();
    render();
    renderMap();
  }

  return {
    setSimulationSettings(settings){
      physicsSettings=settings;
      settingsChanged=true;
      if(!settings.enabled&&turning){
        cancelAnimationFrame(animationFrame);
        turning=false;
        turningPage=-1;
      }
      schedulePhysics();
    },
    getCameraView,
    setObservationView(view){
      const observation=normalizeObservationView(view);
      setCameraView(typeof observation==='string'
        ? {position:observationViews.get(observation).position,target:[0,0,0],zoom:1}
        : observation);
    },
    setSelection,
    getState(){
      return {
        currentPage,progress,
        cameraPosition:camera.position.toArray(),
        target:orbit.target.toArray(),
        zoom:camera.zoom,
        pageRotations:pageMeshes.map(page=>page.userData.targetAngle),
        actualRotations:pageMeshes.map(page=>page.rotation.z),
        physicalPages:receivedFrames?physicalPages.map(physical=>({key:physical.key,state:physical.getState()})):undefined,
        mechanisms:receivedFrames?mechanisms.map(item=>({key:item.key,page:item.page,state:item.fold.getState()})):undefined,
      };
    },
    restoreState(state){
      setPage(state.currentPage);
      setProgress(state.progress);
      camera.position.fromArray(state.cameraPosition);
      orbit.target.fromArray(state.target);
      camera.zoom=state.zoom;
      camera.updateProjectionMatrix();
      state.pageRotations.forEach((rotation,index)=>{
        if(pageMeshes[index]){
          pageMeshes[index].userData.targetAngle=rotation;
          pageMeshes[index].rotation.z=state.actualRotations?.[index]??rotation;
        }
      });
      state.physicalPages?.forEach(saved=>physicalPages.find(physical=>physical.key===saved.key)?.restoreState(saved.state));
      state.mechanisms?.forEach(saved=>mechanisms.find(item=>item.page===saved.page&&item.key===saved.key)?.fold.restoreState(saved.state));
      schedulePhysics(true,state);
      orbit.update();
      render();
      renderMap();
    },
    async renderOpening(output,signal,onProgress){
      const source=new BookWorker();
      const frames=[];
      const frameCount=49;
      const scale=Math.min(1,800/canvas.width);
      output.width=Math.max(1,Math.round(canvas.width*scale));
      output.height=Math.max(1,Math.round(canvas.height*scale));
      const context=output.getContext('2d');
      const snapshot={
        angles:pageMeshes.map(page=>page.rotation.z),
        bodies:physicalPages.map(physical=>({key:physical.key,frame:physical.solver.packFrame()})),
        mechanisms:mechanisms.map(({key,fold})=>({key,frame:fold.solver.packFrame()})),
      };
      renderingClip=true;
      try{
        const configuration=physicsScene();
        configuration.state=undefined;
        configuration.settings={...configuration.settings,enabled:true};
        for(let i=0;i<frameCount;i++){
          signal.throwIfAborted();
          const t=i/(frameCount-1);
          const pose={...configuration.pose,turningPage:-1,targets:[...configuration.pose.targets]};
          pose.targets[currentPage-1]=Math.PI*(1-t*t*(3-2*t));
          const frame=await new Promise((resolve,reject)=>{
            const abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            const finish=(callback,value)=>{
              signal.removeEventListener('abort',abort);
              callback(value);
            };
            source.onmessage=({data})=>data.type==='render-frame'
              ?finish(resolve,data):finish(reject,new Error(data.message));
            source.onerror=()=>finish(reject,new Error('渲染求解失败'));
            source.postMessage(i===0?{type:'render-frame',scene:{...configuration,pose},steps:240}
              :{type:'render-frame',pose,steps:8});
          });
          signal.throwIfAborted();
          applyPhysicsFrame(frame);
          render();
          context.drawImage(canvas,0,0,output.width,output.height);
          frames.push(await createImageBitmap(output));
          onProgress(i+1,frameCount);
        }
        signal.throwIfAborted();
        return frames;
      }catch(error){
        frames.forEach(frame=>frame.close());
        throw error;
      }finally{
        source.terminate();
        renderingClip=false;
        if(!closed){
          applyPhysicsFrame(snapshot);
          render();
          renderMap();
        }
      }
    },
    setProgress,
    setPage,
    nextPage(){turnPage(1);},
    previousPage(){turnPage(-1);},
    updatePages(pages){
      const signature=JSON.stringify(pages);
      if(signature===pagesSignature)return;
      pagesSignature=signature;
      pageSpacing=spreadSpacing(pages);
      pages.forEach((page,index)=>{
        const material=pageMaterials[index];
        if(!material)return;
        const name=page.name??String(page.number);
        const textureKey=JSON.stringify([name,page.decorations??[]]);
        if(pageTextureKeys[index]!==textureKey){
          const previous=material.userData.solidMap?.map??material.map;
          previous?.dispose();
          material.userData.solidMap={map:makePageTexture(page)};
          material.needsUpdate=true;
          pageTextureKeys[index]=textureKey;
        }
        const existing=pageMeshes[index].children[0];
        if(JSON.stringify(pagePapers[index])!==JSON.stringify(page.paper)){
          pagePapers[index]=page.paper;
          const physical=createPhysicalPage(width,height,page.paper?.thickness??thickness,material,page.paper);
          physical.key=existing.userData.physical.key;
          physical.mesh.userData.physical=physical;
          physical.mesh.position.copy(existing.position);
          const hinge=pageMeshes[index];
          physicalPages[physicalPages.indexOf(existing.userData.physical)]=physical;
          existing.userData.paperShell.geometry.dispose();hinge.remove(existing);
          hinge.add(physical.mesh);
          hinge.children.unshift(hinge.children.pop());
        }
        applyAppearance(pageMeshes[index].children[0],page.paper);
        syncPageObjects(page,index);
      });
      arrangePages();
      schedulePhysics(true);
      render();
      renderMap();
    },
    setDisplay({desk:showDesk=true,grid:showGrid=true,map=true,shading:nextShading='solid',mode:nextMode='object'}){
      table.visible=showDesk;
      desk.visible=showDesk&&showGrid;
      mapVisible=map;
      shading=nextShading;mode=nextMode;
      canvas.dataset.shading=shading;
      canvas.dataset.mode=mode;
      renderer.toneMapping=shading==='rendered'?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;
      renderer.shadowMap.enabled=shading==='rendered';
      desk.visible=showDesk&&showGrid&&shading!=='rendered';
      pageMeshes.forEach((page,index)=>applyAppearance(page.children[0],pagePapers[index]));
      applyAppearance(leftPage,pagePapers[currentPage-2]);
      objectMeshes.forEach(object=>applyAppearance(object,object.userData.paper));
      mechanisms.forEach(item=>applyAppearance(item.fold.mesh,item.properties.paper));
      render();
      renderMap();
    },
    setView(view){
      const offset=worldAxisView(view,220)??(view==='side'?[0,20,220]:view==='front'?[0,70,220]:[140,120,150]);
      camera.position.set(...offset);
      orbit.target.set(0,0,0);
      orbit.update();
      render();
      renderMap();
    },
    cancelDrag(){return false;},
    close(){
      closed=true;
      cancelAnimationFrame(animationFrame);
      resize.disconnect();
      orbit.dispose();
      physicsWorker.terminate();
      pageMeshes.forEach(page=>page.children[0].userData.paperShell.geometry.dispose());
      leftPage.geometry.dispose();
      objectMeshes.forEach(object=>{object.geometry.dispose();object.material.dispose();});
      mechanisms.forEach(item=>item.fold.dispose());
      objectMaterial.dispose();
      pageMeshes.forEach(mesh=>scene.remove(mesh));
      pageMaterials.forEach(material=>{(material.userData.solidMap?.map??material.map)?.dispose();material.dispose();});
      (coverMaterial.userData.solidMap?.map??coverMaterial.map)?.dispose();
      coverMaterial.dispose();
      light.shadow.dispose();
      edgeMaterial.dispose();
      spine.geometry.dispose();
      desk.geometry.dispose();
      desk.material.dispose();
      table.geometry.dispose();
      table.material.dispose();
      outline.dispose();
      outputPass.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      mapRenderer.dispose();
      mapRenderer.forceContextLoss();
      mapRenderer.domElement.remove();
    },
  };
}
