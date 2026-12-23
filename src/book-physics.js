import * as THREE from 'three';
import { PaperSolver } from './solver.ts';
import { createPhysicalPage } from './physical-page.js';
import { createVFold } from './v-fold.js';
import { vFoldForms } from './mechanism-properties.js';
import { normalizeSimulationSettings } from './simulation-settings.ts';

// The worker owns the same physical bodies as the viewport, keyed across edits.
export class BookPhysics {
  bodies=new Map();
  mechanisms=new Map();
  angles=[];
  targets=[];
  pose;
  steps=0;
  sleeping=false;
  quietSteps=0;
  material=new THREE.MeshBasicMaterial();
  settings=normalizeSimulationSettings();

  configure({bodies,mechanisms,width,thickness,pose,state,settings=this.settings}){
    this.width=width;
    this.thickness=thickness;
    const retain=new Set(bodies.map(body=>body.key));
    for(const [key,body] of this.bodies)if(!retain.has(key)){
      body.physical.mesh.geometry.dispose();this.bodies.delete(key);
    }
    for(const descriptor of bodies){
      let body=this.bodies.get(descriptor.key);
      if(body&&JSON.stringify(body.physical.config)!==JSON.stringify(descriptor.config)){
        body.physical.mesh.geometry.dispose();this.bodies.delete(descriptor.key);body=undefined;
      }
      if(!body){
        const {width,height,thickness}=descriptor.config;
        const physical=createPhysicalPage(width,height,thickness,this.material,descriptor.config.paper);
        const parent=new THREE.Group();parent.add(physical.mesh);
        body={physical,parent};this.bodies.set(descriptor.key,body);
      }
      body.descriptor=descriptor;
      body.physical.mesh.position.fromArray(descriptor.position);
      const saved=state?.physicalPages?.find(saved=>saved.key===descriptor.key);
      if(saved)body.physical.restoreState(saved.state);
    }
    const retainMechanisms=new Set(mechanisms.map(item=>item.key));
    for(const [key,item] of this.mechanisms)if(!retainMechanisms.has(key)){
      item.fold.dispose();this.mechanisms.delete(key);
    }
    for(const descriptor of mechanisms){
      let item=this.mechanisms.get(descriptor.key);
      if(!item){
        const {width,height,thickness,index,properties}=descriptor;
        const fold=createVFold(width,height,thickness,index,properties,vFoldForms[descriptor.type??'v-fold'].shape);
        item={fold};this.mechanisms.set(descriptor.key,item);
      }
      item.descriptor=descriptor;
      const saved=state?.mechanisms?.find(saved=>saved.page===descriptor.page&&saved.key===descriptor.key);
      if(saved)item.fold.restoreState(saved.state);
    }
    if(state?.actualRotations)this.angles=[...state.actualRotations];
    this.setPose(pose);
    this.setSimulationSettings(settings);
    if(!this.settings.enabled){
      if(!state?.actualRotations&&this.steps===0)this.angles=[...this.targets];
      for(const {physical,parent,descriptor} of this.bodies.values()){
        const page=descriptor.page;
        parent.position.y=page===null?pose.leftHeight:pose.heights[page];
        parent.rotation.z=page===null?0:this.angles[page];
        physical.update(false,-Infinity);
      }
    }
    this.sleeping=false;this.quietSteps=0;
  }

  setSimulationSettings(settings){
    this.settings=normalizeSimulationSettings(settings);
    for(const {physical} of this.bodies.values())physical.solver.setSimulationSettings(this.settings);
    for(const {fold} of this.mechanisms.values())fold.solver.setSimulationSettings(this.settings);
    this.sleeping=false;this.quietSteps=0;
  }

  setPose(pose){
    if(JSON.stringify(pose)===JSON.stringify(this.pose))return;
    this.pose=pose;
    this.targets=pose.targets;
    this.targets.forEach((_,index)=>{this.angles[index]??=0;});
    this.sleeping=false;this.quietSteps=0;
  }

  step(){
    if(!this.settings.enabled||this.sleeping||!this.pose)return false;
    let moving=false;
    this.targets.forEach((target,i)=>{
      const delta=target-this.angles[i];
      moving ||= Math.abs(delta)>1e-6;
      this.angles[i]+=Math.max(-.025,Math.min(.025,delta));
    });
    const solvers=[],attachments=[],movingPages=[];
    const leftPage=[...this.bodies.values()].find(body=>body.descriptor.page===null)?.physical;
    const foldClearance=new Map();
    for(const {descriptor} of this.mechanisms.values())if(descriptor.visible){
      const paperThickness=descriptor.properties?.paper?.thickness??this.thickness;
      foldClearance.set(descriptor.page,Math.max(foldClearance.get(descriptor.page)??0,4*paperThickness));
    }
    for(const body of this.bodies.values()){
      const {physical,parent,descriptor}=body;
      const {page,visible}=descriptor;
      const isLeft=page===null;
      parent.position.y=isLeft?this.pose.leftHeight:this.pose.heights[page];
      parent.rotation.z=isLeft?0:this.angles[page];
      // Raise the turning sheet near closure so the glued layers have room.
      if(!isLeft&&(page===this.pose.currentPage-1||page===this.pose.turningPage)){
        // The shut spread needs room for two folded panels and two glue tabs.
        const clearance=descriptor.config.thickness+(foldClearance.get(page)??0);
        parent.position.y+=clearance*(1-Math.cos(this.angles[page]))/2;
      }
      const active=visible&&!isLeft&&(page===this.pose.currentPage-1||page===this.pose.turningPage);
      physical.update(active,isLeft?-Infinity:Math.min(parent.position.y,this.pose.leftHeight)-this.thickness,
        active?leftPage:null);
      solvers.push(physical.solver);
      if(active||isLeft)movingPages.push(physical.solver);
    }
    for(const item of this.mechanisms.values()){
      const {fold,descriptor}=item;
      const {page,rightKey,leftKey,visible}=descriptor;
      if(!visible||(page!==this.pose.currentPage-1&&page!==this.pose.turningPage))continue;
      const right=this.bodies.get(rightKey)?.physical,left=this.bodies.get(leftKey)?.physical;
      if(!right||!left)continue;
      fold.update(this.angles[page],this.pose.heights[page]);
      attachments.push(...fold.bindPages(right,left,this.width));
      solvers.push(fold.solver);
    }
    const before=solvers.map(solver=>solver.positions.map(p=>[...p]));
    const collisions=[];
    for(let i=0;i<movingPages.length;i++)for(let j=i+1;j<movingPages.length;j++){
      const a=movingPages[i],b=movingPages[j];
      collisions.push({a,b,thickness:a.collisionRadius+b.collisionRadius});
    }
    PaperSolver.stepAll(solvers,attachments,collisions);
    let displacement=0;
    solvers.forEach((solver,i)=>solver.positions.forEach((p,j)=>{
      const previous=before[i][j];
      displacement=Math.max(displacement,Math.hypot(p[0]-previous[0],p[1]-previous[1],p[2]-previous[2]));
    }));
    this.quietSteps=!moving&&displacement<.001?this.quietSteps+1:0;
    if(this.quietSteps>=60)this.sleeping=true;
    this.steps++;
    return true;
  }

  frame(){
    return {
      bodies:[...this.bodies].map(([key,body])=>({key,frame:body.physical.solver.packFrame()})),
      mechanisms:[...this.mechanisms].map(([key,item])=>({key,frame:item.fold.solver.packFrame()})),
      angles:[...this.angles],steps:this.steps,sleeping:this.sleeping,
    };
  }

  close(){
    for(const body of this.bodies.values())body.physical.mesh.geometry.dispose();
    for(const item of this.mechanisms.values())item.fold.dispose();
    this.bodies.clear();this.mechanisms.clear();this.material.dispose();
  }
}
