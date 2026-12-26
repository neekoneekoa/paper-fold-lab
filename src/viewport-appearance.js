import { Color } from 'three';

function foilShader(shader){
  if(!this.userData.foil)return;
  const rendered=this.userData.foil==='rendered';
  shader.vertexShader='varying vec2 foilUV;\n'+shader.vertexShader.replace(
    '#include <uv_vertex>','#include <uv_vertex>\nfoilUV = uv;');
  shader.fragmentShader='varying vec2 foilUV;\n'+shader.fragmentShader;
  const coating=[
    'float foilBand = foilUV.x * 1.1 + foilUV.y * 0.7 + 0.08 * sin(foilUV.y * 15.0);',
    'float foilPhase = foilBand * 2.35;',
    'float foilStrength = 0.28;',
    ...(rendered?[
      'foilStrength = 0.0;',
      '#if NUM_DIR_LIGHTS > 0',
      'vec3 foilLight = directionalLights[0].direction;',
      'vec3 foilEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);',
      'vec3 foilHalf = normalize(foilLight + foilEye + vec3(0.0001));',
      'float foilFacing = max(0.0, dot(normal, foilLight));',
      'float foilSpecular = pow(max(0.0, dot(normal, foilHalf)), 10.0);',
      'float foilAngle = dot(normal, foilLight) - dot(normal, foilEye);',
      'foilPhase += 2.2 * foilAngle;',
      'foilBand += 0.6 * foilAngle;',
      'foilStrength = 0.55 * foilSpecular * smoothstep(0.0, 0.4, foilFacing);',
      '#endif',
    ]:[]),
    'float foilCoverage = smoothstep(0.10, 0.83, cos(foilBand * 10.0));',
    'vec3 foilRainbow = 0.5 + 0.5 * cos(6.2831853 * (foilPhase + vec3(0.0, 0.67, 0.33)));',
    'float foilInk = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));',
    'float foilInkVisibility = mix(0.24, 1.0, smoothstep(0.03, 0.60, foilInk));',
    'float foilAmount = foilStrength * foilCoverage * foilInkVisibility;',
    'outgoingLight += (foilRainbow - min(outgoingLight, vec3(1.0))) * foilAmount;',
    '#include <opaque_fragment>',
  ].join('\n');
  shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',coating);
}
function foilProgramKey(){return this.userData.foil??'';}

const materials={
  'A4纸':['#fff5e7',.88],
  '卡纸':['#eee1cb',.82],
  '牛皮纸':['#b88351',.95],
  '报纸':['#ddd7c5',.96],
  '纸板':['#a67b53',.94],
};

export function applyPaperAppearance(materialsToApply,mode,paper,collision=false,solidColor='#929292'){
  for(const material of materialsToApply){
    material.userData.solidMap??={map:material.map};
    const preview=mode==='material'||mode==='rendered';
    const [color,roughness]=materials[paper?.material]??materials['A4纸'];
    material.color.set(collision?'#f6a43f':mode==='wireframe'?'#c0d7fa':preview?color:solidColor);
    material.roughness=preview?(paper?.texture==='冷裱'?.28:paper?.texture==='反光'?.16:roughness):.86;
    material.metalness=preview&&['反光','棱彩'].includes(paper?.texture)?.46:0;
    const foil=preview&&!collision&&paper?.texture==='镭射'?mode:'';
    if(material.userData.foil!==foil){
      material.userData.foil=foil;
      material.onBeforeCompile=foilShader;
      material.customProgramCacheKey=foilProgramKey;
      material.needsUpdate=true;
    }
    if(preview&&paper?.texture==='棱彩')material.color.lerpColors(material.color,new Color('#d7a6db'),.45);
    const map=preview?material.userData.solidMap.map:null;
    const wireframe=mode==='wireframe'||collision;
    if(material.map!==map||material.wireframe!==wireframe)material.needsUpdate=true;
    material.map=map;
    material.wireframe=wireframe;
  }
}
