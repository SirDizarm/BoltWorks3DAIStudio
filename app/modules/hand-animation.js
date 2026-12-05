function openHandAnimation() {
  const workspaceScene=scene;
  const source = activeSkinRuntime;
  let clipId = animationState.activeClipId;
  let sourceClip = animationState.clips[clipId];
  let tracks = animationState.keys, fps = animationState.fps;
  const sortedTracks = new Map();
  const draft = new Map();
  const dialog = document.createElement('dialog');
  dialog.className = 'hand-animation-dialog';
  dialog.setAttribute('aria-label', 'Part Animation');
  dialog.innerHTML = `<h2>Part Animation</h2>
    <label>Animation <select data-clip></select></label>
    <label>Isolate part <select data-root></select></label>
    <div class="hand-stage"></div>
    <label>Animate joint <select data-joint></select></label>
    <div data-fitting hidden><label>Parent joint <select data-parent></select></label> <button data-bind>Bind part at pivot</button></div>
    <div class="hand-angles"></div>
    <label>Frame <output data-frame-label></output><input data-frame type="range" min="0" step="1"></label>
    <div class="hand-actions"><button data-play>Play</button><button data-apply>Attach to model</button><button data-close>Cancel</button></div>
    <p data-status role="status"></p>`;
  document.body.append(dialog);
  const get = selector => dialog.querySelector(selector);
  const clipSelect=get('[data-clip]');
  for(const [id,clip] of Object.entries(animationState.clips))clipSelect.add(new Option(clip.name || id,id));
  clipSelect.value=clipId;
  const rootSelect = get('[data-root]'), jointSelect = get('[data-joint]'), slider = get('[data-frame]');
  slider.max = animationState.end;
  slider.value = animationState.frame;
  const editableBones = rigBones;
  const bones = editableBones.map(b => ({...b,position:b.position.clone(),tail:b.tail.clone()}));
  const rigidParts = new Map();
  const bindings = new Map(collectAnimationBindings().map(({bone,object})=>[object,bone]));
  for(const mesh of objects){
    if(!mesh.geometry || mesh.isSkinnedMesh || mesh===source?.avatar)continue;
    mesh.updateWorldMatrix(true,false);
    const copy=new THREE.Mesh(mesh.geometry,mesh.material);
    mesh.matrixWorld.decompose(copy.position,copy.quaternion,copy.scale);
    const bone=bindings.get(mesh);
    const rest=bone && animationState.bindingRest?.get("rigid:"+bone.id+":"+mesh.userData.id);
    rigidParts.set(mesh,{copy,bone,rest});
  }
  for (const b of bones) rootSelect.add(new Option(b.name || b.id,b.id));
  const partOptions=new Map();
  for(const [mesh,{bone}] of rigidParts)if(!bone){
    const value="part:"+mesh.userData.id;
    partOptions.set(value,mesh);rootSelect.add(new Option(mesh.name,value));
  }
  if(checkedIds.size>1 && [...rigidParts.keys()].some(mesh=>checkedIds.has(mesh.userData.id)))
    rootSelect.add(new Option("Checked parts","checked-parts"));
  const preferredBone=bindings.get(selected)?.id || selectedBoneId;
  rootSelect.value = (selected && partOptions.has("part:"+selected.userData.id) && "part:"+selected.userData.id)
    || (rootSelect.querySelector('option[value="checked-parts"]') && "checked-parts")
    || bones.find(b=>b.id===preferredBone)?.id || bones.find(b=>/wrist|hand/i.test(b.name||b.id))?.id || rootSelect.options[0]?.value || "";
  const original = source?.importedRoot || source?.avatar;
  const clone = original ? cloneSkeleton(original) : new THREE.Group();
  const originals = [], copies = [];
  original?.traverse(o => originals.push(o));
  clone.traverse(o => copies.push(o));
  const paired = new Map(originals.map((o,i) => [o,copies[i]]));
  const threeBones = new Map([...source?.threeBones || []].map(([id,b]) => [id,paired.get(b)]).filter(([,b])=>b));
  const skins = copies.filter(o => o.isSkinnedMesh);
  const runtime = {...source, bones, threeBones, importedSkins: skins, importedRoot: clone,
    avatar: paired.get(source?.avatar), skeleton: skins[0]?.skeleton};
  const ids = new Map([...threeBones].map(([id,b]) => [b,id]));
  const baseGeometry = new Map(skins.map(mesh => [mesh,mesh.geometry]));
  const previewScene = new THREE.Scene();
  for(const {copy} of rigidParts.values())previewScene.add(copy);
  previewScene.background = new THREE.Color(0x202a31);
  previewScene.add(clone, new THREE.HemisphereLight(0xffffff,0xaaa6a0,2));
  const light = new THREE.DirectionalLight(0xffffff,2);
  light.position.set(2,4,3); previewScene.add(light);
  const camera = new THREE.PerspectiveCamera(36,1,.001,10000);
  const preview = new THREE.WebGLRenderer({antialias:true});
  const stage = get('.hand-stage'); stage.append(preview.domElement);
  const orbit = new OrbitControls(camera,preview.domElement);
  orbit.enablePan=false;
  const filtered = [];
  const visibleVertices=new Map(), bounds=new THREE.Box3(), vertex=new THREE.Vector3(), offset=new THREE.Vector3();
  function followPart() {
    bounds.makeEmpty();
    for(const [mesh,vertices] of visibleVertices){
      mesh.updateWorldMatrix(true,false);
      for(const v of vertices)bounds.expandByPoint(mesh.localToWorld(mesh.getVertexPosition(v,vertex)));
    }
    for(const {copy} of rigidParts.values())if(copy.visible)bounds.expandByObject(copy);
    if(bounds.isEmpty())return;
    bounds.getCenter(offset).sub(orbit.target);
    camera.position.add(offset);
    orbit.target.add(offset);
    orbit.update();
  }
  let raf = 0, playing = false, startTime = 0;
  const axisInputs = ['X','Y','Z'].map((axis,i) => {
    const label = document.createElement('label'), input = document.createElement('input');
    label.textContent = axis + ' (°) '; input.type = 'number'; input.step = '1';
    input.setAttribute('aria-label','Rotate ' + axis);
    label.append(input); get('.hand-angles').append(label);
    input.onchange = () => {
      if (!input.value || !Number.isFinite(input.valueAsNumber)) return;
      const id = jointSelect.value, frame = Number(slider.value);
      const key = sample(id,frame);
      key.rotation[i] = THREE.MathUtils.degToRad(input.valueAsNumber);
      if (!draft.has(id)) draft.set(id,new Map());
      draft.get(id).set(frame,key);
      sortedTracks.delete(id);
      clipSelect.disabled = rootSelect.disabled = true; get('[data-apply]').disabled = false;
      pose();
    };
    return input;
  });
  function sample(id,frame) {
    const bone = boneById(id);
    let sorted=sortedTracks.get(id);
    if(!sorted){
      const keys = new Map((tracks[id] || []).map(k => [k.frame,k]));
    for (const [f,k] of draft.get(id) || []) keys.set(f,k);
      sorted = [...keys.values()].sort((a,b) => a.frame-b.frame);
      sortedTracks.set(id,sorted);
    }
    if (!sorted.length) return {frame,position:bone.bindPosition.toArray(),rotation:bone.bindRotation.toArray().slice(0,3)};
    const hi = sorted.find(k => k.frame >= frame) || sorted.at(-1);
    const lo = sorted.findLast(k => k.frame <= frame) || sorted[0];
    const t = hi.frame === lo.frame ? 0 : (frame-lo.frame)/(hi.frame-lo.frame);
    const key = {...structuredClone(lo),frame};
    for (const field of ['position','rotation','scale']) {
      if (lo[field] && hi[field]) key[field] = lo[field].map((v,i) => v+(hi[field][i]-v)*t);
    }
    return key;
  }
  const bonesById=new Map(bones.map(b=>[b.id,b]));
  function pose(frame=Number(slider.value)) {
    const poses = new Map(bones.map(b => [b.id,sample(b.id,frame)]));
    if(skins.length)applySkinnedPose(poses,{...runtime,bones:bones.filter(b=>threeBones.has(b.id))});
    const channels=new Map([...poses].map(([id,k])=>[id,{position:new THREE.Vector3(...k.position),rotation:new THREE.Vector3(...k.rotation)}]));
    const lookup=id=>bonesById.get(id);
    const resolved=new Map(),visited=new Set(),frames=new Map();
    for(const b of bones)poseBoneWithChildren(b,visited,resolved,channels,frames,lookup);
    for(const [mesh,{copy,bone,rest}] of rigidParts){
      if(!bone || !rest)continue;
      const q=threeBones.get(bone.id);
      const rotation=(q?q.getWorldQuaternion(new THREE.Quaternion()):resolved.get(bone.id+":worldQuat").clone()).multiply(rest.boneQuaternion.clone().invert());
      const position=q?q.getWorldPosition(new THREE.Vector3()):resolved.get(bone.id+":pos");
      copy.position.copy(rest.objectPosition).sub(rest.bonePosition).applyQuaternion(rotation).add(position);
      copy.quaternion.copy(rotation).multiply(rest.objectQuaternion);
      if(mesh.parent){copy.updateMatrix();new THREE.Matrix4().multiplyMatrices(mesh.parent.matrixWorld,copy.matrix).decompose(copy.position,copy.quaternion,copy.scale);copy.scale.copy(mesh.getWorldScale(new THREE.Vector3()));}
    }
    const key = poses.get(jointSelect.value);
    axisInputs.forEach((input,i) => { if (key) input.value = THREE.MathUtils.radToDeg(key.rotation[i]).toFixed(1); });
    get('[data-frame-label]').textContent = Math.floor(frame);
    followPart();
  }
  function isolate() {
    const branch = new Set([rootSelect.value]);
    for (const b of bones) {
      for (let p=b; p; p=boneById(p.parentId)) {
        if (p.id===rootSelect.value) {branch.add(b.id);break;}
      }
    }
    jointSelect.replaceChildren(...bones.filter(b => branch.has(b.id)).map(b => new Option(b.name || b.id,b.id)));
    filtered.splice(0).forEach(g => g.dispose());
    clone.traverse(o => {if(o.isMesh && !o.isSkinnedMesh) o.visible=false;});
    visibleVertices.clear();
    pose();
    const box = new THREE.Box3(), point = new THREE.Vector3();
    for (const mesh of skins) {
      const base = baseGeometry.get(mesh), weights = base.attributes.skinWeight, indices = base.attributes.skinIndex;
      const membership = mesh.skeleton.bones.map(b => branch.has(ids.get(b)));
      const accepted = new Uint8Array(weights.count);
      for (let v=0;v<weights.count;v++) {
        let total=0;
        for(let i=0;i<4;i++) if(membership[indices.getComponent(v,i)]) total+=weights.getComponent(v,i);
        accepted[v]=Number(total>=.5);
      }
      const geometry = base.clone(); geometry.clearGroups();
      const faces=[], count=base.index?.count ?? weights.count;
      for(const group of base.groups.length ? base.groups : [{start:0,count,materialIndex:0}]) {
        const start=faces.length;
        for(let i=group.start;i+2<Math.min(count,group.start+group.count);i+=3) {
          const a=base.index?.getX(i)??i,b=base.index?.getX(i+1)??i+1,c=base.index?.getX(i+2)??i+2;
          if(accepted[a]+accepted[b]+accepted[c]>=2) faces.push(a,b,c);
        }
        if(faces.length>start) geometry.addGroup(start,faces.length-start,group.materialIndex);
      }
      geometry.setIndex(faces); filtered.push(geometry); mesh.geometry=geometry;mesh.visible=faces.length>0;
      mesh.frustumCulled=false;
      visibleVertices.set(mesh,new Set(faces));
      for(const v of visibleVertices.get(mesh)) box.expandByPoint(mesh.localToWorld(mesh.getVertexPosition(v,point)));
    }
    const part=partOptions.get(rootSelect.value);
    const checked=rootSelect.value==="checked-parts";
    for(const [mesh,{copy,bone}] of rigidParts){
      copy.visible=mesh===part || (checked && checkedIds.has(mesh.userData.id)) || !!(bone && branch.has(bone.id));
      if(copy.visible)box.expandByObject(copy);
    }
    get("[data-fitting]").hidden=!part;
    if(part)box.getCenter(pivot.position);
    pivot.visible=!!part;
    const empty=box.isEmpty();
    axisInputs.forEach(input => input.disabled=empty || !jointSelect.value);
    get('[data-status]').textContent=empty?(rootSelect.length?'Choose a joint or a mesh part with visible geometry.':'Open a model to inspect a part.') : part?'Double-click the part to place its joint pivot, then bind it.':'Drag to orbit. Scroll to zoom.';
    if (!empty) {
      box.getCenter(orbit.target);
      const size=Math.max(.005,box.getSize(point).length());
      camera.position.copy(orbit.target).addScaledVector(new THREE.Vector3(.45,.65,1).normalize(),size*1.65);
      pivot.scale.setScalar(size*.015);camera.near=size/1000;camera.far=size*1000;camera.updateProjectionMatrix();orbit.update();
    }
  }
  const pivot=new THREE.Mesh(new THREE.SphereGeometry(1,12,8),new THREE.MeshBasicMaterial({color:0xf5b642,depthTest:false}));
  pivot.renderOrder=10;pivot.visible=false;previewScene.add(pivot);
  const parentSelect=get("[data-parent]");parentSelect.add(new Option("New root",""));
  bones.forEach(b=>parentSelect.add(new Option(b.name||b.id,b.id)));
  preview.domElement.ondblclick=event=>{
    const mesh=partOptions.get(rootSelect.value);if(!mesh)return;
    const rect=preview.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
    const hit=ray.intersectObject(rigidParts.get(mesh).copy,false)[0];if(hit)pivot.position.copy(hit.point);
  };
  get("[data-bind]").onclick=()=>{
    const mesh=partOptions.get(rootSelect.value);
    if(!mesh || !objects.includes(mesh) || mesh.userData.locked || bindings.has(mesh))return;
    // BWS stores rigid bindings in workspace coordinates. Preserve a nested
    // mesh's world transform when promoting it to an independent rigged part.
    recordHistory("Bind model part");
    if(mesh.parent!==workspaceScene)workspaceScene.attach(mesh);
    const worldPivot=pivot.position.clone();
    const parent=boneById(parentSelect.value);
    if(parent){
      const rotation=parent.poseWorldQuaternion || boneQuaternionFromRotation(parent.rotation);
      worldPivot.sub(parent.position).applyQuaternion(rotation.clone().invert())
        .applyQuaternion(resolveBoneRestFrame(parent).worldQuaternion).add(parent.bindPosition);
    }
    const b={id:freshBoneId(),name:mesh.name+" joint",parentId:parent?.id||null,position:worldPivot,rotation:new THREE.Vector3(),tail:worldPivot.clone().add(new THREE.Vector3(0,Math.max(.01,pivot.scale.x*8),0))};
    const restPosition=mesh.position.clone(),restQuaternion=mesh.quaternion.clone();
    if(parent){
      const delta=resolveBoneRestFrame(parent).worldQuaternion.clone().multiply((parent.poseWorldQuaternion||boneQuaternionFromRotation(parent.rotation)).clone().invert());
      restPosition.sub(parent.position).applyQuaternion(delta).add(parent.bindPosition);restQuaternion.premultiply(delta);
    }
    rigBones.push(b);initializeBoneRestState(b,{capture:true});mesh.userData.rigBoneId=b.id;
    animationState.bindingRest ||= new Map();
    animationState.bindingRest.set("rigid:"+b.id+":"+mesh.userData.id,{object:mesh,bonePosition:b.bindPosition.clone(),boneRotation:b.bindRotation.clone(),boneQuaternion:new THREE.Quaternion(),objectPosition:restPosition,objectRotation:new THREE.Euler().setFromQuaternion(restQuaternion),objectQuaternion:restQuaternion});
    bonesGlued=true;selectedBoneId=b.id;updateAll();rebuildBoneVisuals();syncBonePanel();updateAnimationPanel();
    dialog.close();openHandAnimation();
  };
  function restartClock(){startTime=performance.now()-Number(slider.value)*1000/fps;}
  clipSelect.onchange=()=>{
    sortedTracks.clear();
    clipId=clipSelect.value;
    sourceClip=animationState.clips[clipId];
    const active=clipId===animationState.activeClipId;
    tracks=active ? animationState.keys : sourceClip.keys || {};
    fps=active ? animationState.fps : Math.max(1,Number(sourceClip.fps)||24);
    slider.max=active ? animationState.end : sourceClip.end ?? 48;
    slider.value=0;
    restartClock();
    pose();
  };
  rootSelect.onchange=isolate;
  slider.oninput=()=>{restartClock();pose();};
  jointSelect.onchange=()=>pose();
  get('[data-play]').onclick=()=>{
    playing=!playing;get('[data-play]').textContent=playing?'Pause':'Play';
    restartClock();
  };
  get('[data-apply]').disabled=true;
  get('[data-apply]').onclick=()=>{
    if (activeSkinRuntime!==source || animationState.clips[clipId]!==sourceClip) {
      get('[data-status]').textContent='The source clip changed. Close and reopen Part Animation.';return;
    }
    if(animationState.activeClipId!==clipId)setActiveAnimationClip(clipId);
    recordBoneHistory('Attach part animation');
    for(const [id,edits] of draft) {
      const keys=new Map((animationState.keys[id]||[]).map(k=>[k.frame,k]));
      for(const [f,k] of edits) keys.set(f,k);
      animationState.keys[id]=[...keys.values()].sort((a,b)=>a.frame-b.frame);
    }
    syncActiveAnimationClip();
    if(tPoseFittingMode)setTPoseFittingMode(false);
    animationSetFrame(Number(slider.value));
    dialog.close();
  };
  get('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    cancelAnimationFrame(raf);orbit.dispose();pivot.geometry.dispose();pivot.material.dispose();filtered.forEach(g=>g.dispose());
    new Set(skins.map(mesh=>mesh.skeleton)).forEach(s=>s.dispose());
    preview.dispose();preview.forceContextLoss();dialog.remove();
  },{once:true});
  animationState.playing=false;
  dialog.showModal();isolate();
  function render(t) {
    const w=stage.clientWidth,h=stage.clientHeight;
    if(preview.domElement.width!==w || preview.domElement.height!==h) {
      preview.setSize(w,h,false);camera.aspect=w/Math.max(1,h);camera.updateProjectionMatrix();
    }
    if(playing) {
      const frame=Math.max(0,(t-startTime)*fps/1000)%(Number(slider.max)+1);
      slider.value=Math.floor(frame);
      pose(Math.min(frame,Number(slider.max)));
    }
    preview.render(previewScene,camera);raf=requestAnimationFrame(render);
  }
  raf=requestAnimationFrame(render);
}
document.getElementById("handAnimationOpenBtn")?.addEventListener("click",openHandAnimation);
