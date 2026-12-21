export const vFoldForms={
  'v-fold':{name:'V型折三角形式',shape:'triangle'},
  'v-fold-quad':{name:'V型折四边形式',shape:'quadrilateral'},
};

// User axes follow the book: X across pages, Y along the spine, Z up.
function glueFace(value, fallbackFacing){
  const number=(input,fallback)=>Number.isFinite(Number(input))?Number(input):fallback;
  const position=value?.position??{};
  const rotation=value?.rotation??{};
  return {
    id:Number.isFinite(Number(value?.id))?Number(value.id):0,
    facing:value?.facing==='down'?'down':fallbackFacing,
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
    glueFaces:[
      glueFace(inputFaces[0],legacyFacing),
      glueFace(inputFaces[1],legacyFacing),
    ].map((face,index)=>({...face,id:index+1})),
  };
}

export function mechanismBounds(width,height,value={}){
  const properties=mechanismProperties(value);
  const reach=Math.min(width,height)*.3;
  const depth=reach*.8;
  const tabWidth=Math.min(5,reach*.2);
  const offset=tabWidth*reach/Math.hypot(reach,depth);
  return {
    minY:depth*properties.scaleY-height/2,
    maxY:height/2-offset*properties.scaleY,
    maxScaleX:width/(reach+tabWidth*depth/Math.hypot(reach,depth)),
    maxScaleY:height/(depth+offset),
  };
}
