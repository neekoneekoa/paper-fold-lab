export const worldAxes = [
  {key:'x', direction:[1,0,0], color:'#d5d8e2'},
  {key:'y', direction:[0,1,0], color:'#a8dc8b'},
  {key:'z', direction:[0,0,1], color:'#8cbaff'},
] as const;

export function worldAxisView(view:string, distance:number): [number,number,number] | undefined {
  const axis=view==='top'?'y':view;
  if(axis==='y')return [0,distance,.01];
  const direction=worldAxes.find(item=>item.key===axis)?.direction;
  if(direction)return [direction[0]*distance,direction[1]*distance,direction[2]*distance];
}
