# Lessons (append new ones: **tool/area** - symptom -> fix)

- **Codex/worker agents** - reported "done" with visual defects and once overstated a failed bake. -> Independent
  visual review is mandatory; never trust a builder's report.
- **Agents & MCP** - an agent opened a raw TCP socket to Blender's addon. -> MCP only; no raw sockets.
- **Two agents on Unity** - conflicting edits. -> Single writer; parallelize only read-only/off-Unity work.
- **Unity MCP** - drops when Unity is backgrounded; 4K imports time out calls. -> Refocus/restart; re-check state.
- **Bake OOM (16 GB)** - Unity bake + Warudo + Blender open. -> Close Blender (and Warudo) before baking.
- **Lightmap overlaps** - caused by texel density, not missing UV2. -> Lower scaleInLightmap on small props, use probes.
- **Materials** - create importers/materials before InstantiatePrefab (SaveAndReimport invalidates instances).
- **Warudo** - ignores scene skybox (sky dome needed); pink = URP/HDRP shader; env transform must be identity.
- **Warudo** - avatar head in front of busy detail (gazebo dome, tree trunk) looked bad in "done" scenes. -> framing
  reviewer checks the space behind the head in every warudo_* view.
- **Blender FBX axes** - -Z forward / Y up / bake_space_transform -> assets face +Z in Unity (verified in lineup).
- **Tripo/AI meshes** - credits ran out and style drifted. -> Not used; sourced or procedural only.
- **Output hooks (RTK / context-mode)** - an agent's Read/cat of a JSON file returned a condensed summary; it then
  believed state.json was corrupt (and could have written the summary back). -> Edit JSON only via scripts
  (`state.py`, jq, python -I); never write back text read through a shell/Read that may be condensed.
- **Sketchfab without token** - selections depended on undownloadable models. -> Gate Sketchfab on `sketchfabDownload`.
- **Mixed line endings in .cs** - warning on every compile. -> Keep one convention.
- **Shared harness shader in the mod** - a shader under `Assets/EnvHarness` became an export blocker. Move the shader
  and its required assets into `Assets/<envName>`. Before export, run recursive `AssetDatabase.GetDependencies` on the
  scene and shipped roots and clear every dependency on project assets outside the mod folder.
