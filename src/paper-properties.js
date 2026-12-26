export const paperMaterials=['A4纸','卡纸','牛皮纸','报纸','纸板'];
export const paperTextures=['普通纸面','冷裱','棱彩','镭射','反光'];

export function bounded(value,fallback,min,max){
  return Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
}

export function paperProperties(value={},thickness=.1){
  const material=paperMaterials.includes(value.material)?value.material:paperMaterials[0];
  return {
    material,
    texture:paperTextures.includes(value.texture)?value.texture:paperTextures[0],
    thickness:bounded(value.thickness,thickness,.05,5),
    hardness:bounded(value.hardness,material==='A4纸'?3:1,.1,10),
    friction:bounded(value.friction,.35,0,1),
    weight:bounded(value.weight,80,10,1000),
  };
}

export function constrainPosition(position,limits,width,height){
  const next={...position};
  if(limits.boundary){
    next.x=bounded(next.x,0,-width,width);
    next.z=bounded(next.z,0,-height/2,height/2);
  }
  if(limits.range){
    for(const axis of ['x','y','z']){
      next[axis]=bounded(next[axis],0,-limits.distance,limits.distance);
    }
  }
  if(limits.spine)next.x=0;
  return next;
}
