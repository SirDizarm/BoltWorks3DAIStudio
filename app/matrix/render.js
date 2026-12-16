import {rows} from './model.js';
import {bounds, fps} from './simulation.js';

function dimensions(canvas) {
  return canvas.isConnected===false?{w:canvas.width,h:canvas.height}:{w:canvas.clientWidth,h:canvas.clientHeight};
}
function context(canvas) {
  const ratio = canvas.isConnected===false?1:Math.min(2,window.devicePixelRatio || 1);
  const {w,h}=dimensions(canvas);
  if (!w || !h) return;
  if(canvas.width!==Math.round(w*ratio)) canvas.width=Math.round(w*ratio);
  if(canvas.height!==Math.round(h*ratio)) canvas.height=Math.round(h*ratio);
  const c=canvas.getContext('2d');
  c.setTransform(ratio,0,0,ratio,0,0);
  c.clearRect(0,0,w,h);
  c.imageSmoothingEnabled=false;
  return {c,w,h};
}

// All views and the exported sheet use the same transparent part slices.
export function slices(doc) {
  const layers=new Map(), s=doc.size;
  for(const [l,p,color,part] of rows(doc)) {
    const id=2*l+Number(part==='bumper');
    if(!layers.has(id)) layers.set(id,{l, part, points:[]});
    layers.get(id).points.push([(p-1)%s,Math.floor((p-1)/s),color]);
  }
  return [...layers].sort(([a],[b])=>a-b).map(([,slice])=>slice);
}
function pixels(c,slice) {
  for(const [x,z,color] of slice.points) {
    c.fillStyle=color;
    c.fillRect(x,z,1,1);
  }
}
export function gridRect(canvas, doc, view) {
  const size=doc.size, {w,h}=dimensions(canvas);
  const pitch=Math.max(1,Math.floor((Math.min(w,h)-48)/size))*view.zoom;
  const span=pitch*size;
  return {pitch,span,left:Math.round((w-span)/2+view.panX),top:Math.round((h-span)/2+view.panY)};
}
export function drawGrid(canvas,doc,view,layers) {
  const ctx=context(canvas);
  if(!ctx)return;
  const {c,w,h}=ctx, {pitch,span,left,top}=gridRect(canvas,doc,view);
  const cell=(p)=>[(p-1)%doc.size,Math.floor((p-1)/doc.size)];
  c.save();
  c.translate(left,top);
  c.fillStyle='#192329';
  c.fillRect(0,0,span,span);
  c.save(); c.scale(pitch,pitch);
  if(view.ghost) {
    c.globalAlpha=.24;
    for(const slice of layers) if(Math.abs(slice.l-view.layer)===1) pixels(c,slice);
    c.globalAlpha=1;
  }
  for(const slice of layers) if(slice.l===view.layer) pixels(c,slice);
  c.restore();
  c.font='11px Consolas, monospace';c.textAlign='center';c.textBaseline='middle';
  for(let i=0;i<=doc.size;i++) {
    const v=i*pitch+.5;
    if(pitch>=5 || i%4===0){
      c.strokeStyle=i%16===0?'#84c9ba99':i%4===0?'#91b6be4d':'#87a2ac26';
      c.beginPath();c.moveTo(v,0);c.lineTo(v,span);c.moveTo(0,v);c.lineTo(span,v);c.stroke();
    }
    if(i<doc.size && (i===0 || (i+1)%Math.max(4,2**Math.ceil(Math.log2(30/pitch)))===0)) {
      c.fillStyle='#94aab6';
      c.fillText(i+1,v+pitch/2,-13);c.fillText(i+1,-14,v+pitch/2);
    }
  }
  const mark=(pixel,color)=>{
    const [x,z]=cell(pixel);
    c.strokeStyle=color;c.lineWidth=2;c.strokeRect(x*pitch,z*pitch,pitch,pitch);
  };
  if(view.start && view.start[0]===view.layer) mark(view.start[1],'#ffb537');
  if(view.hover) mark(view.hover,'#ecffff');
  c.restore();
}

export function drawStack(canvas,doc,view,layers) {
  const ctx=context(canvas);
  if(!ctx)return;
  const {c,w,h}=ctx;
  const boxes=Object.values(bounds(doc));
  const x0=boxes.length?Math.min(...boxes.map(b=>b.x)):0;
  const z0=boxes.length?Math.min(...boxes.map(b=>b.z)):0;
  const dx=boxes.length?Math.max(...boxes.map(b=>b.endX))-x0:doc.size;
  const dz=boxes.length?Math.max(...boxes.map(b=>b.endZ))-z0:doc.size;
  const angle=view.angle*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
  const floor=layers[0]?.l ?? 1;
  const spacing=.82+view.gap*.42;
  const rise=((layers.at(-1)?.l ?? 1)-floor)*spacing;
  const unit=Math.min(w*.8/Math.max(4,Math.abs(cos)*dx+Math.abs(sin)*dz),
    h*.76/Math.max(4,.55*(Math.abs(sin)*dx+Math.abs(cos)*dz)+rise+1),52);
  c.save();
  c.translate(w/2,h/2+rise*unit/2);
  const project=()=>{c.scale(unit,unit*.55);c.rotate(angle);c.translate(-x0-dx/2,-z0-dz/2);};
  c.save();project();
  const increment=Math.max(1,2**Math.round(Math.log2(26/unit)));
  c.lineWidth=.85/unit;
  const cx=x0+dx/2,cz=z0+dz/2, reach=2*(w+h)/unit;
  for(let k=-Math.ceil(reach/increment);k<=Math.ceil(reach/increment);k++) {
    c.strokeStyle=k===0?'#39655f':'#283a42';
    c.beginPath();c.moveTo(cx+k*increment,cz-reach);c.lineTo(cx+k*increment,cz+reach);
    c.moveTo(cx-reach,cz+k*increment);c.lineTo(cx+reach,cz+k*increment);c.stroke();
  }
  c.fillStyle='#080d11a8';
  for(const b of boxes)c.fillRect(b.x+.6,b.z+.5,b.w,b.h);
  c.restore();
  // Fill the projected thickness without changing the addressable layer spacing.
  for(const slice of layers){
    c.save();c.translate(0,-(slice.l-floor)*spacing*unit);project();
    const image=document.createElement('canvas');
    image.width=image.height=doc.size;
    const tile=image.getContext('2d');
    pixels(tile,slice);
    tile.globalCompositeOperation='source-atop';
    tile.fillStyle='#06132055';
    tile.fillRect(0,0,doc.size,doc.size);
    for(let i=Math.ceil(unit*.82);i>0;i--) c.drawImage(image,sin*i/(unit*.55),cos*i/(unit*.55));
    tile.globalCompositeOperation='source-over';
    pixels(tile,slice);
    c.drawImage(image,0,0);
    c.restore();
  }
  c.restore();
}

export function drawTest(canvas,run,frame,layers) {
  const ctx=context(canvas);
  if(!ctx)return;
  const {c,w,h}=ctx;
  if(!run){c.fillStyle='#b7c8d0';c.textAlign='center';c.fillText('Paint body pixels to test.',w/2,h/2);return;}
  const pose=run.frames[frame];
  const unit=Math.min(w*.84/(run.wall+run.body.w*run.scale/2),h/10);
  const wallX=w*.87, y=h*.57;
  c.fillStyle='#19232c';c.fillRect(0,y-3.1*unit,w,6.2*unit);
  c.fillStyle='#678593';
  for(const side of [-1,1]) c.fillRect(0,y+side*3.1*unit,w,1);
  for(let x=0;x<wallX;x+=34)c.fillRect(x,y,18,2);
  c.fillStyle='#38454c'; c.fillRect(wallX,y-4*unit,17,8*unit);
  c.save();c.beginPath();c.rect(wallX,y-4*unit,17,8*unit);c.clip();
  c.fillStyle='#e2aa4f';
  for(let b=y-4*unit;b<y+4*unit+20;b+=18) {
    c.beginPath();c.moveTo(wallX,b);c.lineTo(wallX+17,b-12);c.lineTo(wallX+17,b-3);c.lineTo(wallX,b+9);c.fill();
  }
  c.restore();
  for(const slice of layers) {
    const loose=slice.part==='bumper' && pose.bumper;
    const [x,z,angle]=loose||pose.body, origin=loose?run.bumper:run.body;
    c.save();c.translate(wallX+(x-run.wall)*unit,y+z*unit);
    c.rotate(angle);c.scale(unit*run.scale,unit*run.scale);c.translate(-origin.cx,-origin.cz);
    pixels(c,slice);c.restore();
  }
  const delta=frame-run.events[0]?.frame;
  if(delta>=0 && delta<fps*.18) {
    c.fillStyle='#ffc053'; c.globalAlpha=1-delta/(fps*.18);
    for(let i=0;i<16;i++){
      const a=i/15*Math.PI+Math.PI/2, r=unit*(1+delta*.14);
      c.fillRect(wallX+Math.cos(a)*r,y+Math.sin(a)*r,3,3);
    }
    c.globalAlpha=1;
  }
}

export async function exportSheet(doc, layers, makeZip) {
  if(!layers.length) throw Error('Paint at least one pixel first.');
  const size=doc.size, cols=Math.min(Math.ceil(Math.sqrt(layers.length)),4096/size);
  if(Math.ceil(layers.length/cols)*size>4096)throw Error('Sheet exceeds 4096 px. Reduce the number of occupied slices.');
  const image=document.createElement('canvas');
  image.width=cols*size;image.height=Math.ceil(layers.length/cols)*size;
  const c=image.getContext('2d');
  const sprites=layers.map((slice,i)=>{
    const x=(i%cols)*size,y=Math.floor(i/cols)*size;
    c.save();c.translate(x,y);pixels(c,slice);c.restore();
    return {part:slice.part,layer:slice.l,x,y};
  });
  const png=await new Promise(resolve=>image.toBlob(resolve));
  if(!png)throw Error('Could not encode the sheet.');
  const manifest={size, sprites, threshold:doc.threshold, units:'m/s',front:'+X'};
  return makeZip([{name:'matrix.png',data:await png.arrayBuffer()},
    {name:'matrix.json',data:JSON.stringify(manifest,null,2)},
    {name:'matrix.mjs',data: `// Pass a loaded matrix.png image and the parsed matrix.json object.
// Update the detached transform with your own game's physics after release.
export function createStack(image, spec) {
  let detached = false;
  return {
    frontImpact(speed) {
      if(detached || speed < spec.threshold || !spec.sprites.some(s => s.part === 'bumper')) return false;
      detached = true;
      return true;
    },
    draw(ctx, body, bumper = body, gap = 1) {
      const n = spec.size;
      for(const s of spec.sprites) {
        const pose = detached && s.part === 'bumper' ? bumper : body;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(pose.x, pose.y - (s.layer - 1) * gap);
        ctx.rotate(pose.angle || 0);
        ctx.drawImage(image, s.x, s.y, n, n, -n/2, -n/2, n, n);
        ctx.restore();
      }
    }
  };
}
`}]);
}
