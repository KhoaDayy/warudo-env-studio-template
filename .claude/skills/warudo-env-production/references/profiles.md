# Profiles, checkpoints, resume

| Key | Draft | Standard | Hero |
|---|---|---|---|
| Fix rounds per stage | 1 | 2 | 3 |
| Reviewers | combined | art + tech | art + tech + framing |
| Pass score | 6.5 | 7.5 | 8.2 |
| Capture size | 960x540 | 1280x720 | 1600x900 |
| Candidates per item | 3 | 5 | 8 |
| Texture max (props/hero) | 1024/1024 | 1024/2048 | 2048/4096 |
| Triangle budget | 600k | 900k | 1.2M |
| Materials budget | 80 | 120 | 160 |
| Texture memory MB | 300 | 500 | 700 |
| Realtime/mixed lights | 2 | 3 | 4 |

Round 0 is the initial review and does not consume a fix round. Stop refinement on pass, at the fix-round limit, or after two consecutive rounds without score improvement. Restore the highest-scoring reviewed round if the last round is worse, including its scene and affected assets. On two consecutive score drops, stop and restore the best reviewed snapshot. If a fix would require changing the capture rig, recapture the prior round first under the same conditions.

A stage can close `accepted_with_issues` when its profile rounds or stop rule are exhausted and the kept round has no unresolved blocker owned by that stage. An unresolved owned blocker stops the workflow. A missing review or failed checkpoint leaves the gate open. Art direction must pass before production asset sourcing begins. Export must pass Warudo validation and the final holistic ledger gate. Its round limit cannot authorize acceptance with blocking ledger items. Escalate to the user if the final gate cannot close.

Save the best round and its asset rollback manifest, then record `{status, finalScore, bestRound, rounds, snapshot, unresolved}` using `scripts/state.py set-stage <id> @file`. The helper writes atomically and retains `state.json.bak`. Auto-advance after closure. Resume with the same `envName` and project. Inspect open requests and sessions first, then skip completed stages unless the user selected them in `only`. When export is selected, validate the fresh build in Warudo and renew the holistic review.
