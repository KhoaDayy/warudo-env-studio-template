# Reviewer rubric

Judge overall artistic quality before details. Score each criterion 0-10 with a note naming the object, region and view.

- Art: `composition`, `lighting`, `color_harmony`, `visual_hierarchy`, `material_quality`, `atmosphere`,
  `artistic_coherence`, plus the stage must criteria. Consider reference fit, believable scale, depth and the space behind the avatar's head (judge it against the real
  head/halo silhouette - the user's avatar head sits at about 1.07-1.37 m - not a height band).
- Tech: audit errors, budgets, z-fighting, floating or intersecting objects, stretching/tiling, lightmap seams and leaks, missing
  textures/shaders. `precheck.json` already lists objective flags (`magentaFrac > 0`, `blackFrac > 0.25`, `clippedFrac > 0.05`, missing files).
- Roles: `art` = visual intent and quality; `tech` = audit, compatibility, defects; `framing` = avatar headroom, negative space,
  eye-line, foreground clutter; `combined` = art + tech. Say when a criterion does not apply to the stage.

Each issue: infer the root cause from images or audit and set `owner_stage` to the stage that can fix it (`assembly` grounding,
`materials` values/texel density, `shaders`, `lighting` lights/sky/GI, `vfx`, `blockout` rig/layout, `export` packaging and
Warudo runtime, also for the `warudo_validation` gate). `blocking:true` only when this stage owns it and it fails its acceptance;
defer the rest and leave them out of this stage's score. Minor polish never blocks.

`score` = weighted mean of applicable criteria (same weights all stage). `pass = score >= passScore && no blocking issue`.
Fix rounds: previous issue statuses go in `issue_checks`, new issues carry `reason`, `deferred_summary` groups cross-stage issues.

Fix priority (one defect class per round when possible): 1 empty frame / wrong subject / pink or black; 2 scale and proportion;
3 framing and composition; 4 lighting and value structure; 5 materials and texture; 6 detail, clutter, noise.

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
