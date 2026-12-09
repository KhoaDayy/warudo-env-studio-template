# Harness and orchestration lessons

- **Token cost** (two earlier jobs, ~1.7B input tokens, ~135 session-hours) - one production session ran 1,168 turns with
  up to 837K tokens of context; supervisors polled for 762-928 turns at 200-500K context; each reviewer opened 38-77 images
  over 140-250 turns. -> Fresh agent per round (`continue` after ~60 tool calls), contact sheets first, bookkeeping in
  `gate.py`/`snapshot.py`, blocking shell waits instead of one model turn per poll.
- **context-mode hook** - a Read of a file over ~5 KB and shell output over ~4 KB are replaced by a pointer. -> Specs come
  from `spec.py` (under 4 KB); reference files stay under 4.5 KB; read big files in slices.
- **Verbose handoff** - review requests reached 210 KB, `state.json` 76 KB, an appended `handoff.md` 34 KB with 17
  sections. -> `gate.py request` / `gate.py status`; tables stay in their files; state holds status and scores only.
- **Scope changes mid-stage** - user references added during assembly turned 2 rounds into 11 hours; an exterior redesign
  reopened assembly, lighting and optimization. -> Freeze scope per stage; run a change as `only` + `change`.
- **Small gains** - fix rounds gained +0.1-0.2 at full review cost. -> `minGain` stop rule.
- **Snapshots** - `env_harness snapshot` saves only the scene; material edits were lost to restores. -> `snapshot.py`
  backs up the mod folder (content-addressed) with every scene snapshot.
- **Rig changes** - changing capture lighting mid-stage made rounds incomparable. -> Same capture conditions per stage;
  `views.json` frozen after blockout.
- **Dead sessions and usage limits** - see [ao-operations.md](ao-operations.md): fresh sessions instead of resume, watch
  every session, about 2 concurrent Codex sessions, kill finished ones, steer instead of queue, wait for the ack.
- **Visual review stays visual** - only 2 of 16 verdicts could have been decided by file checks; a matched crop found a new
  blocker that numbers missed. -> Prechecks filter objective failures; they never replace an art review at a reviewed gate.
- **Review cost** - 16 verdicts took 81.5 min, 413 calls and 20.6M tokens; two VFX reviews pushed 4.1M characters of base64
  through the shell. -> Contact sheets, Read for images, `spec.py` instead of a 17 KB reference bundle.
- **Fix-round captures** - one fix round recaptured all 9 views 4 times and restored the scene 9 times (9 min). -> Capture
  once per round; affected-view captures only for local fixes, the full rig for acceptance and lighting/VFX changes.
- **Relay cost** - a Sonnet relay around every Codex launch cost about 15 operations per gate. -> Keep relays cheap (blocking
  waits); prefer the Claude backend or a direct driver when Codex accounts are scarce.
- **Verdict trust** - in a staged harness a producer could point the gate at a forged verdict path. -> Gates trust only
  results returned to the orchestrator (the workflow's own agent results), never a path a producer supplied.
- **Hooks** - a crashing hook without `onFailure: "block"` fails open; Python startup was 117 of 154 ms per hook (the
  WindowsApps python alias alone cost ~85 ms); a Rust port of the hook measured slower than Python on delegated calls.
  -> Avoid per-call hooks; if needed, fail closed and call the real python.exe. Tests pin fixtures, never live job state.
- **Harness development** - a staged copy under `~/.claude/skills` showed up as a duplicate skill, and a user-level copy
  of the workflow in `~/.claude/workflows` can shadow the project's. -> Stage outside skill/workflow folders and swap in
  only after an independent validation at a stage boundary; keep one copy of the workflow.
