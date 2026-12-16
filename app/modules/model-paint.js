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
  clearPaintHover();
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
    const tile = hit.uv.clone().applyMatrix3(map.matrix);
    const tileIndex = value => value === 1 ? 0 : Math.floor(value);
    return { mesh, u, v, color, face: hit.faceIndex, tileX: tileIndex(tile.x), tileY: tileIndex(tile.y) };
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
  if (event.type === "pointermove" || event.type === "pointerdown" || event.type === "pointerup") {
    paintPointer = { x: event.clientX, y: event.clientY, dirty: true };
  }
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

// The guide exists only during the main viewport draw. The texture, undo
// snapshots, reference views and exports always see the original material.
const paintPixel = document.createElement("div");
paintPixel.id = "modelPaintPixel";
paintPixel.hidden = true;
document.body.append(paintPixel);
const paintCell = new THREE.Vector4();
const paintCamera = new THREE.Matrix4();
const paintProjection = new THREE.Matrix4();
let paintPointer, paintHover, paintGuide, guideSource, guideVersion;

function clearPaintHover() {
  paintPixel.hidden = true;
  paintPointer = paintHover = null;
  paintGuide?.dispose();
  paintGuide = guideSource = null;
}
canvas.addEventListener("pointerleave", clearPaintHover);
window.addEventListener("blur", clearPaintHover);

function paintHoverMaterial() {
  if (!paintPointer || paintBar.hidden || spaceCameraMode) {
    paintPixel.hidden = true;
    return;
  }
  camera.updateMatrixWorld();
  const { x, y } = paintPointer;
  if (paintPointer.dirty || !paintCamera.equals(camera.matrixWorld) ||
      !paintProjection.equals(camera.projectionMatrix) || !paintHover?.mesh.parent ||
      paintHover.mesh.isSkinnedMesh || animationState.playing) {
    paintCamera.copy(camera.matrixWorld);
    paintProjection.copy(camera.projectionMatrix);
    paintPointer.dirty = false;
    const rect = canvas.getBoundingClientRect();
    paintHover = null;
    if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
      try { paintHover = modelPaintHit(x, y, rect, true); }
      catch { /* Missing UVs or inaccessible pixels are reported on click. */ }
    }
  }
  const hit = paintHover;
  if (hit?.u === undefined || !hit.mesh.material.map ||
      (modelStroke?.target && modelStroke.target.mesh !== hit.mesh)) {
    paintPixel.hidden = true;
    return;
  }
  const source = hit.mesh.material;
  const map = source.map;
  const { width, height } = map.image;
  const label = hit.u + ", " + hit.v;
  if (paintPixel.textContent !== label) paintPixel.textContent = label;
  paintPixel.style.setProperty("--pixel", hit.color);
  paintPixel.style.left = (x > innerWidth - 145 ? x - 138 : x + 17) + "px";
  paintPixel.style.top = (y > innerHeight - 48 ? y - 40 : y + 17) + "px";
  paintPixel.hidden = false;

  // Use the unwrapped tile under the cursor, so repeats elsewhere stay clear.
  const row = map.flipY ? height - 1 - hit.v : hit.v;
  paintCell.set(width, height, hit.u + .5 + width * hit.tileX, row + .5 + height * hit.tileY);
  if (source !== guideSource || source.version !== guideVersion || paintGuide.map !== map) {
    paintGuide?.dispose();
    guideSource = source;
    guideVersion = source.version;
    paintGuide = source.clone();
    paintGuide.customProgramCacheKey = () => source.customProgramCacheKey() + "-paint-pixel";
    paintGuide.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile(shader, renderer);
      shader.uniforms.paintCell = { value: paintCell };
      shader.fragmentShader = "uniform vec4 paintCell;\n" + shader.fragmentShader.replace(
        "#include <colorspace_fragment>", `#include <colorspace_fragment>
        #ifdef USE_MAP
          vec2 cell = vMapUv * paintCell.xy - paintCell.zw;
          vec2 edge = 0.5 - abs(cell);
          vec2 pixels = edge / max(fwidth(cell), vec2(0.000001));
          float d = min(pixels.x, pixels.y);
          if (d >= 0.0) {
            vec3 ink = d < 1.0 ? vec3(0.02) : vec3(0.4, 1.0, 0.9);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, ink, d < 2.5 ? 1.0 : 0.12);
          }
        #endif`);
    };
  }
  return hit.mesh;
}

function renderModelPaintView() {
  const mesh = paintHoverMaterial();
  if (!mesh) return renderer.render(scene, camera);
  const original = mesh.material;
  mesh.material = paintGuide;
  try { renderer.render(scene, camera); }
  finally { mesh.material = original; }
}
