import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePattern, patternCrease, patternMark, patternSvg, resizePattern } from '../src/paper-pattern.js';

test('drawn folds span the rectangular sheet and resolve to the corresponding solver axis',()=>{
  const size={width:80,height:60};
  const vertical=patternMark('crease',[[18,8],[22,49]],80,60);
  const horizontal=patternMark('crease',[[8,28],[59,32]],80,60);
  assert.deepEqual(vertical?.points,[[20,0],[20,60]]);
  assert.deepEqual(horizontal?.points,[[0,30],[80,30]]);
  assert.deepEqual(patternCrease([vertical],size),{axis:'x',at:20,moving:1});
  assert.deepEqual(patternCrease([horizontal],size),{axis:'z',at:30,moving:1});
  assert.deepEqual(patternCrease(resizePattern([horizontal],size,{width:100,height:90})),{axis:'z',at:45,moving:1});
  assert.equal(patternCrease([{type:'crease',points:[[100,0],[100,60]]}],size),undefined);
});

test('project normalization and SVG preserve valid operations in millimeters',()=>{
  const size={width:80,height:60};
  const glue=patternMark('glue',[[8,5],[15,11]],80,60);
  const ruler=patternMark('ruler',[[5,5],[20,25]],80,60);
  const pattern=normalizePattern(JSON.parse(JSON.stringify([glue,ruler,{type:'unknown',points:[[1,2],[4,5]]}])));
  assert.deepEqual(pattern,[glue,ruler]);
  const svg=patternSvg(size,pattern);
  assert.match(svg,/width="90mm" height="70mm"/);
  assert.match(svg,/<rect x="0" y="0" width="80" height="60"/);
  assert.match(svg,/width="7" height="6"/);
  assert.match(svg,/>25 mm</);
});

test('diagonal crease welds both sides without pinning either side of the sheet',async()=>{
  const {creaseMesh,spanCrease}=await import('../src/crease-mesh.js');
  const {PaperSolver}=await import('../src/solver.ts');
  const segment=spanCrease([10,12],[60,47],80,60);
  assert.ok(segment);
  const mesh=creaseMesh(80,60,.1,8,segment);
  assert.ok(mesh.creases.length>3);
  for(const [a,b] of mesh.creases){
    let faces=0;
    for(let i=0;i<mesh.triangles.length;i+=3){
      const ids=mesh.triangles.slice(i,i+3);
      if(ids.includes(a)&&ids.includes(b))faces++;
    }
    assert.equal(faces,2);
  }
  const coarse=new PaperSolver({width:80,height:60,thickness:.1,subdivisions:4,creaseSegment:segment});
  const fine=new PaperSolver({width:80,height:60,thickness:.1,subdivisions:8,creaseSegment:segment});
  assert.ok(fine.positions.length>coarse.positions.length);
  assert.ok(fine.positions.every((_,i)=>fine.canGrab(i)));
  fine.step();
  assert.ok(fine.positions.every(p=>p.every(Number.isFinite)));
});

test('outside strokes clip along the original line and executed through cuts disconnect the mesh',async()=>{
  const {clipStroke,throughCut,creaseMesh,cutMesh}=await import('../src/crease-mesh.js');
  const {paperProperties}=await import('../src/paper-properties.js');
  const points=clipStroke([-20,10],[100,50],80,60);
  assert.ok(points);
  assert.equal(points[0][0],0);
  assert.equal(points[1][0],80);
  assert.ok(Math.abs(points[0][1]-50/3)<1e-8);
  assert.equal(clipStroke([-10,-10],[90,-10],80,60),undefined);
  assert.equal(throughCut([[10,10],[40,20]],80,60),undefined);
  const mark=patternMark('knife',[[-10,30],[90,30]],80,60);
  assert.deepEqual(mark?.points,[[0,30],[80,30]]);
  assert.equal(normalizePattern([{...mark,applied:true}])[0].applied,true);
  const mesh=creaseMesh(80,60,.1,8,undefined);
  const cut=cutMesh(mesh,80,60,[[[0,30],[80,30]]]);
  assert.ok(cut.positions.length>mesh.positions.length);
  const left=new Set(),right=new Set();
  for(let i=0;i<cut.triangles.length;i+=3){
    const ids=cut.triangles.slice(i,i+3);
    const zs=ids.map(id=>cut.positions[id][2]);
    assert.ok(zs.every(z=>z<=0)||zs.every(z=>z>=0));
    ids.forEach(id=>(zs.some(z=>z<0)?left:right).add(id));
  }
  assert.ok(left.size&&right.size);
  assert.ok([...left].every(id=>!right.has(id)));
  assert.equal(paperProperties().hardness,3);
  assert.equal(paperProperties({hardness:2}).hardness,2);
});

test('applied punch removes paper and a desk clamp prevents grabbing the fixed region',async()=>{
  const {PaperSolver}=await import('../src/solver.ts');
  const solver=new PaperSolver({width:80,height:80,thickness:.1,subdivisions:8,
    holes:[{center:[40,40],radius:7}],clamps:[[[8,8],[12,12]]]});
  const fixed=solver.rest.findIndex(([x,,z])=>x===-30&&z===-30);
  assert.ok(fixed>=0);
  assert.equal(solver.canGrab(fixed),false);
  assert.ok(solver.rest.some((_,i)=>solver.canGrab(i)));
  for(let i=0;i<solver.triangles.length;i+=3){
    const points=solver.triangles.slice(i,i+3).map(id=>solver.rest[id]);
    const [x,z]=[0,2].map(axis=>points.reduce((sum,p)=>sum+p[axis]/3,0));
    assert.ok(Math.hypot(x,z)>=7*Math.cos(Math.PI/16)-1e-6);
  }
  assert.equal(normalizePattern([{type:'punch',points:[[40,40],[47,40]],applied:true}])[0].applied,true);
});

test('lifting a lower sheet under an overlapping vertex preserves the previous layer order',async()=>{
  const {PaperSolver}=await import('../src/solver.ts');
  const solver=new PaperSolver({width:20,height:20,thickness:.1,layerContact:true,
    mesh:{positions:[[-8,.05,-8],[0,.05,8],[8,.05,-8],[0,.22,0],[4,.22,1],[1,.22,4]],triangles:[0,1,2,3,4,5]}});
  const state=solver.getState();
  state.velocities.slice(0,3).forEach(v=>v[1]=100);
  assert.ok(solver.restoreState(state));
  solver.gravity=[0,0,0];
  solver.step();
  assert.ok(solver.positions[3][1]>Math.max(...solver.positions.slice(0,3).map(p=>p[1])));
});
