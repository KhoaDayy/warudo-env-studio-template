# Stage handoff and independent review

## Builder handoff

1. Read [stages.md](stages.md), the job's art bible and the current checkpoint. On resume, inspect the partially completed stage against the previous snapshot and report whether you can continue or need to restore.
2. Capture a pre-stage scene snapshot and asset backup. Build the stage, or apply the smallest requested fixes for this round in rubric priority order. Round 0 is the initial build. Subsequent rounds are limited by `profile.rounds`.
3. Capture the review evidence, run the audit and save `<jobDir>/reviews/<stage>-rNN-request.json`. Include absolute paths for the sheet, gray sheet, comparison, every per-view image, reference board, art bible, style, manifest and audit, as applicable. Include stage, round, snapshot IDs, producer session/account, and the preceding review request and verdict paths for a fix round. For Warudo include every runtime view, the Unity comparison, and the identity of the fresh `.warudo` actually loaded. Preserve older evidence when rerunning a round. Exclude the builder's self-assessment from the review packet.
4. Report the request and wait for the supervisor to route the independent verdict. On failure, fix the issues owned by this stage, recapture and report. Apply [profiles.md](profiles.md) on closure. Record the result in `state.json` through `scripts/state.py`, then auto-advance unless a stop rule applies. Builders can report proposed resolutions. Reviewers verify them.

## Capture conditions

Record conditions in the manifest or request: rig identity and poses/aim/FOV, view order, framing and avatar proxy, resolution, render mode, lighting mode, exposure, and any time/VFX sampling. Use the same conditions across rounds of one stage, including the same Warudo camera poses and settings across export rounds. Keep stage lighting and material changes visible when those changes are the work under review. If the rig changes, recapture the previous round as well, using its scene and asset snapshot. Preserve its original evidence and label the matched comparison. Resume review after both rounds are comparable.

## Reviewer work order

Use the assigned Codex review session. Read the [rubric](review-rubric.md), [stage spec](stages.md) and [Warudo compatibility](warudo-compat.md). Take the job name, stage, round, profile, evidence, previous verdict and output path from the request. Open **every capture image**, including the individual views, sheets and runtime views. Missing or unreadable evidence leaves the review incomplete. Review shared project files read-only and assess captured evidence without calling Unity, Warudo or Blender or running the harness. Write the verdict under `<jobDir>/reviews/` and report its path and score. Only the designated ledger reviewer also writes the ledger.

- **Round 0:** Evaluate the whole stage against the art targets, technical evidence and stage-specific must criteria.
- **Fix rounds:** Check all previously reported issues, including deferred issues where visible, and record `resolved`, `partially_resolved` or `unresolved`. Compare with the previous captures under identical conditions. Review material regressions and objective defects. A new issue requires a reason explaining why it was absent or invisible before. Preserve accepted artistic choices and keep criterion scores anchored to the preceding verdict. Explain every score change by citing the fix or regression.
- **Final holistic (xhigh):** Independently judge the complete environment across all criteria using the final Unity and Warudo evidence and the latest technical audit. Revisit every blocking ledger item against actual evidence. A fix-round scope does not apply to this review. Accept export only if the score meets the profile bar, there are no blocking verdict issues and all blocking ledger items are verified resolved. Missing proof or an unresolved blocker requires escalation to the user even when the profile's fix rounds are exhausted.

## Issue ledger

`<jobDir>/reviews/issue_ledger.json` tracks MAJOR and BLOCKER issues across stages, including deferred issues. Each entry includes:

```json
{
  "issues": [{
    "id": "L001",
    "stage_found": "<stage>",
    "round_found": 0,
    "owner_stage": "<stage>",
    "severity": "major",
    "blocking": true,
    "root_cause": "<cause>",
    "summary": "<defect>",
    "views": ["<view>"],
    "status": "open",
    "history": [{"stage": "<stage>", "round": 0, "status": "open", "evidence": "<image or audit evidence>"}]
  }]
}
```

Initialize a missing ledger from all prior verdicts in `reviews/` (including older `*-codex.json` files). Use the latest verdict for each stage to determine unresolved items and retain previous cross-stage deferrals. Use stable IDs and append a history entry for each visible item with the status and evidence observed in this review. Keep all entries, including resolved or reopened items. Only a reviewer may mark an item `resolved`, after verifying it against the kept capture and audit as applicable. Mark `deferred` for an open issue assigned to a later owning stage. Keep `blocking` true for a cross-stage blocker or an issue that materially prevents its owner's acceptance and has relevant final impact. Final acceptance treats any open or deferred `blocking:true` or `severity:blocker` item as blocking. A reviewer can change that classification only with an evidence-backed history entry explaining the change.

Collect parallel review verdicts before giving one designated reviewer the ledger write. That reviewer reconciles all new findings and updates status using the best round that will be kept, so a discarded round's fix cannot resolve an issue. Use an atomic replace. The final holistic reviewer performs the last ledger update and reports the IDs of every blocking item still outstanding.
