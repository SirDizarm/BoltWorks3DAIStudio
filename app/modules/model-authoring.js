// Declarative recipes run inside the editor and use the same mesh, rig and history
// implementations as manual edits. Distances are BWS world units.
function authorCheck(ok,message){mcpBridgeAssert(ok,"INVALID_PARAMS",message);}
function authorId(value){
  authorCheck(typeof value==="string" && /^[\w .-]{1,128}$/.test(value) && !(value in Object.prototype),"Use a unique plain identifier.");
  return value;
}
function authorVec(value,label){return new THREE.Vector3(...mcpBridgeVector(value,label));}
function subdivideAuthorDetail(mesh, spacing) {
  const original=mesh.geometry, source=original.index?original.toNonIndexed():original.clone();
  const pos=source.getAttribute("position"),uv=source.getAttribute("uv");
  const positions=[],uvs=[];
  const scale=mesh.getWorldScale(new THREE.Vector3());
  function point(i){return [pos.getX(i),pos.getY(i),pos.getZ(i),uv?.getX(i)??0,uv?.getY(i)??0];}
  function length(a,b){return Math.hypot((a[0]-b[0])*scale.x,(a[1]-b[1])*scale.y,(a[2]-b[2])*scale.z);}
  function split(a,b,c){
    const edges=[length(a,b),length(b,c),length(c,a)],longest=Math.max(...edges);
    if(longest<=spacing){
      authorCheck(positions.length<900000,"Surface fit exceeds the detail budget. Increase spacing or split the part.");
      for(const p of [a,b,c]){positions.push(p[0],p[1],p[2]);uvs.push(p[3],p[4]);}return;
    }
    const i=edges.indexOf(longest), p=[a,b,c],u=p[i],v=p[(i+1)%3],w=p[(i+2)%3],mid=u.map((x,k)=>(x+v[k])/2);
    split(u,mid,w);split(mid,v,w);
  }
  try{for(let i=0;i<pos.count;i+=3)split(point(i),point(i+1),point(i+2));}finally{source.dispose();}
  const geo=new THREE.BufferGeometry();geo.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  if(uv)geo.setAttribute("uv",new THREE.Float32BufferAttribute(uvs,2));
  return geo;
}

function fitAuthorSurface(mesh,host,direction,thickness,spacing){
  authorCheck(mesh!==host && !mesh.isSkinnedMesh && !mesh.userData.locked,"Choose a separate, unlocked rigid detail.");
  const normal=authorVec(direction,"direction").normalize();
  authorCheck(normal.lengthSq()>.99 && Number.isFinite(thickness) && thickness>0,"Supply an outward direction and a positive relief thickness.");
  mesh.updateWorldMatrix(true,false);host.updateWorldMatrix(true,false);
  const boxSize=new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3()).length();
  spacing??=boxSize/16;authorCheck(Number.isFinite(spacing)&&spacing>=boxSize/256&&spacing>0,"Invalid surface sample spacing.");
  const geometry=subdivideAuthorDetail(mesh,spacing), attr=geometry.attributes.position;
  const proxy=new THREE.Mesh(host.geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  proxy.matrixAutoUpdate=false;proxy.matrixWorld.copy(host.matrixWorld);
  const box=new THREE.Box3().setFromObject(host),center=box.getCenter(new THREE.Vector3());
  const far=center.dot(normal)+box.getSize(new THREE.Vector3()).length()+1;
  const ray=new THREE.Raycaster(),v=new THREE.Vector3(),depths=[];
  let low=Infinity,high=-Infinity;
  for(let i=0;i<attr.count;i++){
    v.fromBufferAttribute(attr,i).applyMatrix4(mesh.matrixWorld);
    const depth=v.dot(normal);depths.push(depth);low=Math.min(low,depth);high=Math.max(high,depth);
  }
  try{
    for(let i=0;i<attr.count;i++){
      v.fromBufferAttribute(attr,i).applyMatrix4(mesh.matrixWorld);
      ray.set(v.clone().addScaledVector(normal,far-depths[i]),normal.clone().negate());
      const hit=ray.intersectObject(proxy,false)[0];
      authorCheck(hit,"The support does not cover the full outline of "+mesh.name+". Check the support and direction.");
      // Slightly sink the base. Keep the visible face above the supporting mesh.
      v.copy(hit.point).addScaledVector(normal,thickness*((depths[i]-low)/Math.max(high-low,1e-9)-.12));
      mesh.worldToLocal(v);attr.setXYZ(i,v.x,v.y,v.z);
    }
    geometry.computeVertexNormals();geometry.computeBoundingSphere();geometry.computeBoundingBox();
    return geometry;
  } catch(error){geometry.dispose();throw error;} finally{proxy.material.dispose();}
}
function authorModel(params){
  const {operation,recipe}=params;
  mcpBridgeAssertAllowedKeys(params,new Set(["operation","recipe","expectedRevision"]),"params");
  authorCheck(mcpBridgeIsPlainObject(recipe),"Supply a recipe object.");
  let affected=[];
  if(operation==="solidMaterial")affected=authorSolidMaterial(recipe);
  else if(operation==="offsetChains")affected=authorOffsetChains(recipe);
  else if(operation==="fitSurface"){
    const mesh=mcpBridgeExactObject(recipe.id),host=mcpBridgeExactObject(recipe.supportId);
    const geometry=fitAuthorSurface(mesh,host,recipe.direction,recipe.thickness,recipe.spacing);
    recordHistory("Seat detail on surface");replaceEditableMeshGeometry(mesh,geometry);affected=[mesh.userData.id];
  }else if(operation==="openRings"){
    const ids=mcpBridgeUniqueIds(recipe.ids),meshes=ids.map(id=>mcpBridgeExactObject(id));
    const ratio=recipe.innerRatio??.8;
    authorCheck(Number.isFinite(ratio)&&ratio>0&&ratio<1&&meshes.every(m=>m.userData.shape==="cylinder"&&!m.userData.locked),"Select unlocked cylinders and an innerRatio between zero and one.");
    recordHistory("Open joint rings");
    for(const mesh of meshes)replaceEditableMeshGeometry(mesh,makeRingLikeGeometry({innerRadius:.48*ratio,outerRadius:.48,depth:1,axis:"y",segments:48}));
    affected=ids;
  }else if(operation==="components"){
    const parts=mcpBridgeBatch(recipe,"parts");
    const specs=parts.map(({kind,outline,depth,start,end,width,...placement},i)=>{
      const spec=mcpBridgeValidateCreateSpec(placement,i);
      authorCheck(!spec.geometry,"Use a component outline or endpoints.");
      if(kind==="plate"){
        authorCheck(Array.isArray(outline)&&outline.length>=3&&outline.length<=256&&outline.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))&&Number.isFinite(depth)&&depth>0,"A plate needs a 2D outline and positive depth.");
        const shape=new THREE.Shape(outline.map(p=>new THREE.Vector2(...p)));
        const geo=new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false});spec.geometry=geometryToData(geo);geo.dispose();
      }else if(kind==="link"){
        const a=authorVec(start,"start"),b=authorVec(end,"end"),axis=b.clone().sub(a);
        authorCheck(axis.length()>1e-6&&Number.isFinite(width)&&width>0,"A link needs distinct endpoints and positive width.");
        spec.shape="cylinder";spec.position=a.clone().lerp(b,.5).toArray();spec.scale=[width/.96,axis.length(),width/.96];
        const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize());
        spec.rotation=new THREE.Euler().setFromQuaternion(q).toArray().slice(0,3).map(THREE.MathUtils.radToDeg);
      }else authorCheck(false,"Choose plate or link.");
      return spec;
    });
    const ids=specs.filter(s=>s.id).map(s=>s.id);
    authorCheck(new Set(ids).size===ids.length&&ids.every(id=>!findObject(id)),"Component IDs must be unique.");
    recordHistory("Build components");
    affected=specs.map(spec=>{
      if(spec.groupId&&!groupRecord(spec.groupId))createSceneGroupRecord({id:spec.groupId,name:spec.groupName||spec.groupId});
      return addObject(spec,{record:false,select:false,update:false}).userData.id;
    });
  }else if(operation==="rig"){
    authorCheck(!rigBones.length && Array.isArray(recipe.bones)&&recipe.bones.length>0&&recipe.bones.length<=512,"Start with an unrigged scene and supply up to 512 parent-first bones.");
    const seen=new Set(),bound=new Set(),bindings=[];
    const bones=recipe.bones.map(b=>{
      const id=authorId(b.id);
      authorCheck(!seen.has(id)&&(!b.parentId||seen.has(b.parentId)),"Bones need unique IDs and parents listed first.");
      const a=authorVec(b.position,"position"),t=authorVec(b.tail,"tail");authorCheck(a.distanceTo(t)>.001,"Bone is too short.");
      seen.add(id);
      authorCheck(Array.isArray(b.parts??[])&&(b.parts??[]).length<=1024,"List exact part IDs.");
      for(const key of b.parts??[]){const mesh=mcpBridgeExactObject(key);authorCheck(!bound.has(key)&&!mesh.userData.locked,"A part can bind to one bone.");bindings.push([mesh,id]);bound.add(key);}
      return {id,name:b.name||id,parentId:b.parentId||null,position:a.toArray(),tail:t.toArray()};
    });
    recordHistory("Build articulated rig");for(const [mesh,id] of bindings)mesh.userData.rigBoneId=id;
    restoreBoneRig({bones,tPoseFittingMode:false,showGuides:false});affected=Array.from(bound);
  }else if(operation==="clip"){
    const {id,name=id,end,fps=24,poses}=recipe;authorId(id);
    authorCheck(!Object.hasOwn(animationState.clips||{},id)&&Number.isInteger(end)&&end>=1&&end<=9999&&Number.isInteger(fps)&&fps>=1&&fps<=120&&Array.isArray(poses)&&poses.length>0&&poses.length<=10000,"Supply a new clip ID, duration, fps and ordered poses.");
    const keys=Object.create(null);let previous=-1;
    for(const pose of poses){
      authorCheck(Number.isInteger(pose.frame)&&pose.frame>previous&&pose.frame<=end&&mcpBridgeIsPlainObject(pose.bones??{})&&Array.isArray(pose.reaches??[])&&Array.isArray(pose.curls??[]),"Each pose needs a distinct increasing frame and bone channels.");
      previous=pose.frame;
      const channels=authorPoseChannels(pose);authorCheck(Object.keys(channels).length>0,"A pose needs at least one channel.");
      for(const [id,channel] of Object.entries(channels)){
        const bone=boneById(authorId(id));authorCheck(bone,"Unknown bone "+id);
        const r=authorVec(channel.rotation??[0,0,0],"rotation").multiplyScalar(Math.PI/180);
        const p=authorVec(channel.offset??[0,0,0],"offset").add(bone.bindPosition);
        (keys[id]??=[]).push({frame:pose.frame,rotation:r.toArray(),position:p.toArray()});
      }
    }
    recordHistory("Author motion clip");animationState.clips[id]={name,end,fps,keys};setActiveAnimationClip(id);syncAnimationClipUi();
  }else authorCheck(false,"Unknown authoring operation.");
  updateAll();mcpBridgeRevision++;return {revision:mcpBridgeRevision,operation,affected};
}
async function authorDownload(params){
  mcpBridgeAssertAllowedKeys(params,new Set(["format","expectedRevision"]),"params");
  authorCheck(objects.length>0,"Open a model before downloading.");
  if(params.format==="project"){
    const filename=safeProjectFileName(currentProjectBaseName());download(filename,createProjectJsonBlob(projectState()),"application/json");return {filename};
  }
  authorCheck(["model","current","all"].includes(params.format),"Choose project, model, current or all.");
  await waitForSceneTextures();
  const filename=await exportFullModelGltf({binary:true,mode:params.format,propagateError:true});return {filename};
}

// Targets and poles are expressed in the upper bone parent's rest frame, using
// the same coordinate origin as the bones. Rotations returned are local XYZ.
function authorPoseChannels(pose){
  const result=Object.assign(Object.create(null),pose.bones??{});
  function setRotation(id,q){
    authorCheck(!Object.hasOwn(result,id),"Multiple pose controls drive "+id);
    result[id]={rotation:new THREE.Euler().setFromQuaternion(q).toArray().slice(0,3).map(THREE.MathUtils.radToDeg)};
  }
  for(const reach of pose.reaches??[]){
    const upper=boneById(reach.upper),lower=boneById(reach.lower);
    authorCheck(upper&&lower&&lower.parentId===upper.id,"Reach needs an upper bone and its immediate child.");
    const a=upper.bindPosition,b=lower.bindPosition,c=lower.bindTail;
    const upperRest=b.clone().sub(a),lowerRest=c.clone().sub(b);
    const l1=upperRest.length(),l2=lowerRest.length();
    const axis=authorVec(reach.target,"target").sub(a),raw=axis.length();
    authorCheck(Math.min(l1,l2,raw)>1e-6,"Reach lengths must be positive.");
    axis.normalize();
    const pole=authorVec(reach.pole,"pole").sub(a);pole.addScaledVector(axis,-pole.dot(axis));
    authorCheck(pole.lengthSq()>1e-10,"Place the bend pole off the reach axis.");pole.normalize();
    const d=THREE.MathUtils.clamp(raw,Math.abs(l1-l2)+1e-7,l1+l2);
    const along=(l1*l1-l2*l2+d*d)/(2*d);
    const first=axis.clone().multiplyScalar(along).addScaledVector(pole,Math.sqrt(Math.max(0,l1*l1-along*along)));
    const second=axis.clone().multiplyScalar(d).sub(first);
    const q1=new THREE.Quaternion().setFromUnitVectors(upperRest.normalize(),first.normalize());
    const q2=new THREE.Quaternion().setFromUnitVectors(lowerRest.normalize(),second.normalize());
    setRotation(upper.id,q1);setRotation(lower.id,q1.clone().invert().multiply(q2));
  }
  for(const curl of pose.curls??[]){
    authorCheck(Array.isArray(curl.chain)&&curl.chain.length&&curl.chain.length<=32&&Array.isArray(curl.degrees)&&curl.degrees.length===curl.chain.length&&curl.degrees.every(Number.isFinite),"Specify one bend angle per joint.");
    const axis=authorVec(curl.axis,"axis");authorCheck(axis.lengthSq()>1e-10,"Specify a local bend axis.");axis.normalize();
    curl.chain.forEach((id,i)=>{
      const b=boneById(id);authorCheck(b&&(!i||b.parentId===curl.chain[i-1]),"List finger joints from base to tip.");
      setRotation(id,new THREE.Quaternion().setFromAxisAngle(axis,THREE.MathUtils.degToRad(curl.degrees[i])));
    });
  }
  return result;
}


function authorSolidMaterial(recipe){
  const ids=mcpBridgeUniqueIds(recipe.ids),meshes=ids.map(id=>mcpBridgeExactObject(id));
  const {color,roughness=.55,materialRule="auto"}=recipe;
  const patch=mcpBridgeValidateUpdatePatch({color,roughness,materialRule},"solidMaterial");
  authorCheck(meshes.every(m=>!m.userData.locked&&!Array.isArray(m.material)&&!m.geometry.getAttribute("color")),"Choose unlocked single-material parts without vertex colors.");
  recordHistory("Apply solid material");
  for(const mesh of meshes){
    mesh.userData.textureHasTransparency=false;
    for(const channel of Object.keys(materialTextureChannels))applyMaterialTextureChannel(mesh,channel,null,null);
    mesh.userData.tintStrength=0;
    mcpBridgeApplyUpdate(mesh,patch);
  }
  return ids;
}

function authorOffsetChains(recipe){
  authorCheck(!activeSkinRuntime,"This operation requires a rigid-part rig.");
  const offsets=new Map();
  for(const move of mcpBridgeBatch(recipe,"moves")){
    const root=boneById(move.bone),delta=authorVec(move.offset,"offset");
    authorCheck(root,"Unknown chain root.");
    const pending=[root];
    while(pending.length){
      const b=pending.pop();
      authorCheck(!offsets.has(b.id),"Each chain must be independent.");
      offsets.set(b.id,delta);
      pending.push(...rigBones.filter(child=>child.parentId===b.id));
    }
  }
  const meshes=objects.filter(m=>offsets.has(m.userData.rigBoneId));
  for(const m of meshes){
    authorCheck(!m.userData.locked&&m.parent===scene&&animationState.bindingRest?.has("rigid:"+m.userData.rigBoneId+":"+m.userData.id),"Chain needs unlocked rigid parts with world-space rest bindings.");
  }
  recordHistory("Move rigid chains");
  animationState.playing=false;
  syncActiveAnimationClip();
  for(const b of rigBones){
    const delta=offsets.get(b.id);if(!delta)continue;
    b.bindPosition.add(delta);b.bindTail.add(delta);
    for(const clip of Object.values(animationState.clips))for(const key of clip.keys?.[b.id]??[]){
      if(Array.isArray(key.position))delta.toArray().forEach((v,i)=>key.position[i]+=v);
    }
  }
  for(const m of meshes){
    const delta=offsets.get(m.userData.rigBoneId);
    const rest=animationState.bindingRest.get("rigid:"+m.userData.rigBoneId+":"+m.userData.id);
    rest.bonePosition.add(delta);rest.objectPosition.add(delta);
  }
  restoreAnimationBindPose({render:false});refreshRigRestFrames();
  if(!tPoseFittingMode)animationSetFrame(animationState.frame);
  return meshes.map(m=>m.userData.id);
}

