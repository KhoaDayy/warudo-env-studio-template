# Stage handoff and independent review

Agents get their contract from `scripts/spec.py` ([contracts.md](contracts.md) + [stages.md](stages.md) + [review-rubric.md](review-rubric.md));
this file explains the protocol behind it.

## Round flow

1. Entry state is the previous stage's checkpoint `ckpt-<stage>`. The builder builds (round 0) or applies the smallest fix for
   the issues this stage owns (fix rounds, rubric priority order, at most `profile.rounds`).
2. End of round: snapshot `<stage>-rNN` (scene + assets), capture with the fixed rig, audit, then `gate.py precheck`.
   Objective failures (missing images, magenta, blocking audit errors) are fixed before handoff; a round that still fails
   precheck is closed without reviewers and counts as a failed round.
3. `gate.py request` writes `reviews/<stage>-rNN-request.json`: pointers to sheet, gray sheet, compare, views, manifest,
   audit and precheck, short summaries, previous request/verdicts in a fix round, producer identity. No tables (they stay in
   their files) and no builder self-assessment. Requests in an earlier job reached 210 KB; this keeps them near 1-2 KB.
4. Independent reviewers (never the producer's session or account) write verdicts. The workflow merges them: the score is
   the mean, pass needs every reviewer at the bar and no blocking issue owned by the stage.
5. The closer restores the best round if the last one is worse, saves `ckpt-<stage>` and runs `gate.py close`, which applies
   the kept round's verdicts to the ledger and records the checkpoint in `state.json`.

Refinement stops on pass, at the round limit, after two rounds without improvement, or when a fix round gains less than
`profile.minGain` with no blocking issue left (earlier jobs spent full review rounds on +0.1 gains).

## Capture conditions

The manifest records rig, views, resolution, lighting mode and VFX sampling. Use the same conditions in every round of a stage
and the same Warudo camera poses across export rounds. `views.json` is frozen after blockout. If the rig must change,
recapture the previous round on the new rig from its snapshot and label the matched comparison.

## Reviewer evidence

Contact sheets first: `precheck.json`, `sheet.png`, `sheet_gray.png`, `compare.png`. Open single views only to confirm a
suspected defect, a precheck flag or a ledger item. Earlier reviewers opened 38-77 images each and ran 140-250 turns; every
opened image stays in the context for the rest of the session. Missing or unreadable required evidence:
`evidenceComplete=false`. Reviewers are read-only: no Unity, Warudo or Blender calls, no harness.

- **Round 0:** the whole stage against the art targets, technical evidence and must criteria, plus open ledger items owned
  by the stage (record them in `issue_checks` by ledger ID).
- **Fix rounds:** every previous issue as resolved / partially_resolved / unresolved, regressions and objective defects; new
  issues need a `reason`; scores stay anchored to the previous verdict.
- **Final holistic (xhigh):** the whole job on final Unity and Warudo evidence, every open blocking ledger item by ID. Export is
  accepted only at the bar with no blocking verdict issue and no open blocking ledger item; otherwise the user decides.

## Issue ledger

`reviews/issue_ledger.json` tracks MAJOR and BLOCKER issues across stages; only `gate.py close` writes it.

- New issues of the kept round get stable IDs (`L001`), matched to existing open items by owner, area, view and cause.
- An item becomes `resolved` only through a reviewer's `issue_checks` entry naming its ID. Issues owned by a later stage are
  `deferred` and are checked by that stage's round-0 review; fixes in discarded rounds never resolve anything.
- Each item keeps its last three history entries (`historyCount` counts the dropped ones).
- `--require-clear` (export) turns the recorded status into `failed` while any open or deferred item is `blocking:true` or
  `severity:blocker`.
