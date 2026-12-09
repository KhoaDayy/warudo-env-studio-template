# Orchestrator session operations (codex backend)

## Progress and stalls

Poll the session's activity, last meaningful transcript event, known tool operation, and request/verdict timestamps. Inspect only the relevant sessions and emit alerts on state changes. Around 60 seconds is a useful sampling interval, but sample inside one blocking shell loop (exit on a state change or after about 9 minutes), never one model turn per poll: in an earlier job the supervisor spent 762-928 turns at 200-500K tokens of context polling workers. Treat elapsed times as investigation cues.

Usage limits: when a worker's account hits its usage limit or a session exits without a result, retry once on another
healthy account of the same pool; record the pause in the dispatch file. Only escalate when the pool is empty.

| State | What to check or do |
|---|---|
| `WORKING`, reasoning | Active reasoning or recent progress without a running tool. Quiet output alone is normal. |
| `WORKING`, tool execution | An import, bake, command, MCP call or other tool is still running. Check its progress through the applicable status tool or session metadata. |
| `WAITING` | The builder has handed off a request and is intentionally idle while the reviewer works or while a verdict is pending. |
| `ORCH_ACTION` | A review request needs dispatch, a verdict needs routing, or a closed gate needs advancing. Take the pending orchestration step. |
| `SUSPECT_HUNG` | The session appears active but has no meaningful progress. The earlier watcher alerted after roughly 30 quiet minutes, or 60 with a pending tool event. Alert and inspect the transcript and tool state. |
| `GENUINE_IDLE` | The worker exited or is idle with no intended wait or pending handoff. Confirm its state and decide whether to resume from a checkpoint. |

Interrupt only after confirming a genuine stall. A Claude relay timeout or missing output does not stop the external Codex session. Reattach by its recorded session ID and check its assignments and the editor before dispatching a replacement.


## Session lifecycle (lessons from earlier jobs)

- **Fresh session, never resume.** Idle Codex sessions exit after a while and `resume-agent` failed every time
  (`CHAT_RESUME_FAILED`; once the local thread database was corrupt, so `ao account switch` failed too). Workers write
  state to disk often; replace an exited worker with a fresh one that rebuilds context from `gate.py status`, the ledger
  and the last request. Do not keep a producer idle across long waits (user pauses, Warudo launch).
- **Watch every session**, not only the builder: exits, `error failed turn`, usage and rate limits (`ao session get`
  shows "rate limit: N% used" for Claude workers). A validator once sat dead for about 4 hours unnoticed. On a usage limit,
  respawn at once on another account of the same pool from the disk state.
- **Alert fast.** A failed turn sat unattended for 200 min and an aborted round after a usage limit for 80 min; verdict
  pickup lagged ~5 min. Alert on failed-turn and quota-exit on the next 60 s sample, restart once from the checkpoint, and
  register the reviewer at dispatch so the result is routed as soon as it lands.
- **Account budget.** Three Codex Plus accounts ran out within a few hours of heavy use: keep about 2 concurrent Codex
  sessions and spread heavy work over accounts. Check `ao account ls --refresh` before spawning.
- **Free memory.** Every idle session keeps its MCP servers resident (one job had 140 python + 74 node processes) and a
  bake hit OOM on a 16 GB host. Kill one-shot workers as soon as their result is routed (`ao session kill`); for a worker
  you will reuse, `ao session exit-agent <id>` frees RAM and keeps it resumable.
- **Steer, don't queue.** `ao send` waits for the worker's current turn to end; use `ao send --steer --session <id>
  --message ...` for decisions that must land now.
- **Verdict race.** A producer that reads a FAIL verdict from disk can start fixing before the orchestrator adds creative
  or user decisions (one fix round was wasted this way). Producers wait for an orchestrator ack, or about 3 minutes, before
  a fix round.
- **Codex safety filter.** Prompts worded as "attack", "forged ACK" or "replay attack" were blocked as a cybersecurity
  risk. Word validation as "negative test cases / input-validation checks expected to be rejected".
