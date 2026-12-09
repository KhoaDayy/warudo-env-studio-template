# Warudo Env Studio (template)

Unity 2021.3.45f2 Built-in RP project that produces Warudo environment mods with the bundled
`warudo-env-production` skill and workflow. Everything the harness needs is inside this repository.

## Where things are
| Part | Path |
|---|---|
| Skill (operating manual) | `.claude/skills/warudo-env-production/SKILL.md` |
| Stage specs and gates | `.claude/skills/warudo-env-production/references/stages.md` |
| Review rubric / protocol | `.claude/skills/warudo-env-production/references/review-*.md` |
| Warudo mod rules | `.claude/skills/warudo-env-production/references/warudo-compat.md` |
| Workflow (`/warudo-env-production`) | `.claude/workflows/warudo-env-production.js` |
| Unity editor tool (`env_harness`) | `Assets/EnvHarness` |
| Scripts (run with `python -I`) | `.claude/skills/warudo-env-production/scripts/` |
| Jobs | `EnvJobs/<envName>/` (`state.json`, `art/`, captures, snapshots) |
| Local paths (git-ignored) | `harness.local.json` (see `harness.local.example.json`) |

Read `SKILL.md` before any stage. Without the workflow runtime, run the stages in the order of `references/stages.md`.

## Stage order
preflight -> art_direction -> asset_research -> normalization -> blockout -> assembly -> materials -> shaders ->
lighting -> vfx -> optimization -> export (+ Warudo validation) -> report

- Environment check: `uv run --no-project python -I .claude/skills/warudo-env-production/scripts/harness_env.py`
- Job progress: `uv run --no-project python -I .claude/skills/warudo-env-production/scripts/gate.py status EnvJobs/<envName>`
- Specs for one stage: `uv run --no-project python -I .claude/skills/warudo-env-production/scripts/spec.py <stage> --for build|review|close|section`
  (reference files over ~5 KB are cut by the context-mode hook; read specs this way)
- Resume: run the workflow again with the same `envName`; use `only` to redo a stage.
- Tests: `uv run python -I tests/test_harness.py`

## Hard rules (full list in SKILL.md)
- MCP first: Unity through `unity-mcp` (`env_harness`, `batch_execute`, `manage_*`), Warudo through `warudo` MCP,
  Blender only headless or through a `blender` MCP; sculta (`scripts/sculta_build.py`) is an optional modeler
  (`modeler:"sculta"`).
- Exactly one agent edits the Unity scene at a time.
- Write only to `Assets/<envName>`, `Assets/EnvHarness` and `EnvJobs/<envName>`. Do not change project, quality or
  player settings without asking. Take an `env_harness snapshot` and back up affected assets before every stage.
- A stage passes only with captures from the fixed view rig scored by an independent reviewer session. "success"
  from a tool is not evidence.
- No AI-generated meshes (Tripo, Meshy, `generate_3d`).
- A job is done only when the `.warudo` loads in Warudo and is captured with `warudo_capture_viewport`.

## Before a run
- Unity must have this project open with MCP for Unity's server started. If `unity-mcp` reports ECONNREFUSED,
  ask the user to start it; never work around it with GUI automation.
- The export stage needs Warudo running with the MCP Bridge Workshop plugin (WebSocket, port 5678).
- Sketchfab downloads need `SKETCHFAB_API_TOKEN`; without it only Poly Haven, project assets and procedural work are used.
