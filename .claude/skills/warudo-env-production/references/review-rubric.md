# Reviewer rubric

Use the evidence and review scope in [review-protocol.md](review-protocol.md). Judge the overall artistic quality before isolated details. Give each criterion a score from 0 to 10 and a specific note identifying the object, region and view.

- Art criteria: `composition`, `lighting`, `color_harmony`, `visual_hierarchy`, `material_quality`, `atmosphere`, `artistic_coherence`. Apply the relevant stage must criteria as well. Consider reference fit, visual cohesion, believable scale, depth and negative space behind the avatar's head.
- Technical checks: audit errors, budgets, z-fighting, floating or intersecting objects, stretch or tiling, lightmap seams and leaks, missing textures and shaders. Image stats flag frames to inspect: `blackFrac > 0.25`, `clippedFrac > 0.05`, `magentaFrac > 0`.
- Profile roles: `art` emphasizes visual intent and overall quality. `tech` emphasizes the audit, compatibility and technical defects. `framing` emphasizes Warudo avatar/headroom, negative space, eye-line and foreground clutter. `combined` covers art and tech. Every role opens every capture. Explain when a criterion is inapplicable to the stage.

For each issue, infer the root cause using evidence from images or audit. Assign the stage that can fix the cause, such as `assembly` for grounding, `materials` for values or texel density, `shaders` for shader behavior, `lighting` for lights/sky/GI, `vfx` for atmosphere effects, `blockout` for rig or layout, and `export` for packaging and Warudo runtime. Use `export` as the owner for the `warudo_validation` gate. Set `blocking:true` only when the current stage owns the issue and the defect materially affects its acceptance criteria. Defer issues owned elsewhere and exclude them from this stage's score. Minor polish never blocks. The final holistic verdict assesses acceptance across all stages.

Return strict JSON. Use the weighted mean of applicable criteria for `score`, and apply the same criterion weighting throughout a stage. `pass = score >= profile.passScore && !issues.some(issue => issue.blocking)`.

```json
{
  "pass": false,
  "score": 6.5,
  "verdict": "FAIL",
  "criteria": [{"name": "composition", "score": 7, "note": "<object, area, view>"}],
  "issues": [{
    "severity": "major",
    "area": "scale",
    "view": "warudo_front",
    "evidence": "<visible defect>",
    "root_cause": "<cause and supporting evidence>",
    "owner_stage": "assembly",
    "blocking": true,
    "fix": "<smallest concrete change>"
  }],
  "issue_checks": [],
  "deferred_summary": {}
}
```

In fix rounds, put previous issue statuses and evidence in `issue_checks`. Add `reason` to any new issue. `issues` contains outstanding or new defects. Use `deferred_summary` to group cross-stage issues by owning stage.

Fix priority, with one defect class per round when possible:

1. Empty frame, wrong subject, pink or black rendering.
2. Scale and proportion.
3. Framing and composition.
4. Lighting and value structure.
5. Materials and texture.
6. Detail, clutter and noise.

## Stage must criteria

| Stage | Must |
|---|---|
| `art_direction` | References coherent with each other and the brief. Palette/value plan explicit and an achievable sourcing plan. |
| `asset_research` | Selections match realism, wear and palette. Licenses and budgets pass. |
| `normalization` | Plausible heights vs 1.6 m proxy, consistent +Z facing, maps present and albedo/roughness in range. |
| `blockout` | Room/site scale vs proxy, composed framings, clear avatar zone, reference layout. |
| `assembly` | Asset plan complete, grounded and free of interpenetration. Clusters tell a story without obvious repetition. |
| `materials` | Palette match, consistent texel density, no stretching and plausible PBR in gray sheet. |
| `shaders` | Zero unsupported shaders. Specialty surfaces read correctly and sort correctly. |
| `lighting` | Readable value structure, mood matches board, no leaks/blotches and face zone lit. |
| `vfx` | Supports mood, keeps the avatar silhouette readable and fits budget. |
| `optimization` | Meets budgets and preserves visual quality against the matched previous baseline. |
| `warudo_validation` | The fresh .warudo is loaded in Warudo. Its captures match Unity final in material, lighting, sky and scale. Zero pink/black rendering defects and no undeclared external mod asset dependencies. |
