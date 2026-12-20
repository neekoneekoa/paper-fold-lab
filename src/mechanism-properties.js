export const vFoldForms={
  'v-fold':{name:'V型折三角形式',shape:'triangle'},
  'v-fold-quad':{name:'V型折四边形式',shape:'quadrilateral'},
};

// User axes follow the book: X across pages, Y along the spine, Z up.
export function mechanismProperties(value={}){
  const number=(input,fallback)=>Number.isFinite(Number(input))?Number(input):fallback;
  return {
    facing:value.facing==='down'?'down':'up',
    offsetY:number(value.offsetY,0),
    scaleX:Math.max(.01,number(value.scaleX,1)),
    scaleY:Math.max(.01,number(value.scaleY,1)),
    scaleZ:Math.max(.01,number(value.scaleZ,1)),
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
