import { BookPhysics } from './book-physics.js';

const physics=new BookPhysics();
let revision=0,ready=false,dirty=false,last=performance.now(),carry=0;
let lastFrame=0,solveMs=0;
self.onmessage=({data})=>{
  try{
    if(data.type==='render-frame'){
      if(data.scene)physics.configure(data.scene);
      else physics.setPose(data.pose);
      for(let step=0;step<data.steps;step++)physics.step();
      const frame=physics.frame();
      const buffers=[...frame.bodies,...frame.mechanisms].map(item=>item.frame.buffer);
      self.postMessage({type:'render-frame',...frame},buffers);
    }else if(data.type==='configure'){
      revision=data.revision;
      physics.configure(data.scene);
      ready=true;dirty=true;carry=0;last=performance.now();
    }else if(data.type==='pose'&&data.revision===revision){
      physics.setPose(data.pose);
      if(data.settings)physics.setSimulationSettings(data.settings);
      dirty=true;
    }
  }catch(error){ready=false;self.postMessage({type:'error',message:error.message});}
};
setInterval(()=>{
  if(!ready)return;
  try{
    const now=performance.now();
    carry=physics.settings.enabled?carry+Math.min(.033,(now-last)/1000):0;last=now;
    const started=performance.now();
    let count=0,solved=0;
    while(carry>=1/120&&count<4){
      const stepped=physics.step();
      if(stepped)solved++;
      dirty=stepped||dirty;carry-=1/120;count++;
    }
    carry=Math.min(carry,1/120);
    if(solved)solveMs=(performance.now()-started)/solved;
    if(!dirty||now-lastFrame<1000/30)return;
    const frame=physics.frame();
    const buffers=[...frame.bodies,...frame.mechanisms].map(item=>item.frame.buffer);
    self.postMessage({type:'frame',revision,...frame,solveMs},buffers);
    lastFrame=now;dirty=false;
  }catch(error){ready=false;self.postMessage({type:'error',message:error.message});}
},1000/60);
