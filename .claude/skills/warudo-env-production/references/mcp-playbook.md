# Unity MCP playbook (MCP for Unity 10.x)

Progressive discovery: read `mcpforunity://editor/state` (`data.advice.ready_for_tools`, `compilation.is_compiling`),
`mcpforunity://project/info` (renderPipeline, unityVersion), `mcpforunity://custom-tools` (env_harness is listed).
Load optional groups only when a stage needs them: `manage_tools(action="activate", group="scripting_ext")` for
`execute_code`, `vfx`, `probuilder`, `profiling`, `docs` (`unity_reflect` before writing unfamiliar C#).

Round-trip minimisation
- `env_harness` actions do whole jobs in one call: `place` (a full layout), `import_model`, `pbr_material`,
  `capture` (all views + sheets + stats), `audit`, `snapshot`/`restore` (scene only; assets via `scripts/snapshot.py`).
- `batch_execute(commands=[{tool, params}...], fail_fast=true)` for <= 25 heterogeneous calls (not transactional).
- **Code Mode**: `execute_code(action="execute", code="...C# method body returning object...")` for one-off editor
  logic (e.g. set 40 renderers' lightmap scale, query bounds). Usings: System, Linq, UnityEngine, UnityEditor.
  Blocked: AssetDatabase.DeleteAsset/File.Delete/Process.Start/infinite loops - by design (preservation).
  Harness from Code Mode: `return EnvHarness.Api.Run("audit", "{\"jobDir\":\"...\"}");`
- Request only the fields the decision needs. Filter or paginate hierarchy, logs and audit output. Save large JSON,
  logs and captures to disk and report concise errors, counts or artifact paths. Use `env_harness capture` for fixed-rig evidence.
- Reviewers open stored evidence without calling MCP. The designated production writer runs Unity captures and audits.

Key tools
- Scene: `manage_scene` (load/save/get_hierarchy paged), `find_gameobjects`, `manage_gameobject` (create/modify/
  delete/duplicate/look_at), `manage_components` (add/remove/set_property), `manage_prefabs`.
- Blockout: `manage_probuilder` (create_shape Cube/Plane/Stair/Arch/Door..., extrude_faces, set_face_material).
- Materials: `manage_material` (create shader "Standard", set_material_shader_property, assign_material_to_renderer),
  `manage_texture`, `manage_shader` (create/read/update .shader).
- Lighting: `manage_graphics` bake_set_settings / bake_start(async) / bake_status / bake_create_light_probe_group /
  bake_create_reflection_probe / bake_reflection_probe; `stats_get` for draw calls/tris. volume_* is URP-only.
- VFX: `manage_vfx` / ParticleSystem via `manage_components`.
- Verification: `env_harness capture`, `read_console(types=["error","warning"])`, `manage_camera screenshot` only for
  ad-hoc views (include_image false -> file path).
- Domain reloads drop the connection for a few seconds: wait, re-read editor/state, retry. Slow 4K imports can time
  out the call while Unity keeps working: re-check state instead of re-running.

Gotchas
- Unity MCP drops when Unity is backgrounded for long; ask the user to re-focus the Unity window or restart the
  server from the MCP for Unity window.
- Create textures/materials before instantiating prefabs (SaveAndReimport invalidates instances).
- Don't `refresh_unity` right after `create_script` (it compiles already). Keep .cs/.shader line endings consistent.
