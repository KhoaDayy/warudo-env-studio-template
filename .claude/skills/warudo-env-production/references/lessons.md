# Lessons for production agents (append: **tool/area** - symptom -> fix; keep this file under 4.5 KB)

Harness and orchestration lessons: [lessons-harness.md](lessons-harness.md). Session operations: [ao-operations.md](ao-operations.md).

- **Builders' reports** - "done" with visual defects, once an overstated failed bake. -> Independent visual review only.
- **MCP only** - an agent opened a raw TCP socket to Blender's addon. -> No raw sockets; one Unity writer at a time.
- **Unity MCP** - drops when Unity is backgrounded; 4K imports time out calls. -> Refocus/restart; re-check state.
- **User edits the scene by hand** - the user moved a painting and curtains in the live scene and kept them. -> Layout
  that differs from the last snapshot may be the user's: ask before restoring; never restore over it silently.
- **Bakes on a small host (16 GB RAM, 4 GB VRAM)** - GPU and CPU OOM. -> Close Blender/Warudo and idle sessions first;
  if the GPU lightmapper still OOMs, switch the mod's LightingSettings to Progressive CPU.
- **Lightmap overlaps** - texel density, not missing UV2. -> Lower scaleInLightmap on small props, use probes.
- **Materials** - create importers/materials before InstantiatePrefab (SaveAndReimport invalidates instances).
- **Warudo** - ignores the scene skybox (sky dome needed); pink = URP/HDRP shader; env transform must be identity.
- **Head zone** - avatar head in front of busy detail looked bad in "done" scenes. The user's avatar is much shorter than
  the 1.6 m proxy (head zone about 1.07-1.37 m, halo included). -> Judge negative space against the real head/halo
  silhouette; no prop touches or crosses it in warudo_front.
- **Exteriors** - a photo HDRI behind window glass read as fake; the user wants real depth. -> Views through windows are
  modelled (facades, trees, street at 15-20 m, depth layers, aerial perspective); sky from a procedural mod-local shader.
  Decide this at art direction, not during lighting.
- **Blender FBX axes** - -Z forward / Y up / bake_space_transform -> assets face +Z in Unity.
- **AI meshes** - credits ran out and style drifted. -> Sourced or procedural only.
- **Output hooks** - a condensed Read of state.json looked corrupt. -> Edit JSON only via scripts; never write back
  text read through a hook.
- **Sketchfab without token** - selections depended on undownloadable models. -> Gate Sketchfab on `sketchfabDownload`.
- **Tool gotchas** - `execute_code` needs `UnityEngine.Object` spelled out; `env_harness place` with `snap:true` can snap
  to the ceiling indoors; `manage_camera screenshot` writes to `Assets/Screenshots` (use `env_harness capture`); audit
  budget keys are `maxTextureMB`/`maxTextureSize`; inside-out FBX shells render see-through; `sf-search --license` takes
  one licence; one .cs line-ending convention.
- **sculta (optional modeler)** - no sourced-model import, texture maps, bake, cloth or sculpt, so Blender stays default.
  Always `eval --scene`; chain `unwrap()`; model the front facing -Y; use `sculta_build.py` (GLB -> Y-up OBJ, sRGB).
- **Shader names** - foliage and sky shaders both declared `EnvHarness/FoliageTwoSided`, so a copied file still carried the
  dependency. -> Mod-local shader names (`<envName>/...`), bind materials by asset path, re-run the dependency audit
  over the whole mod folder right before the build.
- **Mod dependencies** - a shader under `Assets/EnvHarness` became an export blocker. -> Ship everything from
  `Assets/<envName>`; run recursive `AssetDatabase.GetDependencies` before export.
