# Profiles, checkpoints, resume

| Key | Draft | Standard | Hero |
|---|---|---|---|
| Fix rounds per stage | 1 | 2 | 3 |
| Round-0 reviewers, critical gates* | combined | art + tech | art + tech + framing |
| Round-0 reviewers, other gates | combined | combined | art + tech + framing |
| Fix-round reviewers | combined | combined | combined + framing |
| Gates with a model review | art_direction, assembly, lighting, export | all | all |
| Stop refining when a fix round gains less than | 0.3 | 0.2 | 0.15 |
| Pass score | 6.5 | 7.5 | 8.2 |
| Capture size | 960x540 | 1280x720 | 1600x900 |
| Candidates per item | 3 | 5 | 8 |
| Texture max (props/hero) | 1024/1024 | 1024/2048 | 2048/4096 |
| Triangle budget | 600k | 900k | 1.2M |
| Materials budget | 80 | 120 | 160 |
| Texture memory MB | 300 | 500 | 700 |
| Realtime/mixed lights | 2 | 3 | 4 |

\* Critical gates: art_direction, assembly, materials, lighting, warudo_validation. Gates without a model review close on
`gate.py precheck` (capture evidence, image stats, audit).

Models and effort (Claude backend): builders Sonnet (high at art_direction, assembly, materials, lighting and export round 0,
medium otherwise); round-0 reviewers Opus (high at critical gates, medium elsewhere); fix-round reviewers Sonnet medium;
final holistic Opus xhigh; closers Haiku low (Sonnet medium when they must restore a round). Override with
`claudeProducerModel`, `claudeReviewerModel`, `claudeFixReviewerModel`.

Round 0 is the initial review and does not consume a fix round. Stop refinement on pass, at the fix-round limit, after two
consecutive rounds without improvement, or when a fix round gains less than the profile's minimum with no blocking issue.
Restore the highest-scoring reviewed round if the last round is worse, including its scene and assets.

A stage can close `accepted_with_issues` when its rounds or stop rule are exhausted and the kept round has no unresolved
blocker owned by that stage. An unresolved owned blocker stops the workflow. A missing review or failed checkpoint leaves the
gate open. Art direction must pass before production asset sourcing begins. Export must pass Warudo validation and the final
holistic ledger gate; its round limit cannot authorize acceptance with blocking ledger items. Escalate to the user if the
final gate cannot close.

The closer records `{status, finalScore, bestRound, rounds, scores, snapshot, keptSnapshot, request, openLedgerIds}` through
`gate.py close` (atomic, one `.bak`). Prose and issue details stay in the ledger and verdicts, not in `state.json`.

Resume with the same `envName` and project: completed stages are skipped unless named in `only`. In the same Claude Code
session the workflow runtime also replays finished agents, so do not edit the workflow between a failure and its relaunch.
A direction change mid-job: run with `only` set to the stages it reopens and `change` describing it, instead of widening
a fix round.
