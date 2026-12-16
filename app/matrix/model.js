// Matrix uses one-based row-major pixel IDs on every horizontal layer.
// Packed keys are private to the draft. Empty pixels and anchors cost no storage.
export const sizes = [16, 32, 64, 128, 256];
export const limit = 65536;
export const colors = ['#ffb537','#ef642b','#d53843','#fcf1d7','#9aaeb5','#526478',
  '#1a2331','#36445b','#148b89','#49d6b3','#57bcf0','#8c82dc'];

export function integer(n, low, high, label) {
  if (!Number.isInteger(n) || n < low || n > high) throw Error(label + ' must be an integer from ' + low + ' to ' + high + '.');
  return n;
}
export function blank(size, name = 'Untitled') {
  if (!sizes.includes(size)) throw Error('Choose a grid size of 16, 32, 64, 128 or 256.');
  return {size, name: nameOf(name), cells: new Map(), speed: 12, threshold: 8};
}
export function nameOf(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 64) throw Error('Use 1–64 characters for the project name.');
  return name.trim();
}
export function key(size, layer, pixel) {
  const area = size * size;
  return (integer(layer, 1, size, 'Layer') - 1) * area + integer(pixel, 1, area, 'Pixel') - 1;
}
export function point(size, layer, pixel, anchor = [1,1,1]) {
  key(size, layer, pixel);
  if (!Array.isArray(anchor) || anchor.length !== 3) throw Error('Use three anchor coordinates.');
  return [(pixel-1)%size, layer-1, Math.floor((pixel-1)/size)].map((v,i) =>
    v + integer(anchor[i], 0, 2, 'Anchor') / 2);
}
export function line(size, from, to) {
  const a = point(size, ...from), b = point(size, ...to);
  const steps = Math.max(1, ...a.map((v,i) => Math.abs(b[i]-v)));
  const path = [];
  for (let t=0; t<=steps; t++) {
    const [x,y,z] = a.map((v,i) => Math.floor(v + (b[i]-v)*t/steps));
    path.push([y+1, 1+x+z*size]);
  }
  return path;
}
export function put(doc, layer, pixel, color, part = 'body') {
  const id = key(doc.size, layer, pixel);
  if (color === null) return doc.cells.delete(id);
  if (typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color)) throw Error('Use a six-digit hex color or null to erase.');
  if (part !== 'body' && part !== 'bumper') throw Error('Choose body or bumper.');
  if (doc.cells.size >= limit && !doc.cells.has(id)) throw Error('This preview supports 65,536 painted cells.');
  doc.cells.set(id, {color, part});
}
export function rows(doc, layer) {
  const area = doc.size ** 2, result = [];
  if (layer !== undefined) key(doc.size, layer, 1);
  for (const [id, ink] of doc.cells) {
    const l = Math.floor(id/area)+1;
    if (layer === undefined || layer === l) result.push([l, id%area+1, ink.color, ink.part]);
  }
  return result;
}
export function serialize(doc) {
  return JSON.stringify({...doc, format:'bws.matrix.1', cells:rows(doc)});
}
export function parse(data) {
  if (data?.format !== 'bws.matrix.1' || !Array.isArray(data.cells) || data.cells.length > limit)
    throw Error('Expected a Matrix v1 project with up to 65,536 cells.');
  const doc = blank(data.size, data.name);
  doc.speed = integer(data.speed, 1, 24, 'Speed');
  doc.threshold = integer(data.threshold, 1, 24, 'Threshold');
  for (const row of data.cells) {
    if (!Array.isArray(row) || row.length !== 4 || row[2] == null) throw Error('Invalid cell.');
    put(doc, ...row);
  }
  if (doc.cells.size !== data.cells.length) throw Error('Duplicate pixel address.');
  return doc;
}

// Hand-drawn cross sections of the starter rally car, nose pointing along +X.
export function rally() {
  const doc = blank(32, 'Rally 01');
  function rect(l, x, z, w, h, c, part) {
    for(let i=0;i<w;i++) for(let j=0;j<h;j++) put(doc, l, 1+x+i+(z+j)*32, colors[c], part);
  }
  for (let l=1;l<=5;l++) {
    for(const x of [6,21]) for(const z of [8,21]) {
      rect(l,x,z,5,3,6);
      if(l===3) rect(l,x+1,z===8?8:23,3,1,4);
    }
    if(l===1) continue;
    rect(l,4,11,24,10,l===2?6:1);
    rect(l,5,10,22,12,l<4?1:0);
    if(l>=3) {
      rect(l,3,12,25,8,0);
      rect(l,3,14,25,4,3);
      rect(l,3,15,25,2,1);
      for(const z of [11,19]) {
        rect(l,3,z,2,2,2);
        rect(l,26,z,2,2,3);
      }
    }
    if(l<5) {
      rect(l,28,11,1,10,l===4?4:5,'bumper');
      for(const z of [11,19]) rect(l,28,z,1,2,1,'bumper');
    }
  }
  for(const z of [9,21]) rect(5,5,z,21,2,1);
  for(const z of [9,21]) for(const x of [6,21]) rect(5,x,z,5,2,0);
  for(let l=5;l<=8;l++) {
    const k=l-5;
    rect(l,8+k,11,15-2*k,10,6);
    rect(l,9+k,12,13-2*k,8,7);
    rect(l,9+k,12,1,8,8);
    rect(l,21-k,12,1,8,10);
    rect(l,12,11,6,10,0);
    rect(l,12,14,6,4,3);
    rect(l,12,15,6,2,1);
    rect(l,4,10,1,12,l===8?5:6);
  }
  rect(6,19,9,2,2,0); rect(6,19,21,2,2,0);
  rect(9,12,12,6,8,0); rect(9,12,14,6,4,3); rect(9,12,15,6,2,1);
  return doc;
}
