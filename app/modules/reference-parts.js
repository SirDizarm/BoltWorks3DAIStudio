function sourcePanelAtlas(geometry, sections, segments, faceted, horizontal, swatch, image) {
  // Each triangle uses one camera. Keep a continuous projection across its two
  // corners at a view boundary by duplicating the UVs there.
  const stride = segments + 1, wall = sections.length * stride;
  const channels = new Map(), corners = [];
  for (let t = 0; t < geometry.indices.length; t += 3) {
    const tri = geometry.indices.slice(t, t + 3);
    const wallFace = tri.every(i => i < wall);
    const columns = tri.map(i => i % stride);
    const u = (Math.min(...columns) + Math.max(...columns)) / (2 * segments);
    const angle = u * 2 * Math.PI;
    const [, , nx, nz] = faceted ? armorProfileAt(u) : [0,0,Math.cos(angle),Math.sin(angle)];
    let view = "swatch";
    if (wallFace) {
      if (sections[0].side && Math.abs(nx) > Math.abs(nz)) view = "side";
      else if (nz >= 0) view = "front";
      else if (sections[0].back) view = "back";
    }
    if (!channels.has(view)) channels.set(view, {minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity});
    const bounds = channels.get(view);
    for (const i of tri) {
      const phase = (i % stride) / segments;
      const [x,z] = faceted ? armorProfileAt(phase) : [Math.cos(phase*2*Math.PI),Math.sin(phase*2*Math.PI)];
      let px, py;
      if (view === "swatch") {
        px = swatch[0] + geometry.uvs[i*2] * (swatch[2]-1);
        py = swatch[1] + (1-geometry.uvs[i*2+1]) * (swatch[3]-1);
      } else {
        const s = sections[Math.floor(i/stride)];
        const [cx,cy,width] = view === "front" ? [s.x,s.y,s.width] : s[view];
        const lateral = (view === "side" ? -z : view === "back" && !horizontal ? -x : x) * width * .497;
        px = cx + (horizontal ? 0 : lateral);
        py = cy + (horizontal ? lateral : 0);
      }
      corners.push([view,px,py]);
      bounds.minX=Math.min(bounds.minX,Math.floor(px)); bounds.maxX=Math.max(bounds.maxX,Math.ceil(px));
      bounds.minY=Math.min(bounds.minY,Math.floor(py)); bounds.maxY=Math.max(bounds.maxY,Math.ceil(py));
    }
  }
  let width=0,height=0;
  for (const b of channels.values()) {
    b.w=b.maxX-b.minX+1; b.h=b.maxY-b.minY+1; b.top=height;
    height+=b.h+4; width=Math.max(width,b.w+4);
  }
  mcpBridgeAssert(width<=8192 && height<=8192 && width*height<=4194304,"LIMIT_EXCEEDED","Crop the source more closely for this part.");
  const canvas=document.createElement("canvas"); canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext("2d"), pixels=ctx.createImageData(width,height);
  for(const b of channels.values()) for(let y=-2;y<b.h+2;y++) for(let x=-2;x<b.w+2;x++) {
    const src=4*((b.minY+Math.min(b.h-1,Math.max(0,y)))*image.width+b.minX+Math.min(b.w-1,Math.max(0,x)));
    pixels.data.set(image.data.subarray(src,src+4),4*((b.top+y+2)*width+x+2));
  }
  ctx.putImageData(pixels,0,0);
  const indexed=geometryFromData(geometry), flat=indexed.toNonIndexed();
  if(faceted) flat.computeVertexNormals();
  const uv=flat.getAttribute("uv");
  corners.forEach(([view,x,y],i)=>{
    const b=channels.get(view);
    uv.setXY(i,(x-b.minX+2.5)/width,1-(b.top+y-b.minY+2.5)/height);
  });
  const result={geometry:{positions:Array.from(flat.attributes.position.array),normals:Array.from(flat.attributes.normal.array),uvs:Array.from(uv.array)},textureUrl:canvas.toDataURL("image/png")};
  indexed.dispose();flat.dispose();
  return result;
}
// Chamfered rectangular cross-section, traversed in the same direction as the round loft.
const armorPerimeter = [[1,0],[1,.62],[.62,1],[-.62,1],[-1,.62],[-1,-.62],[-.62,-1],[.62,-1],[1,-.62],[1,0]];
function armorProfileAt(u) {
  const t=Math.min(1,Math.max(0,u))*9, edge=Math.min(8,Math.floor(t));
  const a=armorPerimeter[edge], b=armorPerimeter[edge+1], f=t-edge;
  return [a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1]),b[1]-a[1],a[0]-b[0]];
}

// Trace an isolated part against transparency or a sampled background color.
function tracePhotoSections(trace, image, axis) {
  mcpBridgeAssertAllowedKeys(trace,new Set(["box","rows","depthRatio","background","tolerance"]),"trace");
  const {box,rows=24,depthRatio=.8,background,tolerance=40}=trace;
  const check=(ok,msg)=>mcpBridgeAssert(ok,"INVALID_PARAMS","trace: "+msg);
  check(Array.isArray(box) && box.length===4 && box.every(Number.isInteger),"box is [left,top,width,height]");
  const [x,y,w,h]=box;
  check(x>=0 && y>=0 && w>=2 && h>=2 && x+w<=image.width && y+h<=image.height,"box must fit inside the reference");
  const horizontal=axis==="x", length=horizontal?w:h;
  check(Number.isInteger(rows) && rows>=2 && rows<=64 && Number.isFinite(depthRatio) && depthRatio>0,"invalid rows or depth ratio");
  check(Number.isFinite(tolerance) && tolerance>=0 && tolerance<=441,"invalid color tolerance");
  if(background!==undefined)check(Array.isArray(background) && background.length===3 && background.every(c=>Number.isInteger(c)&&c>=0&&c<=255),"background must be RGB");
  const sections=[];
  for(let i=0;i<Math.min(length,rows);i++) {
    const along=Math.round(i*(length-1)/(Math.min(length,rows)-1));
    let lo=Infinity,hi=-1;
    for(let j=0;j<(horizontal?h:w);j++) {
      const px=x+(horizontal?along:j),py=y+(horizontal?j:h-1-along);
      const offset=4*(py*image.width+px);
      if(image.data[offset+3]<128)continue;
      if(background && background.reduce((d,c,k)=>d+(c-image.data[offset+k])**2,0)<=tolerance**2)continue;
      lo=Math.min(lo,j);hi=j;
    }
    if(hi<=lo)continue;
    const mid=(lo+hi)/2,width=hi-lo;
    sections.push({x:x+(horizontal?along:mid),y:y+(horizontal?mid:h-1-along),width,depth:width*depthRatio});
  }
  check(sections.length>=2,"no usable silhouette; check the crop and background");
  return sections;
}

// Image measurements use a common origin across parts. Build locally about each
// part's first section so its transform remains useful for posing and editing.
function buildPhotoPart(part, recipe, image) {
  const { width: imageWidth, height: imageHeight, data } = image;
  const requireValue = (ok, message) => mcpBridgeAssert(ok, "INVALID_PARAMS", (part?.name || "Part") + ": " + message);
  mcpBridgeAssertAllowedKeys(part, new Set(["name","axis","profile","sections","trace","segments","capped","swatch","details","groupId","groupName","id"]), "part");
  const { name, axis = "y", segments = 32, capped = true, swatch, details = [] } = part;
  const placement = mcpBridgeValidateCreateSpec(Object.fromEntries(Object.entries(part).filter(([key]) => ["name","groupId","groupName","id"].includes(key))), 0);
  requireValue(typeof name === "string" && name.trim(), "a name is required");
  requireValue(axis === "x" || axis === "y", "axis must be x or y");
  requireValue((part.trace===undefined)!==(part.sections===undefined),"choose trace or sections");
  const sections=part.trace===undefined ? part.sections : tracePhotoSections(part.trace,image,axis);
  requireValue(Array.isArray(sections) && sections.length >= 2 && sections.length <= 64, "provide 2–64 sections");
  requireValue(Array.isArray(swatch) && swatch.length === 4 && swatch.every(Number.isInteger), "swatch must be [left,top,width,height] in pixels");
  const [sx,sy,sw,sh] = swatch;
  requireValue(sx >= 0 && sy >= 0 && sw > 0 && sh > 0 && sx+sw <= imageWidth && sy+sh <= imageHeight, "material swatch extends outside the image");
  const horizontal = axis === "x";
  const unit = recipe.pixelsPerUnit;
  const [ox,oy] = recipe.origin;
  const rings = sections.map((s,i) => {
    mcpBridgeAssertAllowedKeys(s,new Set(["x","y","width","depth","z","back","side"]), name + " section " + i);
    const {x,y,width,depth,z=0,back} = s;
    requireValue([x,y,width,depth,z].every(Number.isFinite) && width>0 && depth>0,"invalid section coordinates or dimensions");
    function inImage(cx,cy,span) {
      const dx = horizontal ? 0 : span/2, dy = horizontal ? span/2 : 0;
      return cx-dx>=0 && cx+dx<imageWidth && cy-dy>=0 && cy+dy<imageHeight;
    }
    requireValue(inImage(x,y,width),"front section falls outside the image");
    if (back !== undefined) requireValue(Array.isArray(back) && back.length===3 && back.every(Number.isFinite) && back[2]>0 && inImage(...back),"invalid back [x,y,width]");
    if(s.side!==undefined)requireValue(!horizontal && Array.isArray(s.side) && s.side.length===3 && s.side.every(Number.isFinite) && s.side[2]>0 && inImage(...s.side),"side landmarks require a vertical part and [x,y,width]");
    return { x: (horizontal ? y-sections[0].y : x-sections[0].x)/unit,
      y: (horizontal ? x-sections[0].x : sections[0].y-y)/unit, z:(z-(sections[0].z||0))/unit,width:width/unit,depth:depth/unit };
  });
  requireValue(sections.every(s=>Boolean(s.back)===Boolean(sections[0].back)),"supply back landmarks for every section or omit them all");
  requireValue(sections.every(s=>Boolean(s.side)===Boolean(sections[0].side)),"supply side landmarks at all sections or omit them");
  requireValue(Array.isArray(details) && details.length<=32 && details.every(d=>Array.isArray(d) && d.length===5 && d.every(Number.isFinite) && d[2]>0 && d[3]>0),"details use [x,y,radiusX,radiusY,depthOffset]");
  const faceted=part.profile==="armor";
  requireValue(part.profile===undefined || faceted || part.profile==="round","profile must be round or armor");
  const perimeterSegments=faceted ? 9 : segments;
  const geometry=mcpBridgeSectionMesh({sections:rings,segments:perimeterSegments,capped},name);
  if(faceted) {
    for(let k=0;k<geometry.positions.length/3;k++){
      const wall=rings.length*(perimeterSegments+1), capVertex=(k-wall)%(perimeterSegments+1);
      if(k>=wall && capVertex===0)continue;
      const ring=k<wall?rings[Math.floor(k/(perimeterSegments+1))]:rings[k<wall+perimeterSegments+1?0:rings.length-1];
      const i=k<wall?k%(perimeterSegments+1):capVertex-1;
      const [x,z]=armorProfileAt(i/perimeterSegments);
      geometry.positions[k*3]=ring.x+x*ring.width/2;
      geometry.positions[k*3+2]=ring.z+z*ring.depth/2;
    }
  }
  const count=(perimeterSegments+1)*rings.length;
  if (details.length) {
    const v=new THREE.Vector3();
    for(let k=0;k<geometry.positions.length/3;k++) {
      const [px,py]=horizontal ? [sections[0].x+geometry.positions[k*3+1]*unit,sections[0].y+geometry.positions[k*3]*unit] : [sections[0].x+geometry.positions[k*3]*unit,sections[0].y-geometry.positions[k*3+1]*unit];
      const capIndex=(k-count)%(perimeterSegments+1);
      const i=k<count ? k%(perimeterSegments+1) : capIndex-1;
      const facing=i<0 ? 0 : Math.max(0,faceted ? armorProfileAt(i/perimeterSegments)[1] : Math.sin(i*2*Math.PI/segments));
      for(const [cx,cy,rx,ry,dz] of details) geometry.positions[k*3+2]+=facing*dz/unit*Math.exp(-(((px-cx)/rx)**2 + ((py-cy)/ry)**2));
    }
    const buffer=geometryFromData(geometry);
    buffer.computeVertexNormals();
    geometry.normals=Array.from(buffer.attributes.normal.array);
    for(let j=0;j<rings.length;j++) {
      const first=j*(perimeterSegments+1)*3,last=first+perimeterSegments*3;
      v.fromArray(geometry.normals,first).add(new THREE.Vector3().fromArray(geometry.normals,last)).normalize();
      v.toArray(geometry.normals,first);v.toArray(geometry.normals,last);
    }
    buffer.dispose();
  }
  if(recipe.textureMode==="source") {
    return {...placement,...sourcePanelAtlas(geometry,sections,perimeterSegments,faceted,horizontal,swatch,image),
      position:[(sections[0].x-ox)/unit,(oy-sections[0].y)/unit,(sections[0].z||0)/unit],
      rotation:[0,0,horizontal?-90:0],color:"#ffffff",textureName:name+" source.png",textureFlipY:true};
  }
  const size=recipe.textureSize, body=Math.floor(size*.8);
  const canvas=document.createElement("canvas"); canvas.width=canvas.height=size;
  const ctx=canvas.getContext("2d"), atlas=ctx.createImageData(size,size);
  // Bake the visible semicircle from the trace. Around the silhouette blend
  // toward either a registered rear view or a mirrored tile of real material.
  const tile=(v,n)=>n===1 ? 0 : n-1-Math.abs(v%(2*(n-1))-(n-1));
  const pixel=(x,y)=>4*(Math.round(y)*imageWidth+Math.round(x));
  const perimeter=Array.from({length:size},(_,col)=>{
    const u=col/(size-1),angle=2*Math.PI*u;
    return faceted ? armorProfileAt(u) : [Math.cos(angle),Math.sin(angle),Math.cos(angle),Math.sin(angle)];
  });
  for(let row=0;row<size;row++) {
    const height=(1-Math.min(1,row/(body-1)))*rings.at(-1).y;
    let j=1;while(j<rings.length-1 && rings[j].y<height)j++;
    const t=(height-rings[j-1].y)/(rings[j].y-rings[j-1].y);
    const mix=(a,b)=>a+(b-a)*t;
    const a=sections[j-1],b=sections[j];
    const cx=mix(a.x,b.x),cy=mix(a.y,b.y),w=mix(a.width,b.width);
    for(let col=0;col<size;col++) {
      const [px,pz,nx,nz]=perimeter[col], lateral=px*.497;
      const facing=nz;
      const front=pixel(cx+(horizontal?0:w*lateral),cy+(horizontal?w*lateral:0));
      let other=pixel(sx+tile(col,sw),sy+tile(row,sh));
      if(a.back && row<body) {
        const bw=mix(a.back[2],b.back[2]);
        other=pixel(mix(a.back[0],b.back[0])-(horizontal?0:bw*lateral),mix(a.back[1],b.back[1])+(horizontal?bw*lateral:0));
      }
      const blend=row>=body?0:Math.max(0,Math.min(1,.5+facing*3));
      const sideWeight=(row<body && a.side) ? Math.abs(nx)/(Math.abs(nx)+Math.abs(nz)) : 0;
      const sidePixel=sideWeight ? pixel(mix(a.side[0],b.side[0])-pz*.497*mix(a.side[2],b.side[2]),mix(a.side[1],b.side[1])) : 0;
      const dst=4*(row*size+col);
      for(let ch=0;ch<3;ch++)atlas.data[dst+ch]=(data[front+ch]*blend+data[other+ch]*(1-blend))*(1-sideWeight)+data[sidePixel+ch]*sideWeight;
      atlas.data[dst+3]=255;
    }
  }
  for(let k=0;k<geometry.uvs.length/2;k++) {
    const v=geometry.uvs[k*2+1];
    geometry.uvs[k*2+1]=k<count ? 1-(.5+(1-v)*(body-1))/size : (.5+v*(size-body-1))/size;
  }
  // Split the face normals at plate edges. The two triangles of a planar face light alike.
  if(faceted) {
    const indexed=geometryFromData(geometry), flat=indexed.toNonIndexed();
    flat.computeVertexNormals();
    for(const [key,attr] of [["positions","position"],["normals","normal"],["uvs","uv"]])geometry[key]=Array.from(flat.attributes[attr].array);
    delete geometry.indices;
    indexed.dispose();flat.dispose();
  }
  ctx.putImageData(atlas,0,0);
  return {...placement,color:"#ffffff",geometry,rotation:[0,0,horizontal?-90:0],
    position:[(sections[0].x-ox)/unit,(oy-sections[0].y)/unit,(sections[0].z||0)/unit],
    textureUrl:canvas.toDataURL("image/png"),textureName:name+" atlas.png",textureFlipY:true};
}

async function createPhotoParts(params) {
  mcpBridgeAssertAllowedKeys(params,new Set(["imageDataUrl","recipe","expectedRevision"]),"params");
  const recipe=params.recipe;
  mcpBridgeAssertAllowedKeys(recipe,new Set(["pixelsPerUnit","origin","textureSize","parts","cleanMasks","textureMode","refresh"]),"recipe");
  const {origin,pixelsPerUnit,parts,textureSize=256}=recipe;
  mcpBridgeAssert(Array.isArray(origin) && origin.length===2 && origin.every(Number.isFinite) && Number.isFinite(pixelsPerUnit) && pixelsPerUnit>0,"INVALID_PARAMS","Supply a pixel origin [x,y] and positive pixelsPerUnit.");
  mcpBridgeAssert([128,256,512,1024].includes(textureSize) && Array.isArray(parts) && parts.length>=1 && parts.length<=64 && parts.length*textureSize**2<=16777216,"INVALID_PARAMS","Use 1–64 parts and 128, 256, 512 or 1024 pixel atlases, up to 16 megapixels per batch.");
  const {imageData}=await decodeImageDataUrl(mcpBridgeImageDataUrl(params.imageDataUrl,"imageDataUrl"));
  const masks=recipe.cleanMasks??[];
  mcpBridgeAssert(Array.isArray(masks)&&masks.length<=64,"INVALID_PARAMS","Use at most 64 clean masks.");
  mcpBridgeAssert(recipe.textureMode===undefined || ["source","blended"].includes(recipe.textureMode),"INVALID_PARAMS","Choose source or blended textures.");
  mcpBridgeAssert(recipe.refresh===undefined || typeof recipe.refresh==="boolean","INVALID_PARAMS","refresh must be boolean.");
  const cleaned=cleanReferenceArtwork(masks,imageData);
  const specs=parts.map(part=>part?.marking ? buildReferenceMark(part,recipe,imageData) : buildPhotoPart(part,{origin,pixelsPerUnit,textureSize,textureMode:recipe.textureMode},cleaned));
  const ids=specs.map(spec=>spec.id).filter(Boolean);
  if(recipe.refresh){
    mcpBridgeAssert(ids.length===parts.length && new Set(ids).size===ids.length && specs.every(s=>s.textureUrl),"INVALID_PARAMS","Refreshing requires unique existing part IDs and photo sections.");
    const targets=ids.map(id=>mcpBridgeExactObject(id));
    mcpBridgeAssert(targets.every(m=>!m.userData.locked && !m.isSkinnedMesh && m.userData.geometry),"INVALID_PARAMS","Refresh editable unlocked shell meshes only.");
    mcpBridgeValidateExpectedRevision({},params,"referenceParts.create");
    recordHistory("Refresh reference surfaces");
    targets.forEach((mesh,i)=>{
      const spec=specs[i];
      replaceEditableMeshGeometry(mesh,geometryFromData(spec.geometry));
      mesh.userData.geometry=spec.geometry;
      const asset=registerTextureAsset(spec.textureName,spec.textureUrl);
      applyTextureToMesh(mesh,spec.textureUrl,asset,true);
    });
    updateAll();mcpBridgeRevision++;
    return {revision:mcpBridgeRevision,parts:targets.map(m=>({id:m.userData.id,name:m.name,texture:m.userData.textureName}))};
  }
  mcpBridgeAssert(new Set(ids).size===ids.length && ids.every(id=>!objects.some(mesh=>mesh.userData.id===id)), "ID_CONFLICT","Part IDs must be unique in the scene.");
  mcpBridgeValidateExpectedRevision({},params,"referenceParts.create");
  recordHistory("Build reference parts");
  const created=specs.map(spec=>{
    if(spec.groupId && !groupRecord(spec.groupId))createSceneGroupRecord({id:spec.groupId,name:spec.groupName||spec.groupId});
    if(spec.textureUrl)spec.textureName=registerTextureAsset(spec.textureName,spec.textureUrl);
    return addObject(spec,{record:false,select:false,update:false});
  });
  selectObject(created[0]);updateAll();mcpBridgeRevision++;
  return {revision:mcpBridgeRevision,createdIds:created.map(o=>o.userData.id),parts:created.map(o=>({name:o.name,triangles:mcpBridgeTriangleCount(o),texture:o.userData.textureName}))};
}

const referencePartsDialog=document.getElementById("referencePartsDialog");
document.getElementById("referencePartsOpen")?.addEventListener("click",()=>referencePartsDialog.showModal());
document.getElementById("referencePartsClose")?.addEventListener("click",()=>referencePartsDialog.close());
document.getElementById("referencePartsForm")?.addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.currentTarget,status=form.querySelector("[role=status]"),button=form.querySelector("[type=submit]");
  button.disabled=true;
  try {
    const files=new FormData(form);
    const recipe=JSON.parse(await files.get("recipe").text());
    const imageDataUrl=await readFileAsDataUrl(files.get("image"));
    const result=await mcpBridgeExecuteCommand({method:"referenceParts.create",params:{recipe,imageDataUrl}});
    status.textContent="Built "+result.parts.length+" editable parts.";
  } catch(error) { status.textContent=error.message; }
  finally { button.disabled=false; }
});
// Trace colored artwork from the original sheet, keeping counters (e.g. in B)
// as holes. Reducing the outline below one pixel keeps diagonal strokes clean.
function buildReferenceMark(part,recipe,image) {
  mcpBridgeAssertAllowedKeys(part,new Set(["name","id","groupId","groupName","marking"]),"marking part");
  const {marking,...placement}=part;
  const spec=mcpBridgeValidateCreateSpec(placement,0);
  mcpBridgeAssertAllowedKeys(marking,new Set(["box","rgb","tolerance","anchor","z","depth","back","largestIsland"]),"marking");
  const {box,rgb,tolerance=90,anchor,z,depth=1,back=false}=marking;
  validatePhotoMask(marking,image);
  mcpBridgeAssert(Array.isArray(anchor)&&anchor.length===2&&anchor.every(Number.isFinite)&&Number.isFinite(z)&&Number.isFinite(depth)&&depth>0&&typeof back==="boolean","INVALID_PARAMS","A marking needs an anchor, z, and positive depth.");
  const [left,top,w,h]=box;
  mcpBridgeAssert(w*h<=1000000,"LIMIT_EXCEEDED","Use a closer marking crop (up to one megapixel).");
  const mask=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=4*((top+y)*image.width+left+x);
    mask[y*w+x]=image.data[k+3]>127 && photoColorMatches(image.data,k,rgb,tolerance);
  }
  if(marking.largestIsland) {
    const seen=new Uint8Array(mask.length);let largest=[];
    for(let start=0;start<mask.length;start++)if(mask[start]&&!seen[start]){
      const island=[start];seen[start]=1;
      for(let i=0;i<island.length;i++){
        const k=island[i],x=k%w;
        for(const other of [x?k-1:-1,x<w-1?k+1:-1,k-w,k+w])
          if(other>=0&&other<mask.length&&mask[other]&&!seen[other]){seen[other]=1;island.push(other);}
      }
      if(island.length>largest.length)largest=island;
    }
    mask.fill(0);for(const k of largest)mask[k]=1;
  }
  const inside=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&mask[y*w+x];
  const loops=new Map(), stride=w+1;
  function edge(a,b){if(!loops.has(a))loops.set(a,[]);loops.get(a).push(b);}
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(inside(x,y)){
    const a=y*stride+x;
    if(!inside(x,y-1))edge(a,a+1);
    if(!inside(x+1,y))edge(a+1,a+stride+1);
    if(!inside(x,y+1))edge(a+stride+1,a+stride);
    if(!inside(x-1,y))edge(a+stride,a);
  }
  const shapePath=new THREE.ShapePath();
  while(loops.size){
    const start=loops.keys().next().value;let key=start;const points=[];
    do{
      points.push(new THREE.Vector2(key%stride,-Math.floor(key/stride)));
      const next=loops.get(key);const end=next.pop();if(!next.length)loops.delete(key);key=end;
    }while(key!==start);
    const corners=points.filter((b,i)=>{const a=points[(i+points.length-1)%points.length],c=points[(i+1)%points.length];return (b.x-a.x)*(c.y-b.y)!==(b.y-a.y)*(c.x-b.x);});
    if(corners.length<3)continue;
    shapePath.moveTo(corners[0].x,corners[0].y);
    for(const point of corners.slice(1))shapePath.lineTo(point.x,point.y);
    shapePath.currentPath.closePath();
  }
  const shapes=shapePath.toShapes(false);
  mcpBridgeAssert(shapes.length,"INVALID_PARAMS","No marking found inside the crop at this color tolerance.");
  const geometry=new THREE.ExtrudeGeometry(shapes,{depth,bevelEnabled:false,steps:1});
  geometry.translate(-w/2,h/2,0);geometry.scale(1/recipe.pixelsPerUnit,1/recipe.pixelsPerUnit,1/recipe.pixelsPerUnit);
  const data=geometryToData(geometry);geometry.dispose();
  return {...spec,geometry:data,position:[(anchor[0]-recipe.origin[0])/recipe.pixelsPerUnit,(recipe.origin[1]-anchor[1])/recipe.pixelsPerUnit,z/recipe.pixelsPerUnit],rotation:[0,back?180:0,0],color:"#"+rgb.map(c=>c.toString(16).padStart(2,"0")).join(""),roughness:.58};
}

function validatePhotoMask(mark,image){
  const {box,rgb,tolerance=90}=mark;
  const color=c=>Array.isArray(c)&&c.length===3&&c.every(k=>Number.isInteger(k)&&k>=0&&k<=255);
  mcpBridgeAssert(Array.isArray(box)&&box.length===4&&box.every(Number.isInteger)&&box[0]>=0&&box[1]>=0&&box[2]>0&&box[3]>0&&box[0]+box[2]<=image.width&&box[1]+box[3]<=image.height&&color(rgb)&&Number.isFinite(tolerance)&&tolerance>=0&&tolerance<=441,"INVALID_PARAMS","Invalid photo mask bounds, RGB or tolerance.");
  if("fill" in mark)mcpBridgeAssert(color(mark.fill),"INVALID_PARAMS","Mask fill must be RGB.");
}
function photoColorMatches(p,k,rgb,tolerance){
  return (p[k]-rgb[0])**2+(p[k+1]-rgb[1])**2+(p[k+2]-rgb[2])**2<=tolerance**2;
}
function cleanReferenceArtwork(masks,image){
  if(!masks.length)return image;
  const data=new Uint8ClampedArray(image.data);
  for(const mark of masks){
    mcpBridgeAssertAllowedKeys(mark,new Set(["box","rgb","tolerance","fill"]),"clean mask");
    validatePhotoMask(mark,image);mcpBridgeAssert(mark.fill,"INVALID_PARAMS","Specify the base surface fill color.");
    const [x,y,w,h]=mark.box;
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
      const k=4*(j*image.width+i);
      if(photoColorMatches(data,k,mark.rgb,mark.tolerance??90))data.set(mark.fill,k);
    }
  }
  return {width:image.width,height:image.height,data};
}

