import { Euler, Quaternion, Vector3, MathUtils } from 'three';
import { worldAxes } from './world-axes.ts';
import { bounded, paperProperties } from './paper-properties.js';

export const vFoldForms={
  'v-fold':{name:'V型折三角形式',shape:'triangle'},
  'v-fold-quad':{name:'V型折四边形式',shape:'quadrilateral'},
};

// Stored scaleY and offsetY refer to the spine, while scaleZ refers to height.
// Position and rotation fields already use world axes.
function glueFace(value, fallbackFacing){
  const number=(input,fallback)=>Number.isFinite(Number(input))?Number(input):fallback;
  const position=value?.position??{};
  const rotation=value?.rotation??{};
  return {
    id:Math.round(bounded(value?.id,0,0,9999)),
    facing:['up','down'].includes(value?.facing)?value.facing:fallbackFacing,
    position:{x:number(position.x,0),y:number(position.y,0),z:number(position.z,0)},
    rotation:{x:number(rotation.x,0),y:number(rotation.y,0),z:number(rotation.z,0)},
  };
}

export function mechanismProperties(value={}){
  const number=(input,fallback)=>Number.isFinite(Number(input))?Number(input):fallback;
  const legacyFacing=value.facing==='down'?'down':'up';
  const inputFaces=Array.isArray(value.glueFaces)?value.glueFaces:[];
  return {
    // Kept for older project files. New projects use glueFaces for each tab.
    facing:legacyFacing,
    offsetY:number(value.offsetY,0),
    position:{x:number(value.position?.x,0),y:number(value.position?.y,0),z:number(value.position?.z,0)},
    rotation:{x:number(value.rotation?.x,0),y:number(value.rotation?.y,0),z:number(value.rotation?.z,0)},
    scaleX:Math.max(.01,number(value.scaleX,1)),
    scaleY:Math.max(.01,number(value.scaleY,1)),
    scaleZ:Math.max(.01,number(value.scaleZ,1)),
    subdivisions:Math.round(bounded(value.subdivisions,5,2,10)),
    paper:value.paper?paperProperties(value.paper):undefined,
    limits:{
      spine:value.limits?.spine===true,
      boundary:value.limits?.boundary===true,
      range:value.limits?.range===true,
      distance:bounded(value.limits?.distance,40,0,320),
      cards:Array.isArray(value.limits?.cards)?[...new Set(value.limits.cards.filter(key=>['spine','boundary','range'].includes(key)))]:undefined,
    },
    modifiers:value.modifiers?{
      width:bounded(value.modifiers.width,48,10,160),
      depth:bounded(value.modifiers.depth,19.2,5,160),
      creaseNearX:bounded(value.modifiers.creaseNearX,0,-40,40),
      creaseFarX:bounded(value.modifiers.creaseFarX,0,-40,40),
      pressure:bounded(value.modifiers.pressure,1,.1,10),
      legacyLayout:value.modifiers.legacyLayout===true?true:undefined,
      creaseEnabled:value.modifiers.creaseEnabled===false?false:undefined,
      glueEnabled:value.modifiers.glueEnabled===false?false:undefined,
      hasCrease:value.modifiers.hasCrease!==false,
      hasGlue:value.modifiers.hasGlue!==false,
    }:undefined,
    glueFaces:[
      glueFace(inputFaces[0],legacyFacing),
      glueFace(inputFaces[1],legacyFacing),
    ].map((face,index)=>({...face,id:face.id||index+1})),
  };
}

export function mechanismBounds(width,height,value={},shape){
  const properties=mechanismProperties(value);
  const modifier=properties.modifiers;
  const reach=modifier?modifier.width/2:Math.min(width,height)*.3;
  const depth=modifier?.depth??reach*.8;
  const tabWidth=modifier&&(!modifier.hasGlue||modifier.glueEnabled===false)?0:Math.min(5,reach*.2);
  if(modifier&&!modifier.legacyLayout&&shape!=='triangle')return {
    minY:depth/2*properties.scaleY-height/2,
    maxY:height/2-depth/2*properties.scaleY,
    maxScaleX:width/(reach+tabWidth),
    maxScaleY:height/depth,
  };
  const offset=tabWidth*reach/Math.hypot(reach,depth);
  return {
    minY:depth*properties.scaleY-height/2,
    maxY:height/2-offset*properties.scaleY,
    maxScaleX:width/(reach+tabWidth*depth/Math.hypot(reach,depth)),
    maxScaleY:height/(depth+offset),
  };
}
export function rotateAroundWorldAxis(rotation,axis,degrees){
  const {direction}=worldAxes.find(item=>item.key===axis);
  const current=new Quaternion().setFromEuler(new Euler(
    MathUtils.degToRad(rotation.x),MathUtils.degToRad(rotation.y),MathUtils.degToRad(rotation.z),'ZYX',
  ));
  const turn=new Quaternion().setFromAxisAngle(new Vector3(...direction),MathUtils.degToRad(degrees));
  const result=new Euler().setFromQuaternion(current.premultiply(turn),'ZYX');
  return {x:MathUtils.radToDeg(result.x),y:MathUtils.radToDeg(result.y),z:MathUtils.radToDeg(result.z)};
}
