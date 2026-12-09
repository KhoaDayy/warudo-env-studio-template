<div align="center">

# Warudo Env Studio: Template

**Clone, open, describe a scene and get a verified Warudo environment mod (`.warudo`) back.**

![Unity](https://img.shields.io/badge/Unity-2021.3.45f2-000000?logo=unity)
![Render pipeline](https://img.shields.io/badge/Render%20Pipeline-Built--in-555555)
![Claude Code](https://img.shields.io/badge/Claude%20Code-workflow-d97757)
![Target](https://img.shields.io/badge/Target-Warudo%20.warudo-7b5cff)

</div>

---

This repository is an empty, ready-to-use Unity project with a complete production harness built in. A single command
runs one environment through every stage, from a written brief to a `.warudo` that has been loaded and captured
inside Warudo:

```text
brief -> art direction -> asset research -> normalization -> blockout -> assembly -> materials -> shaders
      -> lighting -> VFX -> optimization -> export + Warudo validation -> report
```

Every stage is captured from a fixed camera rig, audited and scored by an **independent reviewer session** before the
next stage starts. Failed gates get targeted fix rounds; passed gates advance automatically. The run stops only for
real blockers (Unity or Warudo not reachable, a gate that cannot pass, a decision that needs you).

### The workflow on a real job

![The workflow stage by stage on the MoonlitReadingNook job](docs/media/workflow.gif)

Each step shows what the stage did, the reviewer score of its first and its passing round (failed rounds went back
for a fix) and the fixed-camera capture. The frames are the real captures and verdicts of the MoonlitReadingNook job (an
earlier harness version, profile `standard`, art + tech reviewers); the grey capsule is the editor-only avatar
stand-in. Full quality: [docs/media/workflow.mp4](docs/media/workflow.mp4) (20 s, 1280x720, edited with Remotion).

## Contents

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Setup (once per machine)](#setup-once-per-machine)
- [Create an environment](#create-an-environment)
- [Options](#options)
- [Resuming, redoing and stopping](#resuming-redoing-and-stopping)
- [Worker backends](#worker-backends)
- [Repository layout](#repository-layout)
- [Quality gates](#quality-gates)
- [Testing the harness](#testing-the-harness)
- [Troubleshooting](#troubleshooting)

## How it works

| Piece | What it does |
|---|---|
| `.claude/workflows/warudo-env-production.js` | The `/warudo-env-production` workflow. It sequences the stages, runs producers and reviewers, enforces gates and resumes from saved state. |
| `.claude/skills/warudo-env-production/` | The operating manual the agents follow: stage specs, review rubric, Warudo mod rules, asset sourcing rules and lessons learned. |
| `Assets/EnvHarness/` | Editor-only C# tool exposed over MCP as `env_harness`: capture, audit, snapshots, model import, layout, lighting and mod build. |
| `scripts/harness_env.py` | Finds Unity, Warudo (Steam libraries), Blender and Codex on this machine. Nothing machine-specific is hard-coded. |
| `scripts/gate.py`, `snapshot.py`, `spec.py` | Bookkeeping without a model: capture precheck, review requests, issue ledger, stage checkpoints, job status; content-addressed asset snapshots; per-stage specs under 4 KB. |
| `.mcp.json` | Project MCP servers: `unity-mcp` (MCP for Unity) and `warudo` (`warudo-mcp-server` from npm). |
| `EnvJobs/<envName>/` | Everything a job produces outside `Assets/`: state, art bible, captures, reviews, snapshots. |

Each environment becomes its own mod folder, `Assets/<envName>/`, with a single `Environment.unity` scene.

## Requirements

| Tool | Notes |
|---|---|
| Windows 10/11 | The harness and the Warudo SDK are Windows-only. |
| [Unity Hub](https://unity.com/download) + Unity **2021.3.45f2** | Exact version. The Warudo Mod Tool targets Unity 2021.3. |
| [Claude Code](https://code.claude.com) | Paid plan. On Pro, turn on **Dynamic workflows** in `/config`. |
| [Warudo](https://warudo.app) 0.15+ (Steam) | Subscribe to the [MCP Bridge](https://steamcommunity.com/sharedfiles/filedetails/?id=3809919307) Workshop plugin ([warudo-mcp](https://github.com/KhoaDayy/warudo-mcp)), used by the export check. |
| [Blender](https://www.blender.org/download/) | Headless asset normalization and procedural modeling. Tested with 5.2. |
| *Optional:* [sculta](https://github.com/wrong-nebula/sculta) (`npx -y sculta-3d`, Node.js) | Alternative modeler for hard-surface procedural items with `"modeler":"sculta"` (Blender stays the fallback and normalizes sourced models). Tested with 0.4.6. |
| [uv](https://docs.astral.sh/uv/) (recommended) + Python 3.10+ | Harness scripts run as `uv run --no-project python -I ...` (falls back to `python -I`); tests with `uv run python -I tests/test_harness.py`. Stdlib only, no packages to install. |
| Node.js 18+ | Runs the Warudo MCP server through `npx`. |
| PowerShell 7.3+ | `tools/*.ps1` launch scripts. |
| Git + [Git LFS](https://git-lfs.com) | Textures, models and lightmaps are stored in LFS. |
| *Optional:* Orchestrator (`ao` CLI) + 2 Codex accounts | Enables the Codex backend (see [Worker backends](#worker-backends)). |
| *Optional:* `SKETCHFAB_API_TOKEN` | Allows Sketchfab downloads. Without it, Poly Haven (CC0) and procedural assets are used. |

## Setup (once per machine)

```powershell
git lfs install
git clone <this-repo-url> MyWarudoEnvs      # or "Use this template" on GitHub
cd MyWarudoEnvs
pwsh tools/doctor.ps1                         # checks Unity, Warudo, Blender, backend
```

1. Fix any `PROBLEM` line the doctor prints. If something was not auto-detected, copy
   `harness.local.example.json` to `harness.local.json` and fill in only that path.
2. Open the folder in **Unity Hub** with **2021.3.45f2**. The first import resolves the Warudo Mod Tool and MCP for
   Unity packages from Git and takes a few minutes.
3. In Unity, open the **MCP for Unity** window and click **Start Server**. Leave Unity open.
4. Start **Warudo** with the **MCP Bridge** Workshop plugin enabled (WebSocket on port 5678). This is only needed at the
   export stage, but the run blocks there if Warudo is not ready.
5. The first time Claude Code opens the folder, approve the project MCP servers (`unity-mcp`, `warudo`).

## Create an environment

```powershell
pwsh tools/new-env.ps1 -Brief "rainy night ramen shop, neon signs, steam from the counter" -EnvName RamenNight
```

The script reruns the doctor and then opens Claude Code with the workflow. You can also start it yourself from Claude Code
opened at the project root:

```text
/warudo-env-production {"brief":"rainy night ramen shop, neon signs, steam from the counter","envName":"RamenNight","profile":"standard"}
```

When the run finishes you have:

- `Assets/RamenNight/`: the environment source (scene, models, materials, shaders, baked lighting, `CREDITS.txt`).
- `EnvJobs/RamenNight/REPORT.md`: per-stage scores, open issues, budgets, asset licences and the `.warudo` path.
- `<Warudo>/Warudo_Data/StreamingAssets/Environments/RamenNight.warudo`: installed and verified in Warudo.

A standard-profile run takes several hours of agent time. Leave Unity and Warudo open and in the foreground while it runs.

## Options

| Argument | `new-env.ps1` | Default | Meaning |
|---|---|---|---|
| `brief` | `-Brief` | (required for a new job) | What the environment is. Mood, time of day and key props help most. |
| `envName` | `-EnvName` | from the brief | PascalCase name. Becomes `Assets/<envName>` and the mod name. |
| `profile` | `-Profile` | `standard` | `draft` (1 fix round, pass 6.5, model review only at art direction, assembly, lighting and export), `standard` (2 rounds, art + tech review at critical gates, pass 7.5), `hero` (3 rounds, + framing review everywhere, pass 8.2). See `references/profiles.md`. |
| `backend` | `-Backend` | `auto` | `auto`, `codex` or `claude`. |
| `references` | `-References` | none | Image paths or URLs used first for art direction. |
| `avatarSpot` | | `[0,0,0]` | Where the Warudo character stands (faces +Z). |
| `stopAfter` | `-StopAfter` | none | Stop cleanly after a stage, e.g. `blockout`. |
| `only` | `-Only` | none | Run only these stages (redo). |
| `exportToWarudo` | `-NoExport` | `true` | Skip the export stage. |
| `launchWarudo` | `-LaunchWarudo` | `false` | Allow the run to start Warudo itself. |
| `author`, `version` | `-Author`, `-Version` | `harness.local.json`, `0.1.0` | Mod metadata. |
| `claudeProducerModel`, `claudeReviewerModel`, `claudeFixReviewerModel` | | `sonnet`, `opus`, `sonnet` | Models for the Claude backend. |
| `modeler` | | `blender` | `blender` or `sculta` for procedural/custom models (also `modeler` in `harness.local.json`). |
| `change` | | none | A direction change for the stages named in `only` (instead of widening a fix round). |

## Resuming, redoing and stopping

- **Resume:** run again with the same `envName` (`pwsh tools/new-env.ps1 -EnvName RamenNight`). Stages recorded as
  passed in `EnvJobs/RamenNight/state.json` are skipped.
- **Redo a stage:** `-Only lighting` (or `"only":["lighting"]`) reruns that stage even if it already passed.
- **Progress:** `uv run --no-project python -I .claude/skills/warudo-env-production/scripts/gate.py status EnvJobs/RamenNight` (stages, scores, open
  ledger items in about 1 KB).
- **Same session relaunch:** after a failure, relaunch the workflow in the same Claude Code session without editing it; the
  runtime replays agents that already finished instead of running them again.
- **Stop early:** `-StopAfter assembly` for a layout pass you want to check yourself before continuing.

## Worker backends

| | `codex` | `claude` |
|---|---|---|
| Chosen when | `ao` is running with 2+ healthy Codex accounts (or forced) | Default otherwise (or forced) |
| Creative direction | Claude (Opus) | Claude (Opus) |
| Production | Codex sessions, production account pool | Claude subagents (`sonnet`, high effort) |
| Review | Codex sessions, disjoint review account pool | Fresh Claude subagents (`opus`) with all MCP tools disabled |
| Cost profile | Spreads work across Codex accounts | All usage on your Claude plan |

In both backends a reviewer never shares a session with the producer of the work it judges. Every verdict is written to
`EnvJobs/<envName>/reviews/`. In `auto` mode, if Codex routing fails at start-up the run falls back to Claude.

## Repository layout

```text
.
├── .claude/
│   ├── settings.json                  # project permissions + MCP server enablement
│   ├── skills/warudo-env-production/  # SKILL.md, references/, scripts/
│   └── workflows/warudo-env-production.js
├── .mcp.json                          # unity-mcp + warudo MCP servers
├── Assets/
│   └── EnvHarness/                    # editor tool (env_harness) + generic shaders
│       # each job adds Assets/<envName>/ here
├── EnvJobs/                           # job records (one folder per environment)
├── Packages/                          # Warudo Mod Tool, MCP for Unity, ProBuilder, ...
├── ProjectSettings/                   # Built-in RP, Linear colour space
├── tools/                             # doctor.ps1, new-env.ps1
├── tests/                             # offline harness tests
├── harness.local.example.json         # copy to harness.local.json for path overrides
└── CLAUDE.md                          # rules every agent session loads
```

## Quality gates

- **Fixed view rig:** `EnvJobs/<envName>/views.json` is set at blockout. Every round of a stage uses identical capture
  conditions, so rounds can be compared.
- **Snapshots:** every reviewed round and every stage checkpoint saves the scene (`env_harness snapshot`) and the mod
  folder (`scripts/snapshot.py`, stored once per file content), so a stage can be rolled back to its best round.
- **Precheck before review:** `gate.py precheck` checks capture files, image statistics and the audit. A round that fails
  it goes back to the builder without spending reviewers.
- **Independent review:** art and tech reviewers (plus framing in `hero`) score real captures against
  `references/review-rubric.md` and tag each issue with its owning stage. A stage blocks only on issues it owns.
- **Issue ledger:** open major issues are tracked across stages in `reviews/issue_ledger.json`. Export is accepted
  only after a final holistic review with no open blocking item.
- **Warudo proof:** the export stage checks that every dependency lives inside the mod folder, builds the `.warudo`,
  loads it in Warudo and captures the runtime viewport.
- **No AI meshes:** assets are sourced (Poly Haven, Sketchfab with licence records) or modelled procedurally.

## Testing the harness

```powershell
uv run python -I tests/test_harness.py
```

The tests run offline: environment discovery, overrides, state handling, snapshots, the gate and ledger, spec sizes,
the workflow's syntax and runtime constraints, a simulated run with fake agents (`tests/workflow_sim.mjs`, which also
bounds the number of agents per run) and a scan for machine-specific paths.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `setup` blocked: "harness_env.py did not run" | Start Claude Code from the project root, not a parent folder. |
| Preflight blocked, `unity-mcp` ECONNREFUSED | Unity is closed or MCP for Unity's server is stopped. Open the project and click **Start Server**. |
| `/warudo-env-production` is not listed | Enable Dynamic workflows in `/config`, then run `/reload-skills`. |
| Export blocked waiting for Warudo | Start Warudo with the MCP Bridge plugin, or pass `-LaunchWarudo`. |
| Warudo not detected | Set `warudoDir` in `harness.local.json`. |
| Pink materials after cloning a finished job | `git lfs pull`, then reimport. |
| Many permission prompts | Approve the project MCP servers, or run Claude Code in auto mode for unattended runs. |
| Bakes fail or Unity runs out of memory | Close other heavy apps. The lighting stage retries with lower settings and closes idle headless Blender processes. |
