// Work in texture pixels. Never sample the shaded framebuffer or modify a cached source.
const paintToggle = document.querySelector("#modelPaintToggle");
const paintBar = document.querySelector("#modelPaintBar");
const paintColor = document.querySelector("#modelPaintColor");
const paintSize = document.querySelector("#modelPaintSize");
const paintHint = document.querySelector("#modelPaintHint");
const paintHelp = paintHint.textContent;
const paintRay = new THREE.Raycaster();
const paintSample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
paintSample.canvas.width = paintSample.canvas.height = 1;
let modelStroke = null;

function setModelPaint(active) {
  if (active === !paintBar.hidden) return;
  finishModelStroke();
  document.body.classList.toggle("model-painting", active);
  paintBar.hidden = !active;
  paintToggle.classList.toggle("active", active);
  paintToggle.setAttribute("aria-pressed", String(active));
  paintHint.textContent = paintHelp;
  pendingScenePick = null;
  updateTransformAttachment();
  canvas.style.removeProperty("cursor");
  if (active) canvas.focus();
}
paintToggle.onclick = () => setModelPaint(paintBar.hidden);
document.querySelector("#modelPaintDone").onclick = () => setModelPaint(false);
paintSize.onchange = () => paintSize.value = pencilPixels();
function pencilPixels() {
  return Math.min(64, Math.max(1, Math.round(Number(paintSize.value) || 1)));
}

function paintModifier(held) {
  if (!paintBar.hidden) {
    if (held) canvas.style.setProperty("cursor", textureEditorCursor("eyedropper"), "important");
    else canvas.style.removeProperty("cursor");
  }
  if (textureEditorState.open && textureEditorState.tool === "pen") {
    hideTextureEditorPointerPreview();
    if (held) els.textureEditorCanvas.style.cursor = textureEditorCursor("eyedropper");
    else syncTextureEditorCursor();
  }
}
window.addEventListener("keydown", event => {
  if (event.key === "Control") paintModifier(true);
  if (event.key === "Escape" && !textureEditorState.open) setModelPaint(false);
}, true);
window.addEventListener("keyup", event => {
  if (event.key === "Control") paintModifier(false);
}, true);
window.addEventListener("blur", () => { paintModifier(false); finishModelStroke(); });

function modelPaintHit(x, y, rect, pick) {
  paintRay.setFromCamera({ x: (x - rect.left) * 2 / rect.width - 1, y: 1 - (y - rect.top) * 2 / rect.height }, camera);
  for (const hit of paintRay.intersectObjects(objects, false)) {
    const mesh = hit.object;
    let parent = mesh;
    while (parent && parent.visible) parent = parent.parent;
    if (parent || mesh.userData.hidden || !mesh.material.visible || !mesh.material.opacity) continue;
    const map = mesh.material.map;
    if (!map) return { mesh, color: "#" + mesh.material.color.getHexString() };
    if (!hit.uv || !map.image?.width) throw Error("This surface needs a loaded image and UVs.");
    if (map.matrixAutoUpdate) map.updateMatrix();
    const uv = map.transformUv(hit.uv.clone());
    const u = THREE.MathUtils.clamp(Math.floor(uv.x * map.image.width), 0, map.image.width - 1);
    const v = THREE.MathUtils.clamp(Math.floor(uv.y * map.image.height), 0, map.image.height - 1);
    let color;
    if (pick || mesh.material.alphaTest > 0) {
      paintSample.clearRect(0, 0, 1, 1);
      paintSample.drawImage(map.image, u, v, 1, 1, 0, 0, 1, 1);
      const rgba = paintSample.getImageData(0, 0, 1, 1).data;
      if (rgba[3] / 255 < mesh.material.alphaTest) continue;
      color = "#" + Array.from(rgba.slice(0, 3), c => c.toString(16).padStart(2, "0")).join("");
    }
    return { mesh, u, v, color, face: hit.faceIndex };
  }
}

function startModelImage(mesh) {
  const material = mesh.material;
  const old = material.map;
  let image, layout;
  if (old) {
    image = readImageToCanvas(old.image);
    image.getContext("2d").getImageData(0, 0, 1, 1);
  } else {
    image = document.createElement("canvas");
    image.width = image.height = 512;
    const ctx = image.getContext("2d");
    ctx.fillStyle = "#" + material.color.getHexString();
    ctx.fillRect(0, 0, image.width, image.height);
    // Primitive faces often reuse the full UV square. Separate them before the first dab.
    if (!mesh.geometry.attributes.uv || (!mesh.isSkinnedMesh && mesh.userData.shape !== "custom" &&
        !material.normalMap && !material.metalnessMap && !material.roughnessMap && !material.emissiveMap)) {
      const plan = buildSmartUvLayoutPlan(mesh.geometry, { seamAngle: 45, padding: 3, atlasSize: image.width });
      try {
        if (!plan.safe) throw Error("Unwrap this part first. " + plan.reason);
        layout = geometryWithUvPlan(plan);
      } finally { disposeUvUnwrapPlan(plan); }
    }
  }
  recordHistory("paint on model");
  if (layout) replaceEditableMeshGeometry(mesh, layout);
  const map = old ? old.clone() : new THREE.CanvasTexture(image);
  if (old) map.source = new THREE.Source(image);
  else {
    applyTextureTransform(map, mesh.userData);
    material.color.set(0xffffff);
    mesh.userData.color = "#ffffff";
  }
  const name = mesh.userData.textureName || nextTextureLibraryName(mesh.name + " Paint");
  const users = objects.filter(part => part === mesh || (old && part.userData.textureName === name &&
    part.userData.textureUrl === mesh.userData.textureUrl));
  material.map = map;
  material.needsUpdate = true;
  old?.dispose();
  paintHint.textContent = name + (users.length > 1 ? " · shared by " + users.length + " parts" : "");
  return { mesh, users, name, map, image, ctx: image.getContext("2d") };
}

function modelDab(x, y, rect, pick) {
  const stroke = modelStroke;
  let hit = modelPaintHit(x, y, rect, pick);
  if (!hit || pick) {
    stroke.last = null;
    if (hit) {
      paintColor.value = hit.color;
      paintHint.textContent = "Picked " + hit.color;
    }
    return;
  }
  if (!stroke.target) {
    stroke.target = startModelImage(hit.mesh);
    if (hit.u === undefined) hit = modelPaintHit(x, y, rect, false);
  }
  const target = stroke.target;
  if (!hit || hit.mesh !== target.mesh) { stroke.last = null; return; }
  const size = pencilPixels();
  const offset = Math.floor(size / 2);
  target.ctx.fillStyle = paintColor.value;
  // Interpolate in UV space only on the same triangle. Sample across seams in screen space.
  const prev = stroke.last?.face === hit.face ? stroke.last : hit;
  const n = Math.max(1, Math.abs(hit.u - prev.u), Math.abs(hit.v - prev.v));
  const steps = n > Math.min(target.image.width, target.image.height) / 2 ? 1 : n;
  for (let i = 1; i <= steps; i++) {
    target.ctx.fillRect(Math.round(prev.u + (hit.u - prev.u) * i / steps) - offset,
      Math.round(prev.v + (hit.v - prev.v) * i / steps) - offset, size, size);
  }
  target.map.needsUpdate = true;
  stroke.last = hit;
}

function finishModelStroke() {
  const stroke = modelStroke;
  if (!stroke) return;
  modelStroke = null;
  if (canvas.hasPointerCapture(stroke.id)) canvas.releasePointerCapture(stroke.id);
  if (!stroke.target) return;
  const { mesh, map, users, name, image } = stroke.target;
  const url = image.toDataURL("image/png");
  registerTextureAsset(name, url, { replace: true });
  for (const part of users) {
    const material = part.material;
    if (part !== mesh && material.map !== map) {
      const old = material.map;
      material.map = old?.clone() || map.clone();
      material.map.source = map.source;
      material.map.needsUpdate = true;
      old?.dispose();
    }
    part.userData.textureName = name;
    part.userData.textureUrl = url;
    part.userData.textureFlipY = material.map.flipY;
    syncImageSampling(part, material, material.map);
  }
  refreshTextureLibraryUi();
  syncInspector();
  updateAll();
}

function handleModelPaint(event) {
  if (paintBar.hidden || event.target !== canvas) return;
  if (event.type === "pointerdown") {
    if (event.button !== 0 || spaceCameraMode || modelStroke) return;
    pendingScenePick = null;
    modelStroke = { id: event.pointerId, x: event.clientX, y: event.clientY, pick: event.ctrlKey };
    canvas.setPointerCapture(event.pointerId);
  }
  const stroke = modelStroke;
  if (!stroke || stroke.id !== event.pointerId) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type !== "pointerdown" && event.type !== "pointermove") return finishModelStroke();
  const rect = canvas.getBoundingClientRect();
  const dx = event.clientX - stroke.x, dy = event.clientY - stroke.y;
  const pick = stroke.pick || event.ctrlKey;
  const count = pick ? 1 : Math.min(128, Math.max(1, Math.ceil(Math.hypot(dx, dy))));
  try {
    for (let i = 1; i <= count; i++) modelDab(stroke.x + dx * i / count, stroke.y + dy * i / count, rect, pick);
    stroke.x = event.clientX;
    stroke.y = event.clientY;
  } catch (error) {
    finishModelStroke();
    paintHint.textContent = error.name === "SecurityError" ? "Use a local image to paint this texture." : error.message;
  }
}
for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.parentElement.addEventListener(type, handleModelPaint, true);
}
