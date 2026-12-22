import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createVFold } from './v-fold.js';
import { DEFAULT_PAPER_THICKNESS, setPaperOpacity } from './paper-shell.js';
import { createPhysicalPage } from './physical-page.js';
import BookWorker from './book-worker.js?worker&inline';
import { mechanismProperties,vFoldForms } from './mechanism-properties.js';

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
  context.fillText(page.name??String(page.number),850,595,700);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}

export function openVMechanismSimulation(host,minimap,axis,{width=90,height=80,thickness=DEFAULT_PAPER_THICKNESS,pages=[],onPageChange=()=>{},onMetric=()=>{}}={},report=()=>{}){
  const renderer=new THREE.WebGLRenderer({antialias:true});
  const canvas=renderer.domElement;
  canvas.className='bench-sim-canvas';
  canvas.setAttribute('aria-label','立体书仿真');
  host.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));

  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#222a42');
  scene.fog=new THREE.Fog('#222a42',180,520);
  const camera=new THREE.PerspectiveCamera(42,1,.1,2400);
  camera.position.set(140,120,150);
  const orbit=new OrbitControls(camera,canvas);
  orbit.mouseButtons.LEFT=null;
  orbit.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
  orbit.update();
  scene.add(new THREE.HemisphereLight('#fff8e9','#67837a',2.4));
  const light=new THREE.DirectionalLight('#ffffff',2.2);
  light.position.set(-80,170,90);
  scene.add(light);

  const table=new THREE.Mesh(new THREE.PlaneGeometry(620,620),new THREE.MeshBasicMaterial({color:'#34415f'}));
  table.rotation.x=-Math.PI/2;
  table.position.y=-.12;
  scene.add(table);
  const desk=new THREE.GridHelper(600,60,'#8192b6','#4a597b');
  scene.add(desk);

  const edgeMaterial=new THREE.MeshStandardMaterial({color:'#d6bda6',roughness:.9,side:THREE.DoubleSide});
  const physicalPages=[];
  const coverMaterial=new THREE.MeshStandardMaterial({map:makePageTexture({number:'封面',objects:[]}),roughness:.86});
  const pageMeshes=[];
  const pageMaterials=[];
  const pageNames=[];
  const objectMaterial=new THREE.MeshStandardMaterial({color:'#f1d6e8',roughness:.86});
  const objectMeshes=[];
  const mechanisms=[];
  let wireframe=false;
  let selectedObject={type:'page',page:0};
  const selectionMaterials=new Map();
  function clearSelection(){
    for(const [material,base] of selectionMaterials){
      material.emissive.setHex(base.color);
      material.emissiveIntensity=base.intensity;
    }
    selectionMaterials.clear();
  }
  function highlightObject(object){
    object?.traverse(child=>{
      if(!child.isMesh)return;
      const materials=Array.isArray(child.material)?child.material:[child.material];
      for(const material of materials){
        if(!material.emissive)return;
        selectionMaterials.set(material,{color:material.emissive.getHex(),intensity:material.emissiveIntensity});
        material.emissive.set('#287cff');
        material.emissiveIntensity=.85;
      }
    });
  }
  function syncSelection(){
    clearSelection();
    if(selectedObject.type==='mechanism'){
      const item=mechanisms.find(candidate=>candidate.id===selectedObject.id&&candidate.page===selectedObject.page);
      if(item)highlightObject(item.fold.mesh);
      return;
    }
    highlightObject(pageMeshes[selectedObject.page]?.children[0]);
  }
  function syncPageObjects(page,index){
    const hinge=pageMeshes[index];
    const signature=JSON.stringify(page.objects.map(data=>[data.id,data.type,data.width,data.height,data.thickness,data.visible,data.properties]));
    if(hinge.userData.objectSignature===signature){
      page.objects.forEach((data,objectIndex)=>{
        const item=mechanisms.find(item=>item.page===index&&item.objectIndex===objectIndex);
        if(item){item.visible=data.visible;item.fold.mesh.name=data.name;item.id=data.id;}
        const object=hinge.children.find(child=>child.userData.objectIndex===objectIndex);
        if(object){object.visible=data.visible;object.name=data.name;}
      });
      syncSelection();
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
      object.geometry.dispose();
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
        fold.setWireframe(wireframe);
        scene.add(fold.mesh);
        mechanisms.push({fold,type:data.type,page:index,objectIndex,key,id:data.id,visible:data.visible,properties:mechanismProperties(data.properties)});
      }else{
        const physical=createPhysicalPage(data.width,data.height,data.thickness,objectMaterial);
        const object=physical.mesh;
        object.userData={physical,key,objectIndex};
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
    syncSelection();
  }
  const pageNumbers=pages.length?pages:Array.from({length:10},(_,index)=>({number:index+1,objects:[]}));
  const pageSpacing=Math.max(...pageNumbers.map(page=>thickness+
    page.objects.reduce((sum,data)=>sum+(!vFoldForms[data.type]?data.thickness:0),0)))+.04;
  for(const page of pageNumbers){
    const texture=makePageTexture(page);
    const face=new THREE.MeshStandardMaterial({map:texture,roughness:.86,metalness:0});
    setPaperOpacity(face,page.opacity);
    const physical=createPhysicalPage(width,height,thickness,face);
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
    pageNames.push(page.name??String(page.number));
  }
  pageNumbers.forEach(syncPageObjects);
  const leftPhysical=createPhysicalPage(width,height,thickness,coverMaterial);
  const leftPage=leftPhysical.mesh;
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
  const directions=[
    {key:'x',vector:new THREE.Vector3(1,0,0),color:'#d5d8e2'},
    {key:'y',vector:new THREE.Vector3(0,0,-1),color:'#a8dc8b'},
    {key:'z',vector:new THREE.Vector3(0,1,0),color:'#8cbaff'},
  ].map(item=>({...item,button:axis.querySelector('[data-view='+item.key+']')}));
  let mapVisible=true;
  let previousPose='';
  let progress=50;
  let currentPage=1;
  let turning=false;
  let turningPage=-1;
  let animationFrame;
  let closed=false;
  const physicsWorker=new BookWorker();
  let physicsRevision=0,physicsQueued=false,rebuildPhysics=false,pendingPhysicsState;
  let lastMapTime=0,receivedFrames=0;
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
    return {width,thickness,bodies,pose:physicsPose(),state:pendingPhysicsState,
      mechanisms:mechanisms.map(item=>{
        const page=pageMeshes[item.page];
        const surface=page.children.filter(object=>object.visible&&object.userData.physical).at(-1).userData.physical;
        return {key:item.key,type:item.type,page:item.page,width,height,thickness,index:item.objectIndex,
          properties:item.properties,visible:item.visible,rightKey:surface.key,leftKey:leftPhysical.key};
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
      }else physicsWorker.postMessage({type:'pose',revision:physicsRevision,pose:physicsPose()});
    });
  }
  physicsWorker.onmessage=({data})=>{
    if(closed)return;
    if(data.type==='error'){report('立体书求解停止。'+data.message);return;}
    if(data.type!=='frame'||data.revision!==physicsRevision)return;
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
    canvas.dataset.physicsSteps=String(data.steps);
    canvas.dataset.physicsFrames=String(++receivedFrames);
    canvas.dataset.physicsSleeping=String(data.sleeping);
    canvas.dataset.physicsThread='worker';
    onMetric(data.solveMs,data.sleeping);
    render();
    const now=performance.now();
    if(data.sleeping||now-lastMapTime>1000/15){renderMap();lastMapTime=now;}
  };
  physicsWorker.onerror=()=>report('立体书后台求解停止，请重新打开工作区。');

  function arrangePages(){
    const spreadHeight=pageSpacing*(pageMeshes.length+1);
    leftPage.position.y=spreadHeight;
    leftPage.material=currentPage===1?coverMaterial:pageMaterials[currentPage-2];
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
    }
    renderer.render(scene,camera);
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
    if(turning)return;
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
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    render();
    renderMap();
  });
  resize.observe(host);
  orbit.addEventListener('change',()=>{render();renderMap();});
  orbit.addEventListener('start',()=>canvas.classList.add('orbiting'));
  orbit.addEventListener('end',()=>canvas.classList.remove('orbiting'));
  setProgress(progress);

  return {
    setSelection(selection){
      selectedObject={...selection};
      canvas.dataset.selectedObjectType=selectedObject.type;
      canvas.dataset.selectedObjectPage=String(selectedObject.page??'');
      canvas.dataset.selectedObjectId=String(selectedObject.id??'');
      syncSelection();
      render();
      renderMap();
    },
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
    setProgress,
    setPage,
    nextPage(){turnPage(1);},
    previousPage(){turnPage(-1);},
    setPageOpacity(index,opacity){
      if(!pageMaterials[index])return;
      setPaperOpacity(pageMaterials[index],opacity);
      render();
      renderMap();
    },
    updatePages(pages){
      const signature=JSON.stringify(pages.map(page=>({name:page.name,opacity:page.opacity,objects:page.objects.map(data=>({id:data.id,name:data.name,type:data.type,width:data.width,height:data.height,thickness:data.thickness,visible:data.visible,properties:data.properties}))})));
      if(signature===pagesSignature)return;
      pagesSignature=signature;
      pages.forEach((page,index)=>{
        const material=pageMaterials[index];
        if(!material)return;
        setPaperOpacity(material,page.opacity);
        const name=page.name??String(page.number);
        if(pageNames[index]!==name){
          material.map.dispose();material.map=makePageTexture(page);material.needsUpdate=true;
          pageNames[index]=name;
        }
        syncPageObjects(page,index);
      });
      schedulePhysics(true);
      render();
      renderMap();
    },
    setDisplay({desk:showDesk=true,grid:showGrid=true,map=true,wire=false}){
      table.visible=showDesk;
      desk.visible=showDesk&&showGrid;
      mapVisible=map;
      objectMaterial.wireframe=wire;
      coverMaterial.wireframe=wire;
      pageMaterials.forEach(material=>material.wireframe=wire);
      wireframe=wire;
      mechanisms.forEach(item=>item.fold.setWireframe(wire));
      render();
      renderMap();
    },
    setView(view){
      const offset=view==='top'||view==='z'?[0,220,.01]:view==='x'?[220,0,0]:view==='y'?[0,0,-220]:view==='side'?[0,20,220]:view==='front'?[0,70,220]:[140,120,150];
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
      pageMeshes.forEach(page=>page.children[0].geometry.dispose());
      leftPage.geometry.dispose();
      objectMeshes.forEach(object=>object.geometry.dispose());
      mechanisms.forEach(item=>item.fold.dispose());
      objectMaterial.dispose();
      pageMeshes.forEach(mesh=>scene.remove(mesh));
      pageMaterials.forEach(material=>{material.map?.dispose();material.dispose();});
      coverMaterial.map.dispose();
      coverMaterial.dispose();
      edgeMaterial.dispose();
      spine.geometry.dispose();
      desk.geometry.dispose();
      desk.material.dispose();
      table.geometry.dispose();
      table.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      mapRenderer.dispose();
      mapRenderer.forceContextLoss();
      mapRenderer.domElement.remove();
    },
  };
}
