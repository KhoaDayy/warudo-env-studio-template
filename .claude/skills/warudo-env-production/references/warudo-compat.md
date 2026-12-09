# Warudo environment-mod rules (Warudo SDK / Mod Tool 0.14.x)

- Unity **2021.3.45f2**, Built-in RP (URP only in Warudo Pro). Linear colour space.
- Mod folder = `Assets/<envName>`: every asset the scene uses (models, materials, shaders, textures, prefabs,
  lighting data) must live inside it. `env_harness audit` lists outside dependencies as errors.
- Exactly one scene in the mod folder, named `Environment`. Exactly one LightingSettings asset and one set of
  lightmaps. Lighting > Directional Mode = **Directional** (Warudo uses directional lightmaps).
- At most one Camera (prefer none). Prefer baked lights; few realtime lights.
- Warudo does **not** render the scene skybox -> sky dome mesh (`EnvHarness/SkyDomeEquirect`).
- Add `EnvironmentSettings` component and "Copy from current environment settings" (skybox/ambient/shadow colour).
- Shaders: any BiRP shader (Standard, custom CG, lilToon, Poiyomi). URP/HDRP/ShaderGraph-URP => pink in Warudo.
- Post Processing Stack v2 is supported; keep it subtle (Warudo has its own PP).
- Scripts: MonoBehaviours allowed but runtime-limited (no UnityEditor, System.IO, Reflection, InteropServices,
  Application.Quit/OpenURL). The harness avoids runtime scripts entirely.
- Unpack prefabs with unapplied overrides if the build complains (Prefab > Unpack Completely) - inside job root only.
- Build: Warudo > Mod Settings (profile), Warudo > Build Mod -> console `BUILD SUCCEEDED!` ->
  `<Warudo>/Warudo_Data/StreamingAssets/Environments/<modName>.warudo`
  (`scripts/harness_env.py` finds it in the Steam libraries; override with `warudoDir` in `harness.local.json`).
- Warudo does not hot-reload a loaded environment: reselect/reload the Environment asset. Environment transform in
  Warudo must stay position/rotation 0, scale 1. Warudo scene changes made over MCP are not saved unless the user saves.
- Export crash seen once: the SDK build died in `PrefabLinkProcessor` with a modal dialog. Back up the scene and LightingData
  first; the retry that worked excluded `.prefab` entries from the build list (ask the user before changing the build list).
  The SDK build also leaves linked lighting data behind: restore the verified LightingData after the build.
- Package size: an earlier job shipped 341 MB, mostly textures. Check the .warudo size in the report; lower texture max
  sizes in optimization when it is far above what the scene needs.
- Warudo MCP bridge: use `ws://localhost:5678` (it listens on IPv6 `::1`; `127.0.0.1` is refused). With
  `launchWarudo`, start it via Steam (`steam://rungameid/2079120`) and poll `warudo_status`; never save the user's scene.
- Baked point lights do not change when groups are toggled at runtime (time-of-day toggles need separate lightmaps).
