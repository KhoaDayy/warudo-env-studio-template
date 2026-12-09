---
name: warudo-env-production
description: Build, resume, or refine a Warudo environment or VTuber background in Unity 2021.3 Built-in RP. Covers art direction, sourced or procedural assets, assembly, materials, shaders, lighting, VFX, optimization, and .warudo export with independent viewport review.
---

# Warudo Environment Production

Claude Code directs the art and coordinates production. Production and review run on the backend chosen at preflight:
Codex sessions through Orchestrator (`ao`) when at least two healthy Codex accounts are available, otherwise Claude
subagents. Reviewers always run in sessions independent of the producer. Read [delegation.md](references/delegation.md)
before dispatching work or resuming a handoff.

This skill ships inside the project at `.claude/skills/warudo-env-production` (`${CLAUDE_SKILL_DIR}`). The workflow
is `.claude/workflows/warudo-env-production.js`. Local tool paths come from:

```bash
uv run --no-project python -I ${CLAUDE_SKILL_DIR}/scripts/harness_env.py --json
```

Script commands in the references are written as `python -I scripts/...`; run them with the `pythonCmd` that
`harness_env.py` reports (`uv run --no-project python -I` when uv is installed).

Run `/warudo-env-production` in Claude Code, opened at the project root, with a brief or an existing `envName`:

```json
{"brief":"cozy study, warm sun through tall windows","envName":"SunlitStudy","profile":"standard"}
```

Optional arguments: `profile` (`draft`, `standard`, `hero`), `references`, `avatarSpot` (defaults to origin),
`backend` (`auto`, `codex`, `claude`), `claudeProducerModel`, `claudeReviewerModel`, `claudeFixReviewerModel`,
`exportToWarudo` (defaults to true), `launchWarudo` (permission to launch), `stopAfter`, `only`, `change` (a direction
change for the stages in `only`), `modeler` (`blender` default or optional `sculta`), `author`, `version`, `aoProject` and `codexModel`.
Reuse `envName` to resume from `EnvJobs/<envName>/state.json`.

## Cost rules

Two earlier jobs used ~1.7B input tokens, almost all of it context re-read by long sessions. The workflow therefore runs
fresh short agents per round, gives each one only its spec (`scripts/spec.py <stage> --for build|review|close|section`,
always under 4 KB), keeps bookkeeping in scripts (`gate.py` precheck/request/close/status, `snapshot.py`, `state.py`)
and reviews contact sheets before single views. Keep it that way when you work outside the workflow: no long single
session over many stages, no reading whole reference files or `state.json`, no polling a worker one model turn at a time.

## Operating sequence

1. Set the art direction and close its gate before sourcing production assets. Follow [stages.md](references/stages.md) for the stage order, inputs and evidence.
2. Parallelize independent work and keep exactly one active Unity scene writer. Use [mcp-playbook.md](references/mcp-playbook.md) for Code Mode, batching and compact tool output. Keep writes inside the job and its mod folder, with documented harness setup as needed.
3. Before each stage, snapshot the scene and back up every affected asset. Build, capture from the fixed rig, audit and request independent review. Use [review-protocol.md](references/review-protocol.md) and [review-rubric.md](references/review-rubric.md) for review requests, scoring, fix scope and the issue ledger.
4. Apply fixes within the profile limit, checkpoint through `state.py` and auto-advance once the gate closes. [profiles.md](references/profiles.md) defines stop, rollback and resume rules.
5. Verify the exported `.warudo` by loading it into Warudo and running `warudo_capture_viewport`. Export acceptance requires a final holistic review with all blocking ledger items verified resolved. Use [warudo-compat.md](references/warudo-compat.md) for runtime requirements.

Read [asset-sourcing.md](references/asset-sourcing.md) before sourcing. Use sourced assets, procedural construction or custom modeling. AI-generated meshes are excluded. Read [lessons.md](references/lessons.md) before building. Before any shader edit, load `shader-art-coding` if it is installed and follow the shader and export checks in [stages.md](references/stages.md).
