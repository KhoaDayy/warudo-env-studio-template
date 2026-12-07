# Delegation and dispatch

## Backends

The workflow runs production and review on one of two backends, chosen in the Preflight phase:

| Backend | When | Producers | Reviewers |
|---|---|---|---|
| `codex` | `ao` (Orchestrator) is running and at least two healthy Codex accounts exist, or `backend:"codex"` is passed | Codex sessions on the production account pool | Codex sessions on a disjoint review account pool |
| `claude` | Default when Codex is unavailable, or `backend:"claude"` is passed | Claude subagents (`claudeProducerModel`, default `sonnet`) | Fresh Claude subagents (`claudeReviewerModel`, default `opus`) with every MCP tool disabled |

In the `claude` backend every work order runs in its own subagent session, writes its result JSON to an attempt-specific
path under `runs/` or `reviews/` (verdicts end in `-claude.json`) and returns the same object. A reviewer is always a
new session that did not produce the work, cannot call Unity, Warudo or Blender MCP tools and writes only its verdict
(and the ledger when assigned). The Orchestrator, account and stall-watch rules below apply to the `codex` backend only;
the gate, evidence, ledger and checkpoint contracts are identical for both.

## Roles and effort

| Assignment | Agent | Effort |
|---|---|---|
| Orchestration, art direction, artistic decisions, blocker resolution | Claude Code | high |
| Research, downloads, normalization, blockout implementation, assembly, materials, shaders, lighting, VFX, optimization, export, technical investigations and routine operations | Codex production | high |
| Round 0 at assembly, materials, lighting and Warudo validation | Independent Codex reviewer | xhigh |
| Other round 0 reviews, targeted fix-round reviews and ordinary ledger reconciliation | Independent Codex reviewer | high |
| Final holistic validation across all stages | Independent Codex reviewer | xhigh |

Aim for about 80% of execution on Codex. Claude sets the art direction, decides artistic trade-offs and coordinates recovery. Delegate routine implementation and technical investigation. Keep Claude's MCP use to what a creative or supervisory decision actually requires. Production workers hand off evidence and wait at gates. They do not review their own work or spawn their own reviewers.

## Accounts, models and parallel work

1. Run `ao account ls --agent codex` before dispatch, and recheck the chosen account on dispatch or recovery. Skip accounts with an error or unavailable sign-in. Reserve disjoint production and review account pools. Spread work across eligible accounts within each pool. Preserve account assignments and producer provenance on resume. Every reviewer must run in a different session and on a different account from the producer of the work under review. For holistic review, exclude all contributing production accounts. If independence or the requested effort cannot be verified, pause the gate and escalate.
2. Start Codex in the registered Orchestrator project with `ao spawn --agent codex --project <project-id> --account <id> --effort <high|xhigh> --name <label> --prompt <prompt>`. Use the project's configured Codex worker model by default and pass `--model <codexModel>` only for an explicit override. Verify launch metadata for the session, agent, account and effective effort. Keep request and result paths unique and record the worker identity in the request.
3. Parallelize independent research, downloads, headless Blender normalization, reviews and documentation with separate outputs. Grant the Unity writer role to exactly one active worker across the live editor, including snapshot, restore, import and cleanup tasks. Before dispatch, claim the project-wide `<project>/EnvJobs/.unity-writer.json` lease by exclusive creation. Record the worker session and attempt, then release it only when the worker and its Unity operations finish. Reattach or inspect an existing owner before recovery. Serialize ledger updates separately with a designated reviewer.

## Dynamic workflow and direct Orchestrator handoff

Claude's installed dynamic-workflow `agent()` creates Claude subagents and accepts Claude `model` and `effort` overrides. `pipeline()` runs independent calls in parallel. The script has no native Codex harness/account selector or Orchestrator session monitor. It uses Claude Opus high for creative direction and Sonnet high for coordination. A coordination subagent uses the local Orchestrator CLI to check accounts, start or reattach Codex and relay its structured result. The work order sets the Codex effort, model override and account. Claude relay effort does not set Codex effort.

If the workflow relay lacks shell access, Orchestrator access or permission to validate the handoff, stop the workflow and have the supervising Claude session run the same work orders directly through Orchestrator. Recover existing sessions and request files first. Use the same stage sequence, profile, evidence, verdict and ledger contracts. Advance automatically after a gate is closed and checkpointed. A missing reviewer, missing runtime evidence or missing writer disposition leaves a gate open. Resolve it before scheduling further Unity work.

## Progress and stalls

Poll the session's activity, last meaningful transcript event, known tool operation, and request/verdict timestamps. Inspect only the relevant sessions and emit alerts on state changes. Around 60 seconds is a useful sampling interval. Treat elapsed times as investigation cues.

| State | What to check or do |
|---|---|
| `WORKING`, reasoning | Active reasoning or recent progress without a running tool. Quiet output alone is normal. |
| `WORKING`, tool execution | An import, bake, command, MCP call or other tool is still running. Check its progress through the applicable status tool or session metadata. |
| `WAITING` | The builder has handed off a request and is intentionally idle while the reviewer works or while a verdict is pending. |
| `ORCH_ACTION` | A review request needs dispatch, a verdict needs routing, or a closed gate needs advancing. Take the pending orchestration step. |
| `SUSPECT_HUNG` | The session appears active but has no meaningful progress. The earlier watcher alerted after roughly 30 quiet minutes, or 60 with a pending tool event. Alert and inspect the transcript and tool state. |
| `GENUINE_IDLE` | The worker exited or is idle with no intended wait or pending handoff. Confirm its state and decide whether to resume from a checkpoint. |

Interrupt only after confirming a genuine stall. A Claude relay timeout or missing output does not stop the external Codex session. Reattach by its recorded session ID and check its assignments and the editor before dispatching a replacement.
