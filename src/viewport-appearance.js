import { Color } from 'three';

const materials={
  'A4纸':['#fff5e7',.88],
  '卡纸':['#eee1cb',.82],
  '牛皮纸':['#b88351',.95],
  '报纸':['#ddd7c5',.96],
  '纸板':['#a67b53',.94],
};

export function applyPaperAppearance(materialsToApply,mode,paper,collision=false){
  for(const material of materialsToApply){
    material.userData.solidColor??=material.color.getHex();
    material.userData.solidMap??={map:material.map};
    const preview=mode==='material'||mode==='rendered';
    const [color,roughness]=materials[paper?.material]??materials['A4纸'];
    material.color.set(collision?'#f6a43f':mode==='wireframe'?'#c0d7fa':preview?color:material.userData.solidColor);
    material.roughness=preview?(paper?.texture==='冷裱'?.28:paper?.texture==='反光'?.16:roughness):.86;
    material.metalness=preview&&['反光','镭射','棱彩'].includes(paper?.texture)?.46:0;
    if(preview&&paper?.texture==='镭射')material.color.lerpColors(material.color,new Color('#a7cdfa'),.45);
    if(preview&&paper?.texture==='棱彩')material.color.lerpColors(material.color,new Color('#d7a6db'),.45);
    const map=preview?material.userData.solidMap.map:null;
    const wireframe=mode==='wireframe'||collision;
    if(material.map!==map||material.wireframe!==wireframe)material.needsUpdate=true;
    material.map=map;
    material.wireframe=wireframe;
  }
}
