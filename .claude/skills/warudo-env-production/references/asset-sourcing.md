# Asset sourcing & cohesion

Order of preference: (1) assets already in the project that fit the art bible (search with `manage_asset search`
inside the project, copy - never move - into the mod folder), (2) one coherent collection (same Poly Haven
author/series, same Sketchfab creator pack), (3) individual Poly Haven CC0 models/textures/HDRIs, (4) Sketchfab
downloadable CC0/CC-BY, (5) procedural/custom (ProBuilder, bmesh script, Blender headless; optional sculta via `modeler:"sculta"`) for architecture,
simple furniture, trims and anything without a good match. Never AI-generated meshes.

Availability check (do this before selecting any Sketchfab asset): Sketchfab is DOWNLOADABLE only if
`SKETCHFAB_API_TOKEN` is set (`assets.py sf-get` works) or Blender MCP `get_addon_status` reports a connected
Blender with the sketchfab library enabled. Otherwise Sketchfab is search-only: use it for reference thumbnails,
but select Poly Haven, existing project assets or procedural/custom builds. Never let a selection depend on an
asset the job cannot download.

Tools
- `python -I scripts/assets.py ph-search --type models|textures|hdris --q "..." [--cat ...]` (Poly Haven, CC0,
  real-world dimensions in mm, polycount, authors). `ph-get` downloads gltf (+textures) / textures / hdri and writes
  `SOURCE.json` (ledger). Use gltf for models (normalizer reads it), `--res 1k|2k|4k` per texture budget.
- `assets.py sf-search --q "..." --max-faces N --license cc0|by` (public API, no key). Download with
  `sf-get` only if `SKETCHFAB_API_TOKEN` is set; otherwise Blender MCP `import_asset(source="sketchfab", id, target_size)`
  in the live Blender (serialized, then export selection to glb into staging and delete only the imported objects).
  If neither is available, pick the Poly Haven / procedural alternative and say so.
- Blender MCP `search_assets` (polyhaven/sketchfab/polypizza, with previews) works when Blender + addon are running.

Cohesion checks (curation + review)
- Realism level identical (photoscan vs hand-modelled vs stylized do not mix). Poly Haven models are photoreal
  scans/PBR; Sketchfab picks must match that or be rejected.
- Wear/age level consistent with the art bible (pristine vs used vs abandoned).
- Palette: dominant albedo hue/value of each asset within the art bible ranges, or fixable by a tint without
  looking painted.
- Texel density: within 0.5x-2x of style.json texelDensityPxPerM at the planned texture res.
- Geometry density: hero <= maxHeroTris, props <= maxPropTris; no 200k-tri teacups.
- Licence: CC0 / CC-BY (attribution in REPORT.md and `Assets/<env>/CREDITS.txt`). Reject NC/ND and unclear licences.
- Silhouette readability at Warudo framing distance; reject noisy micro-detail behind the avatar.

Ledger: every acquired asset gets `staging/<id>/src/SOURCE.json` (source, id, url, author, licence) and an entry
in `research/selection.json`; the export stage writes CREDITS.txt from it.
