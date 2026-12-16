import assert from 'node:assert/strict';
import {blank, key, line, parse, point, put, rally, rows, serialize, sizes} from '../app/matrix/model.js';
import {drawGrid, slices} from '../app/matrix/render.js';
import {inspectRun, simulate, lastFrame} from '../app/matrix/simulation.js';

for(const size of sizes){
  const d=blank(size);
  const end=size**2;
  assert.equal(key(size,1,1),0);
  assert.equal(key(size,size,end),size**3-1);
  assert.deepEqual(point(size,size,end,[2,2,2]),[size,size,size]);
  assert.throws(()=>key(size,1,end+1));
  assert.throws(()=>key(size,0,1));
  const path=line(size,[1,1],[size,end]);
  assert.equal(path.length,size);
  for(const [l,p] of path)put(d,l,p,'#aaeeaa');
  assert.deepEqual(rows(d,size),[[size,end,'#aaeeaa','body']]);
  put(d,size,1,'#993322','bumper');
  assert.equal(d.cells.size,size+1);
  assert.deepEqual(parse(JSON.parse(serialize(d))),d);
  assert.throws(()=>parse({...d,format:'bws.matrix.1',cells:[[1,1,'#112233'],[1,1,'#339944']]}));
}
const sample=rally();
const anchors=new Set();
for(let x=0;x<3;x++)for(let y=0;y<3;y++)for(let z=0;z<3;z++){
  anchors.add(point(32,4,34,[x,y,z]).join(','));
}
assert.equal(anchors.size,27);
const slow=simulate(sample,4);
const fast=simulate(sample,12);
assert.equal(inspectRun(slow,lastFrame).status,'Attached');
assert.equal(inspectRun(fast,lastFrame).status,'Detached');
assert.equal(inspectRun(fast,fast.events[0].frame-1).status,'Attached');
assert.equal(inspectRun(simulate(sample,24),lastFrame).status,'Detached');
assert.equal(inspectRun(simulate(sample,12,16),lastFrame).status,'Attached');
assert.deepEqual(simulate(sample,12),fast);
assert.deepEqual(sample,rally());
assert.throws(()=>simulate(blank(16)));
const rects=[];
const ctx=new Proxy({strokeRect:(...args)=>rects.push(args)}, {get:(obj,k)=>obj[k]??(()=>{})});
globalThis.window={devicePixelRatio:1};
drawGrid({clientWidth:368,clientHeight:368,getContext:()=>ctx},sample,
  {layer:4,hover:34,start:[4,65],zoom:1,panX:0,panY:0},slices(sample));
assert.deepEqual(rects,[[0,20,10,10],[10,10,10,10]]);
console.log('Matrix checks passed.');
