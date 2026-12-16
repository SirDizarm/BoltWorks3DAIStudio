import {blank, colors, integer, key, line, nameOf, parse, point, put, rally, rows, serialize, sizes} from './model.js';
import {fps, lastFrame, simulate, inspectRun} from './simulation.js';
import {drawGrid, drawStack, drawTest, gridRect, slices, exportSheet} from './render.js';
import {panel} from './panel.js';

const storageKey='boltworks.matrix.draft.1';
const tools={pan:'Drag to move the grid. Fit resets the view.',paint:'Drag to draw. Right drag erases. Shift drag pans.',erase:'Drag over pixels to remove them.',pick:'Pick a pixel to use its color and part.',line:'Select the first pixel. Change layers for a diagonal.'};

export function createMatrix({activate, changed, download, makeZip}) {
  const root=document.createElement('section');
  root.id='matrixWorkspace';
  root.hidden=true;
  root.setAttribute('aria-label','Matrix workspace');
  root.innerHTML=panel;
  document.querySelector('.app').append(root);
  const el=Object.fromEntries([...root.querySelectorAll('[data-mx]')].map(e=>[e.dataset.mx,e]));
  const view={layer:4,tool:'paint',color:colors[0],part:'body',hover:null,start:null,ghost:true,
    angle:32,gap:0,zoom:1,panX:0,panY:0,mode:'stack'};
  const undo=[], redo=[];
  let doc, layers, drag, run, frame=0, animation=0, notice='', timer;
  function message(text,error=false) {
    el.status.textContent=text;
    el.status.classList.toggle('mx-error',error);
  }
  try {
    const saved=localStorage.getItem(storageKey);
    if(saved) {
      const draft=JSON.parse(saved);
      doc=parse(draft);
      view.layer=integer(draft.layer??1,1,doc.size,'Layer');
      notice='Draft restored';
    }
  } catch {notice='Draft unavailable. Save a file to keep edits.';}
  doc??=rally();
  layers=slices(doc);
  message(notice||'Editable example',notice.startsWith('Draft unavailable'));
  function saveLocal(){
    try {
      localStorage.setItem(storageKey,serialize({...doc,layer:view.layer}));
      message('Draft saved locally');
    }catch{message('Storage unavailable. Use Save Matrix.',true);}
  }
  function stop(){
    cancelAnimationFrame(animation);
    animation=0;
    el.play.textContent=frame===lastFrame?'Replay':'Play';
  }
  function fit(){
    Object.assign(view,{zoom:1,panX:0,panY:0});
  }
  function remember(stack){
    stack.push({doc,layer:view.layer});
    let count=0;
    for(let i=stack.length-1;i>=0;i--){
      count+=stack[i].doc.cells.size;
      if(count>300000 || stack.length-i>40){stack.splice(0,i+1);break;}
    }
  }
  function commit(next,layer=view.layer,history=null){
    if(!history){remember(undo);redo.length=0;}
    stop();
    if(doc.size!==next.size)fit();
    doc=next;
    Object.assign(view,{layer,hover:null,start:null});
    layers=slices(doc);run=null;frame=0;
    changed();
    saveLocal();refresh();
  }
  function history(stack,other){
    if(!stack.length)throw Error('No more Matrix history.');
    const entry=stack.pop();
    remember(other);
    commit(entry.doc,entry.layer,true);
  }
  function ensureRun(){
    if(!run && layers.some(s=>s.part==='body'))run=simulate(doc);
    return run;
  }
  function updateAddress(){
    const p=view.hover;
    const ink=p && doc.cells.get(key(doc.size,view.layer,p));
    el.address.textContent='L'+view.layer+' : P'+(p||'—')+(ink?' · '+ink.part+' '+ink.color:'');
  }
  function grid(){
    if(root.hidden)return;
    drawGrid(el.grid,drag?.draft||doc,view,drag?.layers||layers);
    updateAddress();
  }
  function preview(){
    if(root.hidden)return;
    if(view.mode==='stack'){
      drawStack(el.preview,doc,view,layers);
      const n=new Set(layers.map(s=>s.l)).size;
      el.caption.textContent=n+' occupied layers · '+doc.cells.size.toLocaleString()+' pixels';
      el.angle.value=view.angle;el.angleText.textContent=view.angle+'°';
      el.gap.value=view.gap;el.gapText.textContent=view.gap;
      return;
    }
    ensureRun();
    drawTest(el.preview,run,frame,layers);
    el.time.value=frame;
    el.stamp.textContent=(frame/fps).toFixed(2)+' s · F'+frame;
    const hit=run?.events[0];
    el.event.textContent=hit && frame>=hit.frame ? hit.part+' · '+hit.speed+' m/s':'';
    el.caption.textContent=!run?'No body':!run.bumper?'Body only':run.frames[frame].bumper?'Bumper detached':'Bumper attached';
    for(const input of [el.play,el.time,el.step,el.back])input.disabled=!run;
    el.hit.disabled=!hit;
    el.back.disabled=!run || frame===0;
    el.step.disabled=!run || frame===lastFrame;
  }
  function refresh(){
    if(root.hidden)return;
    el.name.value=doc.name;el.undo.disabled=!undo.length;el.redo.disabled=!redo.length;
    el.size.textContent=doc.size+' × '+doc.size+' × '+doc.size;
    el.info.textContent=layers.filter(s=>s.l===view.layer).reduce((n,s)=>n+s.points.length,0)+' pixels';
    for(const input of [el.layer,el.number]){input.max=doc.size;input.value=view.layer;}
    el.prev.disabled=view.layer===1;el.next.disabled=el.copy.disabled=view.layer===doc.size;
    el.clear.disabled=!layers.some(s=>s.l===view.layer);
    el.out.disabled=view.zoom===1;el.in.disabled=view.zoom>=32;
    el.part.value=view.part;el.color.value=view.color;el.hex.textContent=view.color.toUpperCase();
    el.ghost.checked=view.ghost;
    el.help.textContent=view.start?'From L'+view.start[0]+' : P'+view.start[1]+'. Select the end pixel.':tools[view.tool];
    const pressed=(e,on)=>e.setAttribute('aria-pressed',String(on));
    for(const button of root.querySelectorAll('[data-tool]'))pressed(button,button.dataset.tool===view.tool);
    for(const button of el.palette.children)pressed(button,button.value===view.color);
    for(const mode of ['stack','test']){
      pressed(el[mode],view.mode===mode);
      el[mode+'Panel'].hidden=view.mode!==mode;
    }
    for(const k of ['speed','threshold']){el[k].value=doc[k];el[k+'Text'].textContent=doc[k]+' m/s';}
    grid();preview();
  }
  function seek(n){
    frame=integer(n,0,lastFrame,'Frame');stop();preview();
  }
  function play(){
    if(!ensureRun())throw Error('Paint body pixels before testing.');
    if(root.hidden)activate();
    stop();view.mode='test';
    if(frame===lastFrame)frame=0;
    const start=performance.now(), initial=frame;
    const tick=now=>{
      frame=Math.min(lastFrame,initial+Math.floor(Math.max(0,now-start)*fps*Number(el.rate.value)/1000));
      preview();
      if(frame===lastFrame)stop();else animation=requestAnimationFrame(tick);
    };
    el.play.textContent='Pause';refresh();animation=requestAnimationFrame(tick);
  }
  function capture({mode=view.mode,layer=view.layer,frame:at=frame,angle=view.angle,gap=view.gap,speed,threshold}={}){
    // Render a separate inspection surface. Never move the user's camera or clock.
    const canvas=document.createElement('canvas');
    canvas.width=800; canvas.height=mode==='layer'?800:540;
    const state={...view,layer,angle,gap,panX:0,panY:0,zoom:1,ghost:false,start:null,hover:null};
    let info={};
    if(mode==='layer'){
      key(doc.size,layer,1);
      drawGrid(canvas,doc,state,layers);
      info={layer};
    }else if(mode==='stack'){
      integer(angle,-180,180,'Angle');integer(gap,0,16,'Gap');
      drawStack(canvas,doc,state,layers);
      info={angle,gap};
    }else if(mode==='test'){
      const sample=simulate(doc,speed,threshold);
      info=inspectRun(sample,at);
      drawTest(canvas,sample,at,layers);
    }else throw Error('Choose layer, stack or test.');
    const c=canvas.getContext('2d');
    c.globalCompositeOperation='destination-over';
    c.fillStyle='#11191e';c.fillRect(0,0,canvas.width,canvas.height);
    return {mode,...info,fileName:'matrix-'+mode+'.png',dataUrl:canvas.toDataURL('image/png')};
  }
  function inspect({detail='summary',layer=view.layer,pixel,anchor,offset=0,frame:at=frame,speed,threshold}={}){
    const summary={name:doc.name,size:doc.size,layer:view.layer,occupied:doc.cells.size,
      speed:doc.speed,threshold:doc.threshold,mode:view.mode,frame,playing:!!animation,active:!root.hidden,
      layers:[...new Set(layers.map(s=>s.l))],canUndo:!!undo.length,canRedo:!!redo.length};
    if(detail==='summary')return summary;
    if(detail==='layer'){
      const cells=rows(doc,layer);integer(offset,0,cells.length,'Offset');
      return {...summary,layer,total:cells.length,offset,cells:cells.slice(offset,offset+1024)};
    }
    if(detail==='pixel')return {...summary,layer,pixel,point:point(doc.size,layer,pixel,anchor),
      ink:doc.cells.has(key(doc.size,layer,pixel))?{...doc.cells.get(key(doc.size,layer,pixel))}:null};
    if(detail==='test')return inspectRun(simulate(doc,speed,threshold),at);
    throw Error('Choose summary, layer, pixel or test.');
  }
  // All commands validate a working copy before changing the draft.
  async function edit(p){
    if(drag)throw Error('Finish the active stroke first.');
    const layer=p.layer??view.layer;
    key(doc.size,layer,1);
    const clone=()=>({...doc,cells:new Map(doc.cells)});
    switch(p.action){
      case 'open': activate();break;
      case 'new': commit(blank(p.size,p.name),1);fit();refresh();break;
      case 'demo': commit(rally(),4);fit();refresh();break;
      case 'undo': history(undo,redo);break;
      case 'redo': history(redo,undo);break;
      case 'paint': {
        if(!Array.isArray(p.cells) || !p.cells.length || p.cells.length>4096)throw Error('Supply 1–4096 pixel rows.');
        const next=clone();
        for(const row of p.cells){
          if(!Array.isArray(row) || row.length<3 || row.length>4)throw Error('Use [layer,pixel,color,part] rows.');
          put(next,...row);
        }
        commit(next,layer);break;
      }
      case 'line': {
        for(const a of [p.from,p.to])if(!Array.isArray(a)||a.length!==2)throw Error('Use [layer,pixel] endpoints.');
        const next=clone();
        for(const [l,id] of line(doc.size,p.from,p.to))put(next,l,id,p.color,p.part);
        commit(next,p.to[0]);break;
      }
      case 'copy':case 'clear': {
        const next=clone(), target=p.action==='copy'?layer+1:layer;
        key(doc.size,target,1);
        for(const [,pixel,color,part] of rows(doc,layer)){
          if(p.action==='clear')put(next,layer,pixel,null);
          else if(!next.cells.has(key(doc.size,target,pixel)))put(next,target,pixel,color,part);
        }
        commit(next,target);break;
      }
      case 'settings':
        commit({...doc,name:nameOf(p.name??doc.name),speed:integer(p.speed??doc.speed,1,24,'Speed'),
          threshold:integer(p.threshold??doc.threshold,1,24,'Threshold')});break;
      case 'view': {
        const mode=p.mode??view.mode;
        if(!['stack','test'].includes(mode))throw Error('Choose stack or test.');
        const angle=integer(p.angle??view.angle,-180,180,'Angle'),gap=integer(p.gap??view.gap,0,16,'Gap');
        const nextFrame=integer(p.frame??frame,0,lastFrame,'Frame');
        if(p.rate!==undefined && ![1,.5,.25].includes(p.rate))throw Error('Choose 1, 0.5 or 0.25.');
        if(p.rate!==undefined)el.rate.value=p.rate;
        if(mode!==view.mode || p.frame!==undefined || p.rate!==undefined){frame=nextFrame;stop();}
        Object.assign(view,{mode,layer,angle,gap});
        refresh();break;
      }
      case 'play':play();break;
      case 'pause': stop();break;
      case 'save':case 'export':{
        const base=doc.name.replace(/[^\w -]/g,'_');
        if(p.action==='save')download(base+'.matrix.json',new Blob([serialize(doc)],{type:'application/json'}));
        else download(base+'-sprites.zip',await exportSheet(doc,layers,makeZip));
        break;
      }
      default: throw Error('Unknown Matrix action.');
    }
    return inspect();
  }

  function fail(error){refresh();message(error.message,true);}
  const act=(action,params={})=>edit({action,...params}).catch(fail);
  for(const name of ['undo','redo','save','export','clear','copy'])el[name].onclick=()=>act(name);
  el.resolution.replaceChildren(...sizes.map(s=>new Option(s+' × '+s+' × '+s,s)));
  el.new.onclick=()=>{el.dialog.returnValue='cancel';el.dialog.showModal();};
  el.dialog.querySelector('form').onsubmit=e=>{
    if(e.submitter?.value==='demo')act('demo');
    if(e.submitter?.value==='blank')act('new',{size:+el.resolution.value});
  };
  el.name.onchange=()=>act('settings',{name:el.name.value});
  el.open.onclick=()=>el.file.click();
  el.file.onchange=async()=>{
    const file=el.file.files[0];el.file.value='';
    if(!file)return;
    try{
      if(file.size>4*1024*1024)throw Error('Choose a Matrix file up to 4 MiB.');
      const current=doc, next=parse(JSON.parse(await file.text()));
      if(current!==doc || drag)throw Error('Draft changed during loading. Open the file again.');
      fit();commit(next,rows(next)[0]?.[0]??1);
    }catch(error){fail(error);}
  };
  function pick(color,part=view.part){
    view.color=color;view.part=part;
    if(view.tool!=='line')view.tool='paint';
    refresh();
  }
  for(const color of colors){
    const swatch=document.createElement('button');
    swatch.value=color;swatch.title=color;swatch.setAttribute('aria-label','Paint '+color);
    swatch.style.backgroundColor=color;swatch.onclick=()=>pick(color);el.palette.append(swatch);
  }
  for(const b of root.querySelectorAll('[data-tool]'))b.onclick=()=>{
    view.tool=b.dataset.tool;view.start=null;refresh();
  };
  el.color.oninput=()=>pick(el.color.value);
  el.part.onchange=()=>{view.part=el.part.value;};
  el.ghost.onchange=()=>{view.ghost=el.ghost.checked;grid();};
  el.layer.oninput=()=>act('view',{layer:+el.layer.value});
  el.number.onchange=()=>act('view',{layer:+el.number.value});
  el.prev.onclick=()=>act('view',{layer:view.layer-1});
  el.next.onclick=()=>act('view',{layer:view.layer+1});
  for(const k of ['angle','gap'])el[k].oninput=()=>act('view',{[k]:+el[k].value});
  for(const k of ['speed','threshold']){
    el[k].oninput=()=>{el[k+'Text'].textContent=el[k].value+' m/s';};
    el[k].onchange=()=>act('settings',{[k]:+el[k].value});
  }
  for(const mode of ['stack','test'])el[mode].onclick=()=>act('view',{mode});
  el.time.max=lastFrame;
  el.time.oninput=()=>seek(+el.time.value);
  el.play.onclick=()=>animation?stop():act('play');
  el.hit.onclick=()=>seek(run.events[0].frame);
  el.back.onclick=()=>seek(frame-1);
  el.step.onclick=()=>seek(frame+1);
  el.rate.onchange=()=>{if(animation)play();};
  let rotation;
  el.preview.onpointerdown=e=>{
    if(view.mode!=='stack')return;
    rotation={x:e.clientX,angle:view.angle};el.preview.setPointerCapture(e.pointerId);
  };
  el.preview.onpointermove=e=>{
    if(!rotation)return;
    view.angle=((Math.round(rotation.angle+e.clientX-rotation.x)+180)%360+360)%360-180;
    preview();
  };
  el.preview.onlostpointercapture=()=>{rotation=null;};

  function clampPan(){
    const {span}=gridRect(el.grid,doc,view);
    for(const axis of ['panX','panY'])view[axis]=Math.max(-span/2,Math.min(span/2,view[axis]));
  }
  function zoom(factor,x=0,y=0){
    const prev=view.zoom;
    view.zoom=Math.min(32,Math.max(1,prev*factor));
    view.panX=x-(x-view.panX)*view.zoom/prev;
    view.panY=y-(y-view.panY)*view.zoom/prev;
    if(view.zoom===1)fit();
    clampPan();refresh();
  }
  el.in.onclick=()=>zoom(2);el.out.onclick=()=>zoom(.5);
  el.fit.onclick=()=>{fit();refresh();};
  el.grid.onwheel=e=>{
    if(drag||e.ctrlKey)return;
    e.preventDefault();
    zoom(e.deltaY<0?2:.5,e.offsetX-el.grid.clientWidth/2,e.offsetY-el.grid.clientHeight/2);
  };
  function pixelAt(e){
    const {left,top,pitch}=gridRect(el.grid,doc,view);
    const x=Math.floor((e.offsetX-left)/pitch),z=Math.floor((e.offsetY-top)/pitch);
    return x>=0 && z>=0 && x<doc.size && z<doc.size ? 1+x+z*doc.size : null;
  }
  function paint(e){
    const pixel=view.hover=pixelAt(e);
    if(!drag){grid();return;}
    if(drag.id!==e.pointerId)return;
    if(drag.pan){
      view.panX=drag.pan.x+e.clientX;view.panY=drag.pan.y+e.clientY;
      clampPan();grid();return;
    }
    if(!pixel){drag.last=null;grid();return;}
    if(pixel===drag.last)return;
    try{
      const path=line(doc.size,[view.layer,drag.last??pixel],[view.layer,pixel]);
      for(const [l,p] of path)put(drag.draft,l,p,drag.color,view.part);
      drag.last=pixel;drag.layers=slices(drag.draft);
      grid();
    }catch(error){drag=null;fail(error);}
  }
  el.grid.oncontextmenu=e=>e.preventDefault();
  el.grid.onpointerdown=e=>{
    if(drag)return;
    const pixel=pixelAt(e);
    if(e.shiftKey || e.button===1 || view.tool==='pan'){
      drag={id:e.pointerId,pan:{x:view.panX-e.clientX,y:view.panY-e.clientY}};
    }else if(!pixel)return;
    else if(view.tool==='pick' && e.button===0){
      const ink=doc.cells.get(key(doc.size,view.layer,pixel));
      if(ink)pick(ink.color,ink.part);
      return;
    }else if(view.tool==='line' && e.button===0){
      if(view.start)act('line',{from:view.start,to:[view.layer,pixel],color:view.color,part:view.part});
      else {view.start=[view.layer,pixel];refresh();}
      return;
    }else{
      drag={id:e.pointerId,draft:{...doc,cells:new Map(doc.cells)},color:e.button===2||view.tool==='erase'?null:view.color};
    }
    el.grid.setPointerCapture(e.pointerId);
    paint(e);
  };
  el.grid.onpointermove=paint;
  el.grid.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    const next=drag.draft;drag=null;
    if(next)commit(next);
  };
  el.grid.onlostpointercapture=e=>{if(e.pointerId===drag?.id){drag=null;grid();}};
  el.grid.onpointerleave=()=>{view.hover=null;grid();};
  window.addEventListener('keydown',e=>{
    if(root.hidden || document.querySelector('dialog[open]'))return;
    // Keep global Modeling shortcuts away from the hidden 3D scene.
    if(e.key==='Escape' && !view.start)return;
    e.stopImmediatePropagation();
    if(e.target.closest?.('input,select,textarea,[contenteditable]'))return;
    if(e.key==='Escape'){view.start=null;refresh();}
    const mod=e.ctrlKey||e.metaKey;
    if(mod && e.code==='KeyZ'){e.preventDefault();act(e.shiftKey?'redo':'undo');}
    if(mod && e.code==='KeyS'){e.preventDefault();act('save');}
    if(e.code==='Space' && view.mode==='test' && !e.target.closest?.('button')){e.preventDefault();el.play.click();}
  },true);
  new ResizeObserver(()=>{
    if(root.hidden)return;
    cancelAnimationFrame(timer);timer=requestAnimationFrame(()=>{grid();preview();});
  }).observe(root);
  return {
    inspect,edit,capture,
    show(active){
      root.hidden=!active;
      if(active)refresh();
      else {stop();drag=null;rotation=null;}
    }
  };
}
