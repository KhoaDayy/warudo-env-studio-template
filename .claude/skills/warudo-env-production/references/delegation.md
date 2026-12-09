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
| Build round 0 at art_direction, assembly, materials, lighting, export | Codex production | high |
| Other builds, fix rounds, research, downloads, normalization, routine operations | Codex production | medium |
| Round 0 at critical gates (art_direction, assembly, materials, lighting, Warudo validation) | Independent Codex reviewer | high |
| Other round 0 reviews and fix-round reviews | Independent Codex reviewer | medium |
| Final holistic validation across all stages | Independent Codex reviewer | xhigh |
| Stage close (snapshot, `gate.py close`) | Codex production or Claude Haiku | low |

Ledger reconciliation is no longer a reviewer task: `gate.py close` applies the kept round's verdicts deterministically.
xhigh is reserved for the final holistic review: on Opus it buys about 1.4 points over high for about 2.5x the cost.

Aim for about 80% of execution on Codex. Claude sets the art direction, decides artistic trade-offs and coordinates recovery. Delegate routine implementation and technical investigation. Keep Claude's MCP use to what a creative or supervisory decision actually requires. Production workers hand off evidence and wait at gates. They do not review their own work or spawn their own reviewers.

## Accounts, models and parallel work

1. Check `ao account ls --agent codex` before every dispatch or recovery; skip accounts with an error, a usage limit or no
   sign-in. Keep disjoint production and review pools and preserve assignments and producer provenance on resume. A
   reviewer never shares the producer's session, and preferably not its account; the holistic reviewer excludes every
   contributing producer account. If independence or effort cannot be verified, pause the gate and escalate.
2. Spawn with `ao spawn --agent codex --project <id> --account <id> --effort <medium|high|xhigh> --name <label> --prompt <prompt>`
   (`--model` only for an explicit override), verify session, account and effort, and keep request/result paths unique.
3. Parallelize research, downloads, normalization, reviews and documentation. Exactly one Unity writer across the editor:
   claim `<project>/EnvJobs/.unity-writer.json` by exclusive create before dispatch, record session and attempt, release
   when the worker and its Unity operations are done; inspect an existing owner before recovery.

## Workflow relay and direct handoff

`agent()` starts Claude subagents; `pipeline()` runs independent calls in parallel. The script has no Codex selector, so a
Claude relay (Sonnet, medium) dispatches each Codex work order through `ao`, waits in blocking shell loops and relays the
structured result; the work order sets Codex effort, model and account. If the relay lacks shell or Orchestrator access,
stop the workflow and run the same work orders from the supervising Claude session: recover existing sessions and request
files first and keep the same stage order, profile, evidence, verdict and ledger contracts. A missing reviewer, runtime
evidence or writer disposition leaves the gate open.

Session operations (progress, stalls, usage limits, cleanup) are in [ao-operations.md](ao-operations.md).
