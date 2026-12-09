# Stage specifications

Agents read their part through `python -I scripts/spec.py <stage> --for build|review|close|section` (each output stays
under ~4 KB; hooks replace bigger output). Paths are relative to the job dir `<project>/EnvJobs/<envName>/` unless they
start with `Assets/`. `H(action,{...})` means the MCP tool `env_harness` (unity-mcp) with `args` including `jobDir`.

Snapshots, rounds and handoff follow [contracts.md](contracts.md): the closer of each stage saves `ckpt-<stage>` (scene via
`H("snapshot")`, mod-folder assets via `scripts/snapshot.py`, content-addressed so unchanged files cost nothing), and
that checkpoint is the next stage's entry state. Each reviewed round saves `<stage>-rNN` the same way. `scripts/gate.py`
runs the capture precheck, writes the review request, applies verdicts to the ledger and records the checkpoint.
Carry-over: `gate.py status <job>` and `gate.py open-items <job> --owner <stage>`; never read state.json whole.

---

## 0. preflight  (single agent, no scene changes except init)
- Resume: `python -I scripts/gate.py status <jobDir>` -> completed stages and scores. State writes go through `scripts/state.py` / `gate.py close` (atomic, keep .bak); never hand-edit `state.json`.
- Unity reachable (`mcpforunity://editor/state`), `project/info`: `renderPipeline == "BuiltIn"`, `unityVersion 2021.3.45f2`,
  `app.warudo.modtool` and `com.coplaydev.unity-mcp` in `Packages/manifest.json`. The project is this repository; the
  user opens it in Unity and starts the MCP for Unity server (MCP for Unity window -> Start Server). If the bridge is
  unreachable, stop and ask the user to start it; never drive the GUI.
- Tooling ships in `Assets/EnvHarness`: wait for compile, confirm a clean console, `H("version")`. Local paths (Warudo,
  Blender, Unity) come from `scripts/harness_env.py --json`.
- `H("init_job",{envName, avatarSpot})` -> mod folder `Assets/<envName>` with `Environment.unity` (the only scene),
  job root `ENV_<envName>` with groups Blockout/Shell/Props/Foliage/Lighting/VFX/Probes. Refuses foreign folders.
- Tool discovery: list `mcpforunity://custom-tools`; activate needed groups once (`manage_tools activate`
  `scripting_ext` for execute_code, `vfx`, `probuilder` if listed). Blender headless path; Warudo MCP `warudo_status`.
- `state.py merge` {envName, profile, brief, project}. Save the entry checkpoint `ckpt-preflight` (`H("snapshot")` + `snapshot.py save`).

## 1. art_direction  (visual)
Claude sets the creative direction. Codex prepares the art files and reference board. Close this gate before production asset sourcing.
- Expand the brief into `art/art_bible.md`: mood, time of day, era/region, realism level (photoreal scan / stylized PBR
  / painterly), wear level, palette (5-7 hex with roles + value range), material vocabulary (e.g. oiled oak, lime
  plaster, linen, brass), lighting key (sun angle, colour temperature K, contrast ratio, practicals), density and
  storytelling, camera plan for Warudo (avatar standing at avatarSpot, framings: front 2.6 m, wide 5.5 m, +-35 deg),
  what must stay clear behind the avatar's head, forbidden looks. Views through windows are modelled exteriors (facades,
  trees, street, depth layers) with a procedural mod-local sky, not a photo HDRI, unless the brief asks otherwise.
- `art/style.json`: {palette[], realism, wear, texelDensityPxPerM, maxHeroTris, maxPropTris, textureRes,
  materialRules[], lighting{sunElevation, sunAzimuth, kelvin, ambient}, roomDims or siteDims (m)}.
- `art/asset_plan.json`: items [{key, category, description, qty, targetSize_m{h|longest}, priority hero|secondary|filler,
  placementHint, sourcePref polyhaven|sketchfab|procedural}], shell/terrain description, surfaces needing PBR sets, HDRI need.
- References: 6-10 images in `art/refs/` (Poly Haven HDRI/asset previews, Sketchfab thumbnails, web photos via
  WebSearch/exa image results; user refs first). Build `art/reference_board.png` with `H("board",{dir:"<job>/art/refs",
  out:"<job>/art/reference_board.png", cols:4})`. The board is what every later stage is compared to.
- Verification: reviewers judge board coherence vs brief + feasibility with CC0/CC-BY sources.

## 2. asset_research  (parallel, read-only - no Unity writes)
One Codex worker per category from asset_plan (pipeline). For each item: `python -I scripts/assets.py ph-search ...` and
`sf-search ... --max-faces <budget>`, 3-8 candidates, download thumbnails into `research/<category>/thumbs/`
(`assets.py thumbs`). Prefer: same Poly Haven author/series across items, CC0 > CC-BY > CC-BY-SA (no NC/ND for
distribution), tri count within budget, real-world scale info, PBR maps present. Write `research/<category>.json`.
Then **curation** (one Codex worker, guided by Claude's approved art direction): boards per category (`H("board")`), pick one per item for a cohesive set, reject
mismatches with a reason, mark items with no acceptable asset as `procedural` with a modeling spec. Output
`research/selection.json` + `research/selection_board.png`. **Style-consistency review** (independent reviewers) compares
selection_board vs reference_board; rejected items loop back within the profile's fix-round limit. Preserve the selection and board for each reviewed round.

## 3. normalization  (parallel downloads + headless Blender, then ONE Unity import agent)
- Per asset (parallel chunks of preflight.parallelBlender: 1 if free RAM < 4 GB, 2 if < 8 GB, else 3): `assets.py ph-get` / `sf-get` (or Blender MCP `import_asset` +
  export, serialized) into `staging/<id>/src`; `blender -b --factory-startup --python scripts/normalize_asset.py --
  --input <file> --out staging/<id>/out --id <id> --target-height <h> --max-tris <budget> --max-tex <res>`.
  Read `preview.png`; check `size_m` vs plan, tris, maps found.
- Procedural items: headless Blender bmesh script + normalize_asset.py (default). Optional `modeler:"sculta"`: write
  `staging/<id>/src/<id>.sculta` (front faces -Y, base on z=0, `mat()` + `smooth()` + `unwrap()` per part) and build it with
  `scripts/sculta_build.py build` (lint, strict eval, preview, Y-up OBJ + .mtl, same manifest, `provenance.json`); Blender
  stays the fallback for organic shapes, cloth and baked textures. Sculta colours are factors: texture sets go on in Unity.
- Unity (single agent): `H("import_model",{assetId, manifest, maxTextureSize})` for each (pivot bottom-centre, front
  +Z, Standard materials, packed MetallicSmoothness, lightmap UVs, static flags), then `H("lineup")` and
  `H("capture",{stage:"normalization", viewSet:"lineup", neutralLight:true, avatarProxy:false})`.
- Verification: lineup front/back next to each other: consistent scale (vs 1.6 m reference), facing, roughness/albedo
  ranges, no missing textures, no style outlier. Fix = re-normalize / swap asset / adjust material.
- On gate closure: `H("remove",{paths:["Lineup"]})`, then save and checkpoint the scene.

## 4. blockout  (visual)
- Shell/terrain from art bible dimensions with ProBuilder (`manage_probuilder`) or primitives under `Blockout`,
  real metres, colliders on (placement snaps by raycast). Grey proxies (cubes sized from asset_plan) under
  `Blockout/Proxies` for hero/secondary items. Openings (windows/doors) where the light story needs them.
- Write `views.json` (avatar framings + 2 establishing + top) once here; all later stages reuse it.
- Capture with `neutralLight:true`. Reviewers: composition for Warudo framings, scale vs avatar proxy, negative space
  behind the head, depth layers (fore/mid/back), readable silhouette, matches reference layout.

## 5. assembly  (visual)
- Replace proxies with prefabs via one `H("place",{items:[...]})` per group (snap, yaw, scale 1 unless justified),
  build final shell (ProBuilder or imported architecture), set dressing in narrative clusters (3-5 per cluster,
  rule of odds, contact with surfaces, no floating, no interpenetration), keep avatar zone clear.
- Remove the proxies (`H("remove")`). Capture neutral-lit. Reviewers: completeness vs asset_plan, density,
  storytelling, grounding, intersections, repetition, scale consistency.

## 6. materials  (visual)
- Shell surfaces from Poly Haven texture sets (`assets.py ph-get --type textures --res 2k` then `H("pbr_material",{name,
  dir, tiling})`), tiling from real size (texelDensity), assign with `manage_material assign_material_to_renderer`.
- Harmonize all materials to the art bible: albedo value range (no albedo < 0.03 or > 0.9 except emissive),
  smoothness ranges per material class, consistent normal strength, colour-grade outliers via `_Color` tint.
- Capture neutral-lit + gray sheet. Reviewers: palette match, believable PBR, tiling/stretching, texel density.

## 7. shaders  (visual + audit gate)
- Before writing or modifying any shader, load `shader-art-coding` and use its techniques and building blocks.
  Hand-port the GLSL to ShaderLab CG/HLSL for Unity 2021.3 Built-in RP.
- Keep all custom shaders and their shipped dependencies inside `Assets/<envName>`, typically under `Shaders/`.
  Existing `EnvHarness/FoliageTwoSided` and `EnvHarness/SkyDomeEquirect` variants must resolve to assets in the mod.
  Verify compilation via `read_console` and audit for unsupported shaders.
- Reviewers: specialty surfaces read correctly (glass, foliage, emissive), no pink/black, no sorting artefacts.

## 8. lighting  (visual)
- Sky: Poly Haven HDRI matched to time of day (`ph-get --type hdris --res 2k --fmt hdr`, put in `Assets/<env>/Textures`),
  `H("sky_dome",{texture, exposure, rotation})` (Warudo ignores the scene skybox; the dome is what it shows).
- Key: one Directional (sun) Mixed or Baked per art bible angle/Kelvin; interiors add baked area/point practicals.
  `H("ensure_lighting_settings",{lightmapper:"gpu", texelsPerUnit, maxSize})` (Directional mode, one asset in mod folder).
  Light probes (`manage_graphics bake_create_light_probe_group`) where props are not lightmapped, reflection probes
  (box projection indoors). Bake: `manage_graphics bake_start async` then poll `bake_status`. Before baking check free RAM
  and VRAM (an earlier job hit GPU and CPU out-of-memory with 2.4 GB headroom); close Blender/Warudo first if tight; if
  the GPU lightmapper still runs out of memory, switch the mod's LightingSettings to Progressive CPU. Defer the bake below
  4 GB free RAM; cap the atlas at 512-1024 on a 4 GB GPU; never retry with identical settings; confirm fresh lightmaps,
  probes and reflection probes after the bake.
- Capture final-lit (no neutralLight) + gray sheet. Reviewers: value structure (gray sheet), mood vs board, contrast,
  light leaks, lightmap seams/blotches, noise, overexposure (clippedFrac), avatar zone lit (face readable).

## 9. vfx  (visual)
- Subtle, mood-supporting: dust motes in light shafts, steam, falling leaves/snow, flicker on practicals
  (`manage_vfx` or `manage_components ParticleSystem`), PPv2 volume only if it survives Warudo (Warudo has its own PP;
  keep environment PP minimal). Budget: <= 3 systems, low max particles, no per-frame scripts.
- Reviewers: helps the mood, not distracting behind avatar, no sorting issues. Captures are stills: also check
  particle bounds and density in a 3-frame sequence if needed (capture after `manage_vfx` simulate).

## 10. optimization  (visual regression + budgets)
- `H("audit")` vs profile budget: tris, materials, texture MB, realtime lights. Actions: texture max size per role
  (hero 2048, props 1024, small 512), static batching flags, shared materials, merge tiny props, remove hidden faces,
  LODs only for big meshes seen far, lightmap texel scale for far objects, no realtime shadows from practicals.
- Capture again: reviewers compare against the lighting/vfx final captures - any visible regression fails.

## 11. export + warudo_validation
- `H("environment_settings")` (Warudo EnvironmentSettings + copy current), unpack prefabs with overrides if Warudo
  requires (only inside job root), `H("audit")` must have **zero errors**.
- Before building, use Code Mode to run recursive `AssetDatabase.GetDependencies` on the environment scene and
  every shipped asset root. Verify that every project asset dependency is inside `Assets/<envName>/`. Save external
  paths in the audit and clear them before building. Treat engine-provided virtual built-ins separately from file
  assets. Re-run the dependency check after fixes. Never ship required shaders from `Assets/EnvHarness`.
- `H("ensure_profile",{modName, author, version, description, exportPath:"<Warudo>/Warudo_Data/StreamingAssets/Environments"}`
  then `H("build_mod")`; poll `read_console` for `BUILD SUCCEEDED` / errors; confirm fresh `.warudo` size.
- Warudo: `warudo_status`; set the scene Environment asset source to the new environment (discover with
  `warudo_list_assets` / `warudo_inspect_entity` / `warudo_set_entity_port_value`; reload the Environment asset - Warudo
  does not hot-reload a loaded env), then `warudo_capture_viewport` from 2-3 fixed camera positions. Record the package identity and every runtime image in the request. Do NOT save the user's
  Warudo scene unless asked; restore their previous environment selection afterwards.
- Reviewers compare Warudo captures with Unity final captures: missing/pink materials, lightmap loss, sky, scale,
  exposure. Fix in Unity, rebuild, load and recapture within the profile limit. Obtain final holistic xhigh approval
  and ledger clearance before recording acceptance. Restore the export profile on closure.
- Write `REPORT.md`: stage scores, unresolved issues, budgets, asset ledger with licences/attribution, settings touched.
