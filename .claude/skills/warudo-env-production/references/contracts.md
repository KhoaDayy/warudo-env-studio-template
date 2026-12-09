# Work-order contracts

Short contracts printed by `scripts/spec.py <stage> --for build|review|holistic`. `S` = `python -I <skill>/scripts`,
`H(action,{...})` = unity-mcp `env_harness` with `args.jobDir`.

## builder
- Entry state is the previous checkpoint `ckpt-<previous stage>` (scene + assets), already saved. Do not back it up again.
  If `S/snapshot.py <job> list` lacks it (older job), save it first.
  Global settings you are allowed to touch: back them up with `S/snapshot.py <job> save <stage>-pre --extra <path>` first.
- Scene drift: layout that differs from the entry checkpoint in ways no job step made may be the user's own edit. Ask
  (status `blocked`, say what differs) before restoring or overwriting it.
- Work in as few calls as possible: `env_harness` whole-job actions, `batch_execute`, Code Mode (`execute_code`). Request only
  the fields you need; keep big JSON and logs on disk.
- End of round N: `H("snapshot",{label:"<stage>-rNN"})`, then `S/snapshot.py <job> save <stage>-rNN` (dedup, only changed files cost).
  `H("capture",{stage, round, width, height, ...captureArgs})` with the same conditions every round, `H("audit",{stage, budget})`,
  then `S/gate.py precheck <job> <stage> <round>`. Blockers (missing images, magenta, blocking audit errors): fix and recapture,
  at most 2 times, before you hand off. Look at `sheet.png` yourself once.
- Request: `S/gate.py request <job> <stage> <round> --snapshot <label> --producer <session>` (+ `--previous-request/--previous-verdicts`
  in a fix round, `--sheet/--manifest/--compare` for board stages). Keep tables in files; `--note` max 400 chars, no self-assessment.
- Context budget: after about 60 tool calls with the round unfinished, save the scene, write a short progress note
  (done / next / problems) and return `status:"continue"` with `progress` = its path. A fresh session continues.
- Return BUILD JSON with `snapshot` (the label), `request`, `capture`, `precheck` ({ok, blockers}), audit findings and stage data.
- Fix rounds: smallest change for the listed issues owned by this stage, in rubric priority order. Ledger items:
  `S/gate.py open-items <job> --owner <stage>`. Only reviewers resolve ledger items.

## closer
- Restore a kept round that is not the last: `S/snapshot.py <job> restore <label>`, `refresh_unity`, then
  `H("restore",{label})` (reloads the scene). Check `H("audit")` runs.
- Save the checkpoint: `H("snapshot",{label:"ckpt-<stage>"})` and `S/snapshot.py <job> save ckpt-<stage>`.
- Record it: write the checkpoint JSON to `runs/<stage>-checkpoint.json`, then
  `S/gate.py close <job> <stage> --checkpoint @runs/<stage>-checkpoint.json --verdicts <kept verdict files>`.
  Never hand-edit `state.json` or the ledger. Return {ok, status, openBlocking} from its output.

## reviewer
- You did not build this. Read-only: no Unity/Warudo/Blender MCP, no harness. Write only your verdict file.
- Evidence order: `precheck.json` (objective flags) -> `sheet.png` -> `sheet_gray.png` -> `compare.png`. Open a single view PNG
  only to confirm a suspected defect, a precheck flag or a ledger item. Missing or unreadable evidence: `evidenceComplete=false`.
  Open images with Read only: no base64 through the shell, no ad-hoc pixel scripts (no PIL here); `precheck.json` has the stats.
- Round 0: judge the whole stage. Also check every open ledger item owned by this stage
  (`S/gate.py open-items <job> --owner <stage>`) and record each in `issue_checks` with its ledger ID (`L001`).
- Fix round: check every previous issue (`issue_checks`: resolved / partially_resolved / unresolved), compare with the previous
  round's sheet under the same conditions, keep scores anchored to the previous verdict and explain each change.
  A new issue needs `reason` (why it was absent or invisible before).
- Score and issues follow the rubric below; `blocking` only for issues this stage owns.

## holistic
- Final acceptance of the whole job, read-only. Open the final Unity sheet, gray sheet, `unity_vs_warudo.png` and every Warudo
  runtime image; confirm the fresh `.warudo` was the one loaded.
- Check every open blocking ledger item (`S/gate.py open-items <job>`) against the final evidence and record each in
  `issue_checks` with its ledger ID. The closer applies your verdict to the ledger.
- Pass only at the profile bar with no blocking issue. Missing proof or an unresolved blocker: say so; the user decides.
