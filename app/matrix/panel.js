export const panel = `
<div class="mx-bar">
  <strong class="mx-title"><svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true"><path d="M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" fill="none" stroke="currentColor" stroke-width="2"/></svg>Matrix</strong>
  <input data-mx="name" aria-label="Matrix project name" maxlength="64">
  <span data-mx="status" role="status"></span>
  <div class="mx-row">
    <button data-mx="undo" title="Undo Matrix edit (Ctrl+Z)">Undo</button>
    <button data-mx="redo" title="Redo Matrix edit (Ctrl+Shift+Z)">Redo</button>
  </div>
  <div class="mx-row">
    <button data-mx="new">New</button>
    <button data-mx="open">Open</button>
    <input data-mx="file" type="file" accept=".json" hidden>
    <button data-mx="save">Save Matrix</button>
    <button class="primary" data-mx="export">Export sprites</button>
  </div>
</div>
<aside class="mx-tools">
  <div>
    <h3>Tools</h3>
    <div class="mx-pairs">
      <button data-tool="paint">Paint</button><button data-tool="erase">Erase</button>
      <button data-tool="pick">Pick</button><button data-tool="line">Line</button>
    </div>
    <p data-mx="help"></p>
  </div>
  <div>
    <h3>Color</h3>
    <div class="mx-palette" data-mx="palette"></div>
    <label class="mx-row"><input data-mx="color" type="color" aria-label="Paint color"><output data-mx="hex"></output></label>
  </div>
  <div>
    <h3>Paint as</h3>
    <select data-mx="part" aria-label="Part to paint"><option value="body">Body</option><option value="bumper">Front bumper</option></select>
    <p>Front is right (+X). Bumper pixels can detach on impact.</p>
  </div>
  <div>
    <h3>Layer actions</h3>
    <label class="mx-row"><input type="checkbox" data-mx="ghost" checked>Show neighbors</label>
    <button data-mx="copy" title="Copy into the next layer without replacing painted pixels">Copy up</button>
    <button data-mx="clear">Clear layer</button>
  </div>
</aside>
<div class="mx-grid">
  <div class="mx-head">
    <h3>Layer editor</h3>
    <span data-mx="size"></span>
    <div class="mx-row">
      <button data-tool="pan">Pan</button>
      <button data-mx="out" aria-label="Zoom out">−</button>
      <button data-mx="fit" title="Reset zoom and center">Fit</button>
      <button data-mx="in" aria-label="Zoom in">+</button>
    </div>
  </div>
  <div class="mx-surface"><canvas data-mx="grid" aria-label="Top view. Drag to paint. Right drag to erase. Shift drag to pan."></canvas></div>
  <div class="mx-address"><output data-mx="address"></output><span data-mx="info"></span></div>
  <div class="mx-layer">
    <button data-mx="prev" aria-label="Layer below">−</button>
    <label>Layer <input data-mx="number" aria-label="Layer number" type="number" min="1"></label>
    <input data-mx="layer" aria-label="Active layer" type="range" min="1">
    <button data-mx="next" aria-label="Layer above">+</button>
  </div>
</div>
<div class="mx-preview">
  <div class="mx-head">
    <button data-mx="stack">Sprite stack</button>
    <button data-mx="test">Crash test</button>
  </div>
  <div class="mx-surface">
    <canvas data-mx="preview" aria-label="Sprite stack preview or top-down collision replay"></canvas>
    <output data-mx="caption"></output>
  </div>
  <div class="mx-params" data-mx="stackPanel">
    <label>Rotation <input data-mx="angle" type="range" min="-180" max="180"><output data-mx="angleText"></output></label>
    <label>Layer gap <input data-mx="gap" type="range" min="0" max="16"><output data-mx="gapText"></output></label>
  </div>
  <div class="mx-params" data-mx="testPanel" hidden>
    <label>Speed <input data-mx="speed" type="range" min="1" max="24"><output data-mx="speedText"></output></label>
    <label>Release at <input data-mx="threshold" type="range" min="1" max="24"><output data-mx="thresholdText"></output></label>
    <div class="mx-row"><output data-mx="stamp"></output><span data-mx="event"></span></div>
    <input data-mx="time" type="range" min="0" aria-label="Replay frame">
    <div class="mx-row">
      <button data-mx="play" class="primary">Play</button>
      <button data-mx="back" aria-label="Previous frame">−1</button>
      <button data-mx="step" aria-label="Next frame">+1</button>
      <button data-mx="hit">Impact</button>
      <select data-mx="rate" aria-label="Playback speed"><option value="1">1×</option><option value="0.5">½×</option><option value="0.25">¼×</option></select>
    </div>
  </div>
</div>
<dialog data-mx="dialog">
  <form method="dialog">
    <h2>New Matrix project</h2>
    <label>Grid width, depth and layers<select data-mx="resolution"></select></label>
    <p>Replaces the Matrix draft only. Undo restores it.</p>
    <div class="mx-row"><button value="cancel">Cancel</button><button value="demo">Rally example</button><button value="blank" class="primary">Create blank</button></div>
  </form>
</dialog>`;
