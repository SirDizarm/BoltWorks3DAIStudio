# BoltWorks 3D AI Studio: AI Tool Reference

Status: source-aligned reference for BWS v50.0.50-era tool surfaces. The app is a preview and tools may change. Read `bws_get_capabilities` at the start of every connected session; it is the live contract, while this file explains how to use it well.

## What this document covers

This guide documents callable AI operations, not every button in the human UI. The UI also has camera, animation, rigging, texture painting, topology editing, exports, and other controls; an AI can call them only if its active connector exposes corresponding operations. Do not infer an API call from a UI button name.

There are two BWS AI connection surfaces:

- **Online BWS + BoltWorksConnect:** paired access to the current workspace tab. Core scene operations and `bws_sculpt_*` operations are routed into that tab. The AI can edit the live model; it does not need to check workspace part boxes before Triangle Sculpt preparation.
- **Local MCP server:** a separate MCP stdio server for the locally hosted editor. It exposes core scene tools, reference-image mesh generation, shell combine, work-session tools, and handbook/schema resources. It is not the same connection as the online site.

The online site is [BoltWorks 3D AI Studio](https://3d.boltworksstudio.com/). Source code and local setup documentation are maintained in the BWS project. The connection is scoped to the paired tab/workspace; do not treat it as unrestricted access to the user's computer.

## How an AI should work

1. Read capabilities and inspect the scene before changing it.
2. Use stable object IDs for edits. Names are descriptive labels, not safe identifiers.
3. Use the latest scene `revision` as `expectedRevision` on writes when supported. If a revision conflict occurs, read the scene again and re-plan instead of retrying stale edits.
4. Build and refine with small, inspectable operations. After each meaningful change, inspect scene/selection/state and check the visual result when image or viewport capture is available.
5. For sculpting, enumerate parts, prepare only the intended parts, inspect the cursor/selection state, select a local region, then deform it in small increments. Never assume a requested selection succeeded: inspect the returned selected counts and bounds first.
6. Preserve the source scene where possible. `bws_combine_objects_into_shell` replaces its input objects and is destructive; reserve it for when one fused shell is explicitly wanted.
7. Use `bws_undo` immediately when the latest edit is wrong and the revision still matches.
8. Do not claim a visual inspection or successful edit unless the tool result or an actual view supports it.

## Online BoltWorksConnect operation catalog

The online BWC adapter routes these operation names to the paired BWS tab. Calls use the connector's operation/arguments format; sculpt parameters are in the operation's `params` object. Connector UI/tool schemas may display a wrapper around these names.

### Core scene operations

| Operation | Purpose | Parameters |
|---|---|---|
| `bws_get_connection` | Confirm the connected adapter/workspace identity. | None. |
| `bws_get_capabilities` | Read supported scene methods, limits, shape types, studio capabilities, and current revision. | None. Call first. |
| `bws_get_scene` | Inspect the live scene. | `params.detail`: `summary` (default), `objects`, or `project`. Prefer `summary`, then `objects`; request the full `project` only if needed. |
| `bws_get_selection` | Read selected object IDs and their serialized data. | None. |
| `bws_get_audit` | Read recent recorded actions and results. | Consult the connector's live schema for paging/filters. |
| `bws_create_objects` | Add editable primitive/custom-geometry objects. | `params.objects`: array of object specs; optional `expectedRevision`. See object fields below. |
| `bws_update_objects` | Patch existing objects by exact ID. | `params.objects`: array of `{id, patch}`; optional `expectedRevision`. Use only fields accepted by live capabilities. |
| `bws_delete_objects` | Delete objects by ID. | `params.ids`; optional `expectedRevision`. Destructive; inspect IDs first. |
| `bws_set_selection` | Replace object selection. | `params.ids` (empty array clears); optional `expectedRevision`. |
| `bws_undo` | Undo the latest editor history entry. | Optional `expectedRevision`. |

Object specs use `shape`, `name`, `position`, `rotation`, `scale`, `color`, and optional material/group/link/pivot fields. Coordinates are XYZ; position is world-space; rotation is Euler degrees; scale components cannot be zero. Colors use `#RRGGBB`. Primitive size is controlled by `scale`, not `height`, `radius`, or `baseColor` fields. Supported source shapes include box, sphere, cylinder, cone, torus, panel, wedge, hollow box, tube, curved panel, ring, arch, hemisphere, dome, capsule, pyramid, prism, tetrahedron, pyramid frustum, faceted balls, heart, and stair. Confirm exact live shapes using capabilities.

### Triangle Sculpt operations

Triangle Sculpt is the AI's dedicated cursor-and-selection editor for local mesh changes. It has a visible preview of the virtual tool and selected region in the BWS panel. The cursor is positioned in **world-space XYZ**. Grid/brush positions are normalized in the chosen projected view.

| Operation | Parameters and behavior |
|---|---|
| `bws_sculpt_parts` | No parameters. Returns scene mesh parts with `id`, `name`, whether each is currently checked, and `triangleCount`. Use this to discover selectable part IDs/names. |
| `bws_sculpt_prepare` | `targetIds` or `targetNames` to choose parts directly; `subdivisionLevels` is 1 or 2. Multiple targets are merged for sculpting. The result is subdivided into an editable triangle surface. The safety ceiling is 100,000 triangles. If no targets are supplied, checked UI parts are used as a backward-compatible fallback. Prefer explicit IDs/names for AI calls. |
| `bws_sculpt_state` | No parameters. Returns readiness, target ID/name, triangle count, selected triangle/edge/vertex counts, selection center/bounds, cursor position/radius/mode, and front/side/top projection bounds. Use after each selection/deformation. |
| `bws_sculpt_look_at_selected` | Optional `targetId`, `radius`, `mode`. Focuses the sculpt preview/cursor around the selected or named target part. |
| `bws_sculpt_set_tool` | Provide `center: [x,y,z]` (world-space), or `x`, `y`, `z`; optional `radius` and `mode` (`triangle`, `vertex`, `edge`, `face`). Sets the visible virtual cursor. |
| `bws_sculpt_select_local` | Optional `targetId`; `center: [x,y,z]` or `x/y/z`; `radius`; `mode` (`triangle`, `vertex`, `edge`, `face`). Selects components around the world-space cursor. In edge mode, selection is limited to actual edge segments within the radius, not every side of a triangle touched by the cursor. |
| `bws_sculpt_subdivide_local` | Optional `targetId`, `levels` (1 or 2). Subdivides the currently selected local triangle patch. Refuses a result over 100,000 triangles. |
| `bws_sculpt_select_grid` | Optional `targetId`; `view` (`front`, `side`, `top`); `columns`, `rows` (1–100); integer half-open cell bounds `x0`, `x1`, `y0`, `y1`, with `0 <= x0 < x1 <= columns` and the same for Y. Selects triangle centroids projected into that grid region. |
| `bws_sculpt_select_brush` | Optional `targetId`; `view`; normalized center `x`, `y` (0–1); normalized `radius` (>0–1); maximum triangle `count` (1–10,000). Chooses nearest projected triangle centroids inside the brush, capped at count. |
| `bws_sculpt_push_pull` | Optional `targetId`; `distance` (signed, within ±5 model units); `direction` (`normal`, `x`, `y`, `z`); optional `falloffRings` (0–12) for face/triangle selections. Edges/vertices move as selected components; triangles/faces use connected-ring falloff. |
| `bws_sculpt_symmetrize_patch` | Optional `targetId`; `strategy`: `uniform`/`even` subdivides selected patch conformingly, `centerline`/`mirror` mirrors the selected patch; for mirror, `axis` is `x`, `y`, or `z`, and `plane` is the world-space coordinate. Optional `levels` for uniform subdivision. This makes a mirrored copy; it is not a guarantee of welded centerline topology. |
| `bws_sculpt_clear_selection` | No parameters. Clears the current sculpt/surface component selection. |

Recommended sculpt sequence:

```text
bws_sculpt_parts()
bws_sculpt_prepare({targetNames: ["Torso"], subdivisionLevels: 1})
bws_sculpt_state()
bws_sculpt_set_tool({center: [x, y, z], radius: 0.25, mode: "triangle"})
bws_sculpt_select_local({center: [x, y, z], radius: 0.25, mode: "triangle"})
bws_sculpt_state()  // inspect count, center, and bounds before editing
bws_sculpt_push_pull({distance: 0.05, direction: "normal", falloffRings: 2})
bws_sculpt_state()
```

For a view-based AI selection, call `bws_sculpt_select_grid` or `bws_sculpt_select_brush` after preparation. Use `bws_sculpt_state` to read projection bounds before choosing grid coordinates. A grid region selects triangles by projected centroid; it is not a ray-pick and does not encode depth/occlusion. For precise local depth placement, use world-space `select_local` and inspect its result.

## Local MCP tools

The local stdio MCP server has a stricter, typed tool list. Core tools:

| Tool | Purpose / arguments |
|---|---|
| `bws_get_capabilities` | No args. Supported commands, limits, shapes, revision. |
| `bws_get_scene` | `detail`: `summary`, `objects`, or `project`. |
| `bws_get_selection` | No args. Current exact object/surface selection. |
| `bws_create_objects` | `objects` array (1–256) plus optional `expectedRevision`. Each spec may include `id`, `shape`, `name`, `position`, `rotation`, `scale`, `color`, `roughness`, `opacity`, `materialRule`, `hidden`, grouping/link fields, `bevel`, `depth`, `direction`, `pivot`, player-avatar fields, and custom `geometry`. The server validates fields and limits. |
| `bws_create_mesh_from_reference_image` | `imagePath` (preferred local absolute path) or `imageBase64`; optional `params` and `expectedRevision`. `params` supports `sourceMode` (`single` or `sheet`), `buildMode`, silhouette `cols`/`rows`, `heightScale`, `depth`, `back`, threshold/foreground settings, and normal object placement/material fields. A sheet is laid out left-to-right; four-view sheets can preserve separate left/right profiles. |
| `bws_combine_objects_into_shell` | `ids` (1–256), optional `name`, optional voxel `resolution` (18–64), optional `expectedRevision`. Fuses touching/overlapping inputs into one watertight outer shell and replaces source objects. Destructive. |
| `bws_update_objects` | `updates`: `{id, changes}` entries (1–256), optional `expectedRevision`. Exact IDs required. |
| `bws_delete_objects` | `ids` (1–256), optional `expectedRevision`. Destructive. |
| `bws_select_objects` | `ids` (0–256; empty clears selection), optional `expectedRevision`. |
| `bws_undo` | Optional `expectedRevision`; undoes the latest editor history item. |
| `bws_get_audit_log` | Optional `limit` (1–200, default 100), `sinceSequence`. Recent verified MCP operation trace. |
| `bws_start_work_session` | `goal`, `durationSeconds` (1–86400, default 900), or `unlimited: true`. Mutations require the active session. |
| `bws_get_work_session` | Optional `sinceSequence`, `includeReport`. Read timer, events, attention signal, and optionally report. |
| `bws_add_session_note` | `text` (1–4000 chars), optional `category`. Factual user-visible notes only; never hidden reasoning. |
| `bws_stop_work_session` | Optional `reason`. Stops/cancels pending mutations and requests human attention. |

All local writes support optimistic concurrency through optional `expectedRevision`. Batches are limited to 256 objects. Custom geometry supports positions plus optional normals, colors, UVs, and indices; consult the live capability payload and project schema for exact validation.

### Local MCP knowledge resources

The local server publishes a machine-readable handbook manifest and the linked handbook documents as resources, plus the canonical `.modelerproj` schema, work-session guide/schema, minimal project, medieval-house library, and mesh QA codes. Read the manifest/handbook before authoring a structured project. `MCP_SETUP.md` documents local connection setup; `AI_AUTHORING_PROTOCOL.md` is the normative modeling workflow; `STUDIO_FEATURES.md` and `SHAPE_CATALOG.md` explain editor behavior and primitive geometry.

## Important differences and limitations

- **The local typed MCP server and online BWC adapter do not currently expose identical tool lists.** Online BWC's routed generic `bws_sculpt_*` operations are available only when Triangle Sculpt has loaded in the paired tab. Ask the connector for its current tools/capabilities; a source-level operation is not proof a deployed site has updated.
- Local MCP supports a reference-image mesh generator and shell combine. Do not assume these operations exist in online BWC unless its live tool list confirms them.
- A mesh-editing UI button does not automatically imply an AI API. Surface modeling, arbitrary camera control, rig/animation authoring, texture painting, and export operations are outside the core online BWC operation allow-list described above unless separately added to the connector.
- A successful operation response proves the app accepted that command, not that the shape matches a reference. Inspect the resulting scene and image/view.
- Multiple-part Triangle Sculpt preparation combines the specified parts into a sculpt mesh. Keep the part list and returned target ID so later calls address the merged sculpt target, not an original part ID.
- Triangle Sculpt preparation accepts at most two subdivision levels and enforces 100,000 triangles. If it refuses, choose fewer/smaller parts or one level; do not try to bypass the limit.

## Modeling quality guidance for the AI

- First produce a component plan and a stable front direction. Use descriptive names and exact IDs.
- Favor primitives for blockout, reference-image mesh generation for image-derived silhouettes where available, and Triangle Sculpt for local surface refinement.
- Match silhouette and proportion before adding small details. Use symmetry/mirroring when appropriate, but verify the mirrored side and centerline visually.
- Use conservative deformation distances and check state after every local selection. If the selected count/bounds do not match the intended region, move or resize the cursor and reselect rather than pushing blindly.
- Make one material/color decision per functional part, then inspect front, side, top, and angled views.
- Preserve an editable multi-part scene until fusion is specifically needed. Save/export through the editor's available UI or connector tools; do not claim a file was saved unless a callable save/export tool confirms it.

## Source of truth

The tool implementations and current parameter validation live in `tools/mcp/server.mjs`, `app/modules/mcp-bridge.js`, and `app/modules/panels.js`. The local authoring guide is `BoltWorksStudioAi/AI_AUTHORING_PROTOCOL.md`; connection setup is `BoltWorksStudioAi/MCP_SETUP.md`. This reference should be updated when those contracts change.

## Measured cross-section meshes (50.0.80)

Use `bws_create_objects` with `sectionMesh` to model a part from measured profiles. Each ring has a local height, full width and full depth. Supply rings from bottom to top. Optional X and Z offsets bend the centerline. Rotate the whole object for horizontal parts. The editor builds indexed triangles with wraparound UVs, smooth side normals and optional flat ends. Group related objects when building a multipart model. The resulting project stores ordinary editable mesh geometry.

Example tool arguments for a tapered sleeve with two open ends:

```json
{"objects":[{"name":"Sleeve","sectionMesh":{"capped":false,"sections":[{"y":0,"width":0.10,"depth":0.09},{"y":0.15,"x":0.02,"width":0.13,"depth":0.11},{"y":0.30,"width":0.16,"depth":0.14}]}}]}
```
## Build textured reference parts in BWS (50.0.81)

Use `bws_build_reference_parts` to build several editable pieces from one reference. The connected local editor traces or fits the sections, generates the geometry, bakes a UV atlas per piece and positions the pieces in a common coordinate system. The same command is available under **Reference Parts** in the shape-builder toolbar. Choose the image and a recipe JSON file there. Save the scene as a BWS project for editing or export a textured GLB.

For an isolated boot, vase or similar upright silhouette, use this recipe with an image at least 180 by 230 pixels. Adjust the numbers to your picture. The example samples a white background and reads the unseen leather from a small interior swatch.

```json
{
  "origin": [100, 220],
  "pixelsPerUnit": 400,
  "textureSize": 512,
  "parts": [{
    "name": "Boot",
    "trace": {"box": [20, 10, 150, 210], "background": [255, 255, 255], "tolerance": 35, "rows": 40, "depthRatio": 0.65},
    "swatch": [85, 50, 12, 12]
  }]
}
```

For transparent images omit `background`. For overlapping parts, replace `trace` with a `sections` array and mark the visible outline yourself. Each section has a center `x,y`, full `width,depth` and optional forward offset `z`, all in original-image pixels. Use bottom-to-top order for `axis:"y"`, or left-to-right for `axis:"x"`. Keep the origin and pixel scale common to all parts and batches. Optional `back:[x,y,width]` landmarks at every section map a rear view from the same sheet onto the back. The ends use the material swatch. Optional `details:[[x,y,radiusX,radiusY,depthOffset]]` add local relief on the front, with negative depth for a recess. Place sections through the detail and increase the segment count when a feature needs more vertices.

The MCP arguments are `imagePath` (or `imageBase64`), `recipe`, and optional `expectedRevision`. Inspect the scene and capabilities first. After the build, use the returned object IDs and capture the QA sheet. One Undo removes the created batch. Use ordinary editor mesh edits or undo and submit revised measurements to refine the result. Rigging remains a separate step.

## Hard-surface reference parts and separate markings

In 50.0.82, `profile:"armor"` adds a chamfered rectangular cross section with flat face normals. Vertical sections may include a `side:[x,y,width]` landmark from a left-facing profile at each height, alongside rear-view landmarks. The editor bakes the corresponding face, back, and side views into the part atlas.

In 50.0.83 a marking part uses a color crop from the original sheet. For example, `{"name":"Chest bolt","marking":{"box":[283,248,38,72],"rgb":[240,44,52],"tolerance":115,"anchor":[302,284],"z":91.5,"depth":1.2}}` builds the traced stroke as an independently selectable raised mesh, including enclosed holes. Box is [left,top,width,height], anchor is in front-view pixels and z/depth use the same pixel scale. Set back to true for a rear-facing emblem. Set largestIsland to true to exclude fragments of adjacent artwork in the crop. Use recipe.cleanMasks on shell batches to remove matching colors from the base textures, e.g. `[{"box":[283,248,38,72],"rgb":[240,44,52],"tolerance":150,"fill":[34,34,35]}]`. Marking extraction always samples the original image.
## Connected mechanical modeling in 50.0.84

An image workflow starts with measurements from the supplied views. Send those measurements as tool arguments. BWS builds the geometry, generates the UVs, and creates the animation keys in the open editor. The local MCP tool accepts a local image path. BoltWorksConnect uses the image data URL in the connected editor.

1. Call **bws_build_reference_parts** with the common origin, scale, landmarks, swatches and markings described above. Set `textureMode` to `source` for hard surfaces. Each face uses one view and retains the source pixels. Unseen surfaces use the selected swatch. To revise these shells in place, supply their exact IDs and `refresh: true`.
2. Use **bws_author_model** with an operation and recipe. All positions and lengths below use BWS world units. Create standard editable cylinders with **bws_create_objects**. Use **openRings** with `{"ids":["joint-trim"],"innerRatio":0.82}` to open their centers. Existing transforms and bone assignments carry over.
3. Use **components** with `{"parts":[{"kind":"plate","id":"badge","outline":[[-0.1,0],[0.1,0],[0,0.15]],"depth":0.005},{"kind":"link","id":"forearm","start":[0,1,0],"end":[0.2,1.2,0],"width":0.04}]}`.
4. Use **fitSurface** with `{"id":"badge","supportId":"chest","direction":[0,0,1],"thickness":0.002}`. Direction points out of the support. For a rear-facing plate it can be [0,0,-1]. Fit backing plates before fitting the lettering to them. The host must cover the full projected outline. Optional `spacing` controls how closely the geometry follows changes in slope. Bind both parts to the same bone so they move together.
5. Use **rig** to bind an unrigged model with parent-first `bones`. Each entry takes a unique `id`, optional `parentId`, world-space `position` and `tail`, and exact object IDs in `parts`. Use **clip** to add a new clip with `id`, `name`, `end`, `fps` and ordered `poses`. Each pose accepts a frame and any combination of bone channels, reaches and curls. A bone channel supplies XYZ rotation in degrees and an optional offset from its bind position. A reach supplies adjacent upper/lower bone IDs, a target point and bend pole in the upper parent's rest frame. A curl supplies an ordered finger chain, a local bend axis and an angle per joint.
6. Check the views with **bws_capture_qa_sheet** on MCP. **bws_download_model** takes `format` of `project`, `model`, `current` or `all`. The browser downloads the editable project or a textured GLB. Use the editor timeline to select a clip for a current-clip export.

BoltWorksConnect exposes the authoring commands through an enabled AI plugin with object creation access. Wrap the editor method parameters in `params`.
In 50.0.85, `bws_author_model` accepts `solidMaterial` with `ids`, a hex `color`, optional `roughness` and `materialRule`. It clears the selected parts' texture maps. Use `offsetChains` with `moves:[{bone,offset:[x,y,z]}]` to translate independent rigid bone chains in the rest pose, including bound pieces and animation key positions.

## Visual verification in 50.0.86

Both local MCP and the enabled BWC AI Modeling plugin expose the editor tool catalog, including Triangle Sculpt and full-model QA. Call `bws_capture_qa_sheet` with empty arguments for an inline PNG of the actual six editor views. A loaded reference appears alongside the model. The existing `bws_model_qa_sheet` name also works. Use `bws_sculpt_qa_sheet` for the dedicated sculpt preview. Restart the local MCP process or reconnect the BWC tab after upgrading so the client discovers the new catalog. The four timed work-session tools belong to the local relay.
