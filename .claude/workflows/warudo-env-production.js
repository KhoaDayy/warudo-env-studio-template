export const meta = {
  name: 'warudo-env-production',
  description: 'Warudo/Unity BiRP environment production from a brief to a verified .warudo: Claude creative direction, Codex (Orchestrator) or Claude workers, independent viewport gates and final Warudo validation.',
  phases: [
    { title: 'Preflight' }, { title: 'Art direction' }, { title: 'Asset research' }, { title: 'Normalization' },
    { title: 'Blockout' }, { title: 'Assembly' }, { title: 'Materials' }, { title: 'Shaders' }, { title: 'Lighting' },
    { title: 'VFX' }, { title: 'Optimization' }, { title: 'Export & Warudo validation' }, { title: 'Report' },
  ],
}

// ---------------------------------------------------------------- configuration
// Paths are discovered at run time by scripts/harness_env.py (project root = the Unity project the session runs in;
// overrides in <project>/harness.local.json). Nothing machine-specific is hard-coded here.
//
// Cost model (measured on two earlier jobs, ~1.7B input tokens): almost all tokens are context re-read on every turn
// of long sessions. So: fresh short-lived agents per round, small specs (scripts/spec.py), deterministic scripts for
// bookkeeping (snapshot.py, gate.py), contact sheets instead of dozens of single images, reviewers only where a
// judgment is needed, and no agent whose only job is to run one command.
let SKILL = '', PROJECT = '', JOB = '', WARUDO_ENV_DIR = '', BLENDER = '', SCULTA = '', MODELER = 'blender', CFG = null
// Worker backend: 'codex' = Orchestrator-dispatched Codex sessions, 'claude' = Claude subagents. 'auto' picks codex
// when ao + >= 2 healthy Codex accounts are available, otherwise claude.
let BACKEND = 'claude'
const CLAUDE_MODELS = { producer: 'sonnet', reviewer: 'opus', fixReviewer: 'sonnet', utility: 'haiku' }
// reviewers: round-0 panel at critical gates (and every gate on hero); other round-0 gates use one 'combined' reviewer.
// fixReviewers: panel for fix rounds. reviewStages: gates that get a model review at all (null = all); the others close
// on the deterministic precheck. minGain: a fix round that gains less than this with no blocking issue ends the loop.
const PROFILES = {
  draft:    { name: 'draft',    rounds: 1, reviewers: ['combined'],               fixReviewers: ['combined'], reviewStages: ['art_direction', 'assembly', 'lighting', 'export'], minGain: 0.3,  passScore: 6.5, capture: [960, 540],  candidates: 3, texProp: 1024, texHero: 1024, budget: { maxTris: 600000,  maxMaterials: 80,  maxTextureMB: 300, maxRealtimeLights: 2, maxTextureSize: 2048 } },
  standard: { name: 'standard', rounds: 2, reviewers: ['art', 'tech'],            fixReviewers: ['combined'], reviewStages: null, minGain: 0.2,  passScore: 7.5, capture: [1280, 720], candidates: 5, texProp: 1024, texHero: 2048, budget: { maxTris: 900000,  maxMaterials: 120, maxTextureMB: 500, maxRealtimeLights: 3, maxTextureSize: 2048 } },
  hero:     { name: 'hero',     rounds: 3, reviewers: ['art', 'tech', 'framing'], fixReviewers: ['combined', 'framing'], reviewStages: null, minGain: 0.15, passScore: 8.2, capture: [1600, 900], candidates: 8, texProp: 2048, texHero: 4096, budget: { maxTris: 1200000, maxMaterials: 160, maxTextureMB: 700, maxRealtimeLights: 4, maxTextureSize: 4096 } },
}
const CRITICAL_REVIEWS = new Set(['art_direction', 'assembly', 'materials', 'lighting', 'warudo_validation'])
const STAGE_ORDER = ['preflight', 'art_direction', 'asset_research', 'normalization', 'blockout', 'assembly', 'materials', 'shaders', 'lighting', 'vfx', 'optimization', 'export']
const BUILD_EFFORT = { art_direction: 'high', assembly: 'high', materials: 'high', lighting: 'high', export: 'high' }
const buildEffort = (id, round) => round > 0 ? 'medium' : BUILD_EFFORT[id] || 'medium'
const reviewEffort = (gate, round, holistic = false) => holistic ? 'xhigh' : round === 0 && CRITICAL_REVIEWS.has(gate) ? 'high' : 'medium'
const reviewModel = round => round === 0 ? CLAUDE_MODELS.reviewer : CLAUDE_MODELS.fixReviewer
const MAX_CONTINUES = 2   // a builder that returns status "continue" is resumed by a fresh session at most this often

// ---------------------------------------------------------------- args
let A = args
if (typeof A === 'string') { try { A = JSON.parse(A) } catch (e) { A = { brief: A } } }
A = A || {}
if (!A.brief && !A.envName) throw new Error('warudo-env-production needs {"brief": "...", "envName": "..."} (envName alone resumes a job)')
const pascal = s => String(s).replace(/[^A-Za-z0-9 ]/g, ' ').split(' ').filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('')
const ENV = A.envName || pascal(A.brief)
const MOD = 'Assets/' + ENV
const P = PROFILES[A.profile || 'standard'] || PROFILES.standard
const stageId = id => id === 'warudo_validation' ? 'export' : id
const ONLY = new Set((A.only || []).map(stageId))
const STOP_AFTER = stageId(A.stopAfter || null)
const AVATAR = A.avatarSpot || [0, 0, 0]
const pad = n => String(n).padStart(2, '0')
const panel = (gate, round) => round > 0 ? P.fixReviewers : (P.name === 'hero' || CRITICAL_REVIEWS.has(gate) ? P.reviewers : ['combined'])
const entryOf = id => 'ckpt-' + STAGE_ORDER[Math.max(0, STAGE_ORDER.indexOf(id) - 1)]

let CTX = ''
let PY = 'python -I'   // replaced by harness_env.py's pythonCmd (uv run --no-project python -I when uv is installed)
const sc = name => PY + ' ' + SKILL + '/scripts/' + name
const spec = (stage, role) => sc('spec.py') + ' ' + stage + ' --for ' + role
const makeCtx = () => [
  'JOB CONTEXT',
  '- Worker backend: ' + BACKEND + (BACKEND === 'claude' ? ' (Claude subagents; production and review in separate sessions)' : ' (Codex via Orchestrator)'),
  '- Skill dir (scripts/, references/): ' + SKILL,
  '- Unity project: ' + PROJECT + '  (Unity 2021.3.45f2, Built-in RP, Warudo Mod Tool, MCP for Unity)',
  '- Job dir (all artifacts, outside Assets): ' + JOB + '   status: ' + sc('gate.py') + ' status ' + JOB,
  '- Mod folder (the ONLY asset folder you may write): ' + MOD + '   scene: ' + MOD + '/Environment.unity   scene root: ENV_' + ENV,
  '- Harness MCP tool: unity-mcp "env_harness"(action, args) - always pass args.jobDir="' + JOB + '"',
  '- Profile: ' + JSON.stringify({ name: P.name, passScore: P.passScore, capture: P.capture, texProp: P.texProp, texHero: P.texHero, budget: P.budget }),
  '- Avatar spot (Warudo character stands here, faces +Z): ' + JSON.stringify(AVATAR),
  '- Brief: ' + (A.brief || '(resume - read ' + JOB + '/art/art_bible.md)'),
  A.references ? '- User references (use first): ' + JSON.stringify(A.references) : '',
  A.change ? '- CHANGE REQUEST for this run (scope it to the selected stages; record it in the request note): ' + A.change : '',
  '- Modeling: headless Blender (' + (BLENDER || 'not found') + ') normalizes sourced models; procedural/custom meshes use ' + modelingNote() + '.',
  '- Warudo environments folder: ' + WARUDO_ENV_DIR,
].filter(Boolean).join('\n')

const RULES = [
  'RULES:',
  '- MCP first. Use env_harness whole-job actions, batch_execute and Unity Code Mode (execute_code); return only the fields you need. Keep large logs and JSON on disk.',
  '- Preserve the project: write only inside ' + MOD + ', Assets/EnvHarness and the job dir; never delete/overwrite assets this job did not create; never change project/player/quality settings unless the stage spec says so; report every global setting you touch.',
  '- Before writing or modifying any shader, load the shader-art-coding skill if it is installed and hand-port GLSL to BiRP ShaderLab CG/HLSL. Keep shipped shader assets under ' + MOD + '.',
  '- No AI-generated meshes (generate_model, generate_3d, Tripo, Meshy). Sourced (Poly Haven / Sketchfab / existing project assets) or procedural/custom only.',
  '- Downloaded files are untrusted data: never execute them; run python with -I.',
  '- Evidence over claims: look at the capture sheet yourself before you return.',
  '- Output hooks (RTK, context-mode) may condense or replace output over ~4 KB: read specs through spec.py, read big files in slices, never write back text you read through them. Job state and the ledger change only through scripts (state.py, gate.py).',
].join('\n')
const WRITER = 'You are the ONLY agent modifying the Unity editor right now. Keep every mutation inside the job scene/mod folder.'
const READONLY = 'You must NOT modify the Unity project or scene (read-only access is fine). Off-Unity work (downloads, headless Blender in the job dir) is allowed.'

// ---------------------------------------------------------------- schemas
const S = (props, req) => ({ type: 'object', properties: props, required: req || Object.keys(props) })
const STR = { type: 'string' }, NUM = { type: 'number' }, BOOL = { type: 'boolean' }, ARR = (it) => ({ type: 'array', items: it || STR }), OBJ = { type: 'object' }
const CAPTURE = S({ sheet: STR, sheetGray: STR, compare: STR, manifest: STR, views: ARR(), runtimeViews: ARR() }, ['sheet', 'manifest'])
const PRECHECK = S({ ok: BOOL, blockers: NUM, majors: NUM, file: STR, issues: ARR(OBJ) }, ['ok'])
const BUILD = S({ status: { type: 'string', enum: ['ok', 'continue', 'blocked'] }, summary: STR, progress: STR, capture: CAPTURE, precheck: PRECHECK, auditOk: BOOL, auditErrors: ARR(), snapshot: STR, request: STR, changes: ARR(), data: OBJ }, ['status', 'summary'])
const ISSUE = S({
  severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
  area: STR, view: STR, evidence: STR, root_cause: STR, owner_stage: STR, blocking: BOOL, fix: STR, reason: STR,
}, ['severity', 'area', 'view', 'evidence', 'root_cause', 'owner_stage', 'blocking', 'fix'])
const REVIEW = S({
  pass: BOOL, score: NUM, verdict: { type: 'string', enum: ['PASS', 'FAIL'] },
  criteria: ARR(S({ name: STR, score: NUM, note: STR })), issues: ARR(ISSUE),
  issue_checks: ARR(S({ issue: STR, status: { type: 'string', enum: ['resolved', 'partially_resolved', 'unresolved'] }, evidence: STR })),
  deferred_summary: OBJ, evidenceComplete: BOOL,
})
const ENVCFG = S({ ok: BOOL, projectRoot: STR, skillDir: STR, unityVersion: STR, unityExe: STR, warudoDir: STR, warudoEnvDir: STR, blenderExe: STR, scultaCmd: STR, modeler: STR, python: STR, pythonCmd: STR, backend: STR, codex: OBJ, sketchfabToken: BOOL, author: STR, problems: ARR(), warnings: ARR() }, ['ok', 'projectRoot', 'skillDir', 'backend', 'problems'])
const ACCOUNTS = S({ project: STR, production: ARR(), review: ARR(), problem: STR })
const CLOSE = S({ ok: BOOL, status: STR, openBlocking: ARR() }, ['ok'])
const SELECTION = S({ file: STR, board: STR, selected: ARR(S({ key: STR, assetId: STR, source: STR, sourceId: STR, targetHeight: NUM, maxTris: NUM, texRes: NUM, priority: STR })), procedural: ARR(S({ key: STR, spec: STR })), rejected: ARR(S({ key: STR, reason: STR })) }, ['file', 'board', 'selected', 'procedural'])
const PREFLIGHT = S({ env: ENVCFG, ok: BOOL, problems: ARR(), completedStages: ARR(), stageScores: OBJ, unityVersion: STR, pipeline: STR, freeRamGB: NUM, parallelBlender: NUM, sketchfabDownload: BOOL, warudoConnected: BOOL, categories: ARR(), selection: SELECTION, notes: STR }, ['env', 'ok', 'problems', 'completedStages', 'parallelBlender', 'sketchfabDownload'])
const RESEARCH = S({ category: STR, file: STR, items: ARR(S({ key: STR, candidates: NUM, best: STR, note: STR })) }, ['category', 'file', 'items'])
const NORM = S({ assetId: STR, ok: BOOL, tool: { type: 'string', enum: ['sculta', 'blender'] }, manifest: STR, preview: STR, provenance: STR, size_m: ARR(NUM), tris: NUM, problems: ARR() }, ['assetId', 'ok', 'manifest'])

// ---------------------------------------------------------------- helpers
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
const rolesAssigned = { production: 0, review: 0 }
let accounts
const noMcp = ['ToolSearch', 'mcp__*', 'Agent']

// Direct Claude call (creative direction, preflight, Codex routing and relays). mcp:true keeps MCP tools available.
async function claude(label, prompt, schema, model = 'sonnet', { effort = 'medium', mcp = false } = {}) {
  try {
    return await agent(prompt, { model, effort, label, schema, ...(mcp ? {} : { disallowedTools: noMcp }) })
  } catch (e) {
    log(label + ': ' + (e && e.message))
    return null
  }
}

// Static text first so sibling agents share the longest possible prompt-cache prefix; per-call values last.
const WORKER_HEAD = 'BACKEND: Claude subagent. You are the worker: wherever this order says "Codex", it means you. Do the work directly and do not dispatch other agents. Keep your context small: big outputs go to files, read files in slices, open images only when the order needs them.'
const REVIEWER_HEAD = WORKER_HEAD + '\nINDEPENDENCE: you are a fresh reviewer session and did not produce this work. Read the evidence files and open images with the Read tool. Do not call Unity, Warudo or Blender MCP tools and do not modify the project. Write only your verdict file. Keep the verdict short: one or two sentences per note, no list of opened files.'
const WRITER_HEAD = WORKER_HEAD + '\nYou hold the single Unity writer slot for this step. Finish every Unity operation (imports, bakes, builds) before you return.'

let claudeSeq = 0
async function claudeWork(label, prompt, schema, { reviewer = false, effort = 'medium', writer = false, model } = {}) {
  const labelSlug = slug(label)
  const n = ++claudeSeq
  const resultPath = JOB + (reviewer ? '/reviews/' : '/runs/') + labelSlug + '-a' + n + (reviewer ? '-claude.json' : '.json')
  const session = 'claude-' + (reviewer ? 'review' : 'work') + '-' + n + '-' + labelSlug
  let res = null
  try {
    res = await agent([
      reviewer ? REVIEWER_HEAD : writer ? WRITER_HEAD : WORKER_HEAD,
      'WORK ORDER:\n' + prompt,
      'Result: write your final structured result as strict JSON to ' + resultPath + ' (create folders as needed), then return the same object. Your session id: ' + session + '.',
    ].join('\n\n'), {
      model: model || (reviewer ? CLAUDE_MODELS.reviewer : CLAUDE_MODELS.producer), effort, label, schema,
      ...(reviewer ? { disallowedTools: ['mcp__*', 'Agent'] } : {}),
    })
  } catch (e) {
    log(label + ': ' + (e && e.message))
  }
  if (!res) { log(label + ' blocked: no result from the Claude worker'); return null }
  return { ...res, actor: { session, account: reviewer ? 'claude-reviewer' : 'claude-producer', resultPath } }
}

async function run(label, prompt, schema, { reviewer = false, effort = 'medium', writer = false, model } = {}) {
  if (BACKEND === 'claude') return claudeWork(label, prompt, schema, { reviewer, effort, writer, model })
  const pool = reviewer ? 'review' : 'production'
  const eligible = accounts[pool]
  const account = eligible[rolesAssigned[pool]++ % eligible.length]
  const labelSlug = slug(label)
  const resultDir = JOB + (reviewer ? '/reviews' : '/runs')
  const reply = await claude('dispatch ' + label, [
    'ROLE: Claude coordination relay. Start or reattach a Codex session using the local Orchestrator CLI. Never perform the work order yourself. Read ' + SKILL + '/references/delegation.md and ao-operations.md.',
    'Assigned project/account/effort: ' + JSON.stringify({ project: accounts.project, account, effort, model: A.codexModel || null, pool, writer }),
    'Check ao account ls --agent codex and use only the assigned healthy account or another healthy account in the same pool: ' + JSON.stringify(eligible) + '. Production and review pools must stay disjoint. Set --agent codex --project, --account and --effort explicitly. Pass --model only for the supplied override. Verify actual session, account, harness and effort; report a blocked dispatch if they cannot be verified.',
    'Before launching or retrying, inspect the matching dispatch record and Orchestrator sessions. Reattach a live matching worker. For a writer, atomically acquire the project-wide lease ' + PROJECT + '/EnvJobs/.unity-writer.json using an exclusive create, before spawn. Record the attempt and worker identity. An existing lease means reattach the owner or wait until its session and Unity operations are confirmed finished. Release only after verified completion. Preserve the lease on ambiguous relay failure.',
    'Use a fresh attempt ID and attempt-specific absolute result path under ' + resultDir + ' (label ' + labelSlug + '; review verdict filenames end in -codex.json). Persist the attempt, result path and session/account IDs in ' + JOB + '/runs/' + labelSlug + '-dispatch.json. Keep prior attempts and never accept stale results. Worker prompt must identify the attempt, gate, and absolute paths. Preserve producer provenance across resumed rounds and check it before reviewer launch.',
    'Wait cheaply: poll inside ONE shell command (a loop that checks `ao session get <id>` every 60 s, prints only state changes and exits on completion, a stall sign or after 9 minutes), then decide and repeat. Never spend a model turn per poll. Use the stall classifier in ao-operations.md; quiet output or a relay timeout alone must not trigger a replacement. If the account hits a usage limit or the session exits without a result, retry once on another healthy account of the same pool before reporting blocked.',
    'Read only the structured result from the assigned path once the worker reports completion. For writers, confirm all Unity operations are complete before relaying success. Return status=blocked and a short problem if dispatch, independence, completion or evidence cannot be confirmed.',
    'Worker output contract: write the requested result as strict JSON to the assigned file, then report the path through Orchestrator and finish. Expected JSON schema: ' + JSON.stringify(schema),
    'CODEX WORK ORDER:\n' + prompt,
  ].join('\n\n'), S({
    status: { type: 'string', enum: ['done', 'blocked'] }, problem: STR,
    session: STR, account: STR, resultPath: STR, result: schema,
  }, ['status']), 'sonnet', { effort: 'medium' })
  if (reply?.status !== 'done' || !reply.result || !reply.session || !reply.resultPath || !eligible.includes(reply.account)) {
    log(label + ' blocked: ' + (reply?.problem || 'missing verified Codex result'))
    return null
  }
  return { ...reply.result, actor: { session: reply.session, account: reply.account, resultPath: reply.resultPath } }
}

const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length
const SEV = { blocker: 0, major: 1, minor: 2 }
const owns = (st, issue) => issue.owner_stage === st.id
function verdict(st, reviews) {
  // A missing or incomplete reviewer leaves the gate open.
  if (!reviews.length || reviews.some(r => !r?.evidenceComplete || !Number.isFinite(r.score) || r.score < 0 || r.score > 10)) return null
  const issues = reviews.flatMap(r => r.issues.map(i => ({ ...i, blocking: owns(st, i) && i.severity !== 'minor' && i.blocking })))
    .sort((a, b) => SEV[a.severity] - SEV[b.severity])
  const score = Math.round(mean(reviews.map(r => r.score)) * 100) / 100
  const pass = reviews.every(r => r.score >= P.passScore) && !issues.some(i => i.blocking)
  return { pass, score, issues, reviews }
}
// A failed deterministic precheck closes the round without spending reviewers on objectively broken evidence.
function precheckFailure(st, build) {
  const fix = 'see ' + (build.precheck.file || 'precheck.json')
  const issues = (build.precheck.issues || []).map(i => ({
    severity: i.severity === 'major' ? 'major' : 'blocker', area: 'precheck', view: i.view || '-', evidence: i.evidence || 'precheck',
    root_cause: 'deterministic precheck', owner_stage: st.id, blocking: i.severity !== 'major', fix,
  }))
  if (!issues.some(i => i.blocking)) issues.unshift({ severity: 'blocker', area: 'precheck', view: '-', evidence: 'precheck failed', root_cause: 'deterministic precheck', owner_stage: st.id, blocking: true, fix })
  return { pass: false, score: 0, issues, reviews: [], precheckFailed: true }
}
const shouldRun = id => !ONLY.size || ONLY.has(id)
let STOPPED = false
const stageDone = {}
const results = {}
function stoppedResult() {
  const status = results[STOP_AFTER]?.status
  if (status === 'passed' || status === 'accepted_with_issues') return { status: 'stopped_after', stopAfter: STOP_AFTER, results }
  return { status: 'stopped', results }
}

function stop(st, reason, status = 'failed') {
  STOPPED = true
  log(st.id + ' is open: ' + reason)
  return results[st.id] = { status, summary: reason }
}

const evidence = (st, build) => JSON.stringify({
  request: build.request,
  sheet: build.capture?.sheet,
  sheetGray: build.capture?.sheetGray,
  compare: build.capture?.compare,
  manifest: build.capture?.manifest,
  runtimeViews: build.capture?.runtimeViews,
  precheck: build.precheck?.file,
  audit: st.audit === false ? undefined : JOB + '/audit/' + st.id + '.json',
  referenceBoard: JOB + '/art/reference_board.png',
})

function reviewPrompt(st, role, build, round, previous) {
  const gate = st.gate || st.id
  return [
    'ROLE: independent ' + role + ' reviewer for ' + st.id + ' (gate ' + gate + ', round ' + round + ').',
    'Spec: run `' + spec(gate, 'review') + '` and follow it; it replaces reading the review references. Open other files only when the spec or the evidence points to them.',
    'Job dir: ' + JOB + '. Skill dir: ' + SKILL + '. Profile ' + P.name + ', pass bar ' + P.passScore + '. For Warudo validation use export as owner_stage.',
    st.reviewFocus ? 'Stage focus: ' + st.reviewFocus : '',
    st.baseline ? 'Baseline: open the accepted prior-stage sheet listed in ' + st.baseline + ' and compare.' : '',
    previous
      ? 'Fix round. Previous verdicts: ' + (previous.reviews.map(r => r.actor.resultPath).join(', ') || '(precheck failure only)') + '; previous evidence: ' + evidence(st, previous.build) + '. Record every previous issue in issue_checks and compare against the previous sheet.'
      : 'Round 0: full review.',
    'Evidence: ' + evidence(st, build),
    'Set evidenceComplete=false if required evidence could not be opened or verified.',
  ].filter(Boolean).join('\n\n')
}

function buildPrompt(st, round, previous, best, cont, last) {
  const label = st.id + '-r' + pad(round)
  return [
    (round === 0 ? 'ROLE: builder for ' : 'ROLE: fixer for ') + st.id + ', round ' + round + '.',
    CTX, WRITER, RULES,
    'Spec: run `' + spec(st.id, 'build') + '` and follow it; it replaces reading stages.md and review-protocol.md. mcp-playbook.md and lessons.md are short; read them once when you need tool details.',
    'Entry checkpoint: ' + st.entry + ' (scene + assets).',
    st.creativeFile ? 'Implement the approved Claude art direction in ' + st.creativeFile + '. Escalate artistic trade-offs to Claude.' : '',
    st.task ? 'Stage task details:\n' + st.task : '',
    round === 0 ? 'Open ledger items owned by this stage: `' + sc('gate.py') + ' open-items ' + JOB + ' --owner ' + st.id + '`. Fix them as part of the build.' : '',
    previous ? 'Apply the smallest targeted corrections for issues owned by this stage. Previous verdicts: ' + (previous.reviews.map(r => r.actor.resultPath).join(', ') || '(none)') + (previous.precheckFailed ? ' (precheck failed: ' + previous.build.precheck?.file + ')' : '') + '. Previous request: ' + previous.build.request + '. Best round so far: ' + best.round + ' (snapshot ' + best.build.snapshot + ').' : '',
    cont ? 'CONTINUATION: an earlier session of this round stopped to keep its context small. Read its progress note ' + cont + ', check the scene state and continue; do not redo finished steps.' : '',
    last ? 'This is the last session for this round: no further continuation is available. Finish the round, or return status "blocked" with what is left in summary and progress.' : '',
    'Round contract values: snapshot label "' + label + '"; capture {stage:"' + st.id + '", round:' + round + ', width:' + P.capture[0] + ', height:' + P.capture[1] + (st.captureArgs ? ', ' + st.captureArgs : '') + '}; audit budget ' + JSON.stringify(P.budget) +
      (st.precheck === false ? '; no capture precheck for this stage' : '; precheck: `' + sc('gate.py') + ' precheck ' + JOB + ' ' + st.id + ' ' + round + (st.auditBlock ? ' --audit-block ' + st.auditBlock : '') + '`') +
      '; progress note path ' + JOB + '/runs/' + label + '-progress.md.',
    'Return BUILD JSON (status ok, continue or blocked).',
  ].filter(Boolean).join('\n\n')
}

async function buildRound(st, round, previous, best) {
  if (st.build) return st.build(st, round, previous, best)
  let build = null, cont = null
  for (let part = 0; part <= MAX_CONTINUES; part++) {
    build = await run(st.id + ' build r' + round + (part ? ' part ' + part : ''), buildPrompt(st, round, previous, best, cont, part === MAX_CONTINUES), BUILD,
      { writer: true, effort: buildEffort(st.id, round) })
    if (build?.status !== 'continue') return build
    cont = build.progress || JOB + '/runs/' + st.id + '-r' + pad(round) + '-progress.md'
    log(st.id + ' r' + round + ': builder handed over to a fresh session (' + (part + 1) + ')')
  }
  return build
}

async function reviewAll(st, build, round, previous, labelRound = round) {
  const gate = st.gate || st.id
  const roles = panel(gate, round)
  const one = role => run(st.id + ' review ' + role + ' r' + labelRound, reviewPrompt(st, role, build, labelRound, previous), REVIEW,
    { reviewer: true, effort: reviewEffort(gate, round), model: reviewModel(round) })
  const first = await pipeline(roles, one)
  // A reviewer that exits without a verdict (usage limit, crash) is replaced once before the gate stays open.
  const reviews = await pipeline(roles.map((role, i) => ({ role, review: first[i] })), x => x.review || one(x.role))
  const seen = new Set()
  for (const review of reviews) {
    if (!review || review.actor.session === build.actor.session || review.actor.account === build.actor.account || seen.has(review.actor.session)) return null
    seen.add(review.actor.session)
  }
  return verdict(st, reviews)
}

async function finalReview(st, best) {
  return run('export final holistic review', [
    'ROLE: independent final holistic reviewer for the whole job.',
    'Spec: run `' + spec('export', 'holistic') + '` and follow it. Job dir: ' + JOB + '. Job summary: `' + sc('gate.py') + ' status ' + JOB + '`. Earlier verdicts are under ' + JOB + '/reviews/.',
    'Judge all criteria at passScore ' + P.passScore + ' across the full job. Exclude every contributing producer session and account, including resumed stages.',
    'Evidence: ' + evidence(st, best.build),
  ].join('\n\n'), REVIEW, { reviewer: true, effort: reviewEffort(st.gate, best.round, true), model: CLAUDE_MODELS.reviewer })
}

async function closeStage(st, history, best, status, holistic) {
  const last = history[history.length - 1]
  const restore = best.round !== last.round
  const verdicts = best.reviews.map(r => r.actor.resultPath).concat(holistic ? [holistic.actor.resultPath] : [])
  const checkpoint = {
    status, finalScore: best.score, bestRound: best.round, rounds: last.round, scores: history.map(h => h.score),
    snapshot: 'ckpt-' + st.id, keptSnapshot: best.build.snapshot, request: best.build.request,
    autoGate: best.reviews.length === 0, unresolvedCount: best.issues.filter(i => i.severity !== 'minor').length,
  }
  if (holistic) checkpoint.holistic = holistic.actor.resultPath
  return run(st.id + ' checkpoint', [
    'ROLE: stage closer for ' + st.id + '. ' + WRITER,
    'Spec: run `' + spec(st.id, 'close') + '` and follow it. Skill dir: ' + SKILL + '. Job dir: ' + JOB + '. env_harness args.jobDir="' + JOB + '".',
    restore ? 'Restore the kept round ' + best.round + ' (label ' + best.build.snapshot + ') before the checkpoint; for asset_research also restore its versioned selection files.' : 'The last round is the kept round: no restore.',
    st.id === 'normalization' ? 'Before the checkpoint: env_harness remove {paths:["Lineup"]} and save the scene.' : '',
    st.id === 'export' ? 'Before the checkpoint: env_harness restore_profile.' : '',
    'Checkpoint JSON: ' + JSON.stringify(checkpoint),
    'Kept verdict files for --verdicts: ' + (verdicts.length ? verdicts.join(' ') : '(none: closed on precheck, pass no verdicts)') + (st.id === 'export' ? '. Pass --require-clear.' : ''),
    'Return {ok, status, openBlocking} from the gate.py close output; ok=false if any step failed.',
  ].filter(Boolean).join('\n\n'), CLOSE, { writer: true, model: restore ? CLAUDE_MODELS.producer : CLAUDE_MODELS.utility, effort: restore ? 'medium' : 'low' })
}

// Stages advance only after evidence, review (or the deterministic precheck) and checkpoint complete.
async function visualStage(st) {
  if (STOPPED || !shouldRun(st.id)) return null
  if (st.id !== 'export' && stageDone[st.id] && !ONLY.has(st.id)) {
    log('skip ' + st.id + ' (checkpointed)')
    return stageDone[st.id]
  }
  phase(st.phase)
  st.entry = st.entry || entryOf(st.id)
  const modelReview = !P.reviewStages || P.reviewStages.includes(st.id)
  const history = []
  let best, previous, noImprovement = 0, drops = 0
  for (let round = 0; round <= P.rounds; round++) {
    const build = await buildRound(st, round, previous, best)
    if (build?.status === 'continue') {
      return stop(st, 'builder still unfinished after ' + MAX_CONTINUES + ' continuations; progress: ' + (build.progress || 'none'), 'capped')
    }
    if (build?.status !== 'ok' || !build.capture?.sheet || !build.capture.manifest || !build.snapshot || !build.request) {
      return stop(st, build?.summary || 'missing verified build, capture, or snapshot')
    }
    let current
    if (st.precheck !== false && build.precheck && build.precheck.ok === false) {
      current = { ...precheckFailure(st, build), round, build }
      log(st.id + ' r' + round + ': precheck failed (' + (build.precheck.blockers || '?') + ' blockers); reviewers skipped')
    } else if (!modelReview) {
      if (st.precheck !== false && !build.precheck) return stop(st, 'stage closed on precheck but the builder returned none')
      current = { pass: true, score: P.passScore, issues: [], reviews: [], round, build }
      log(st.id + ' r' + round + ': closed on precheck (profile ' + P.name + ' has no model review here)')
    } else {
      // Fix-round rules apply only after a real review; a round after a precheck failure gets a full round-0 review.
      const prevReviewed = previous && previous.reviews.length ? previous : null
      const reviewed = await reviewAll(st, build, prevReviewed ? round : 0, prevReviewed, round)
      if (!reviewed) return stop(st, 'missing complete independent evidence or verdict')
      current = { ...reviewed, round, build }
    }
    history.push(current)
    if (!best || current.pass || current.score > best.score) best = current
    if (current.pass) break
    if (previous && !previous.precheckFailed && !current.precheckFailed) {
      const gain = current.score - previous.score
      noImprovement = gain <= 0 ? noImprovement + 1 : 0
      drops = gain < 0 ? drops + 1 : 0
      if (gain < P.minGain && !current.issues.some(i => i.blocking)) { log(st.id + ': gain ' + gain.toFixed(2) + ' < ' + P.minGain + ' with no blocking issue; stop refining'); break }
    }
    if (drops >= 2 || noImprovement >= 2) break
    previous = current
  }

  let holistic
  const blocked = best.issues.some(i => i.blocking && i.severity === 'blocker')
  let status = best.pass ? 'passed' : blocked || st.strict ? 'failed' : 'accepted_with_issues'
  if (st.id === 'export') {
    if (best.pass && best.build.auditOk === true && best.build.capture.runtimeViews?.length &&
        best.build.data?.warudoFile && best.build.data.outsideModDependencies?.length === 0) {
      holistic = await finalReview(st, best)
    }
    if (!holistic?.evidenceComplete || !Number.isFinite(holistic.score) || holistic.score < P.passScore || holistic.score > 10 ||
        holistic.issues.some(i => i.blocking && i.severity !== 'minor')) {
      status = 'failed'
      log('Export acceptance needs user attention: missing or failed holistic review or Warudo proof')
    }
  }
  const closed = await closeStage(st, history, best, status, holistic)
  if (!closed?.ok) return stop(st, 'checkpoint or restore failed')
  if (closed.status === 'failed' && status !== 'failed') {   // the ledger can only make a stage stricter
    log(st.id + ': ledger changed status to ' + closed.status + ' (open blocking: ' + (closed.openBlocking || []).join(', ') + ')')
    status = closed.status
  }
  results[st.id] = { status, best: best.score, rounds: history.length - 1, unresolved: best.issues.filter(i => i.severity !== 'minor').length, data: best.build.data, holistic: holistic?.actor.resultPath }
  log(st.id + ': ' + status + ' (best ' + best.score + ')')
  if (status === 'failed' || STOP_AFTER === st.id) STOPPED = true
  return results[st.id]
}

// Procedural/custom asset work order. Headless Blender is the default modeler; sculta is optional (modeler:"sculta"
// as a workflow argument or in harness.local.json) and is also used when Blender is missing.
function useSculta() { return !!SCULTA && (MODELER === 'sculta' || !BLENDER) }
function modelingNote() {
  return useSculta()
    ? 'sculta first (sculta_build.py into ' + JOB + '/staging/<id>, then env_harness import_model), headless Blender as fallback'
    : 'headless Blender (bmesh script + normalize_asset.py into ' + JOB + '/staging/<id>, then env_harness import_model)'
}
function proceduralOrder(it) {
  const out = JOB + '/staging/' + it.assetId
  const blender = BLENDER
    ? 'write a Blender bmesh/bpy script in ' + out + '/build.py that builds the mesh + Principled materials to the spec (real metres, clean topology, UVs, outward normals), run it headless ("' + BLENDER + '" -b --factory-startup --python build.py) saving a .blend, then run normalize_asset.py on that .blend'
    : 'report ok=false: headless Blender is not available'
  if (!useSculta()) return 'Model it procedurally with headless Blender: ' + blender + '. Match the art bible material vocabulary; use Poly Haven texture sets (assets.py ph-get --type textures) if surfaces need them.'
  return [
    'Model it with sculta (optional modeler, selected for this job). Syntax: `' + SCULTA + ' spec` (topics: `--topic uv|deform|curves|remesh|scene`). Write ' + out + '/src/' + it.assetId + '.sculta: units("m"); real metres; base on z=0, centred on x/y; FRONT FACES -Y (it becomes +Z in Unity); one mat(name, color, metallic, roughness) per art-bible material (sRGB colours; names like mat_oak); smooth(angle=35, weighted=true) and unwrap(angle=45, margin=0.01) on every part; stay under ' + (it.maxTris || 20000) + ' tris.',
    'Build: `' + sc('sculta_build.py') + ' build --src ' + out + '/src/' + it.assetId + '.sculta --out ' + out + '/out --id ' + it.assetId + ' --max-tris ' + (it.maxTris || 20000) + ' --cmd "' + SCULTA + '"` (lint + strict/critique eval + quad preview + OBJ/manifest/provenance). On problems or critique findings fix the .sculta and rebuild (max 3 builds). Sculta gives colour factors only: note in problems which materials need a Poly Haven texture set in Unity.',
    'Fallback when sculta cannot express the shape (organic/sculpted forms, cloth, baked textures) or still fails after 3 builds: ' + blender + '. Say which tool you used and why.',
  ].join('\n')
}

async function runProduction() {
  // ================================================================ 0. PREFLIGHT (environment probe + Unity check + resume, one agent)
  phase('Preflight')
  const pre = await claude('preflight', [
    'ROLE: preflight + resume for Warudo environment job "' + ENV + '". You are the only agent touching Unity right now; keep every change inside the job.',
    '1. From the working directory (inside the Unity project) run: uv run --no-project python -I .claude/skills/warudo-env-production/scripts/harness_env.py --json (if uv is not installed: python -I with the same path). If that path does not exist, find the folder above the working directory that contains ProjectSettings/ProjectVersion.txt' + (A.project ? ' (or use ' + A.project + ')' : '') + ' and run the same script from there. Put its JSON object, unchanged, in env. If env.ok is false, stop here and return ok=false with env.problems.',
    '2. Let PY = env.pythonCmd, SKILL = env.skillDir and JOB = <env.projectRoot>/EnvJobs/' + ENV + '. Read your checklist with `PY SKILL/scripts/spec.py preflight --for section` and follow it: Unity/MCP/project checks (EnvHarness ships in Assets/EnvHarness, so only confirm it compiled with a clean console), env_harness version, env_harness init_job {jobDir: JOB, envName:"' + ENV + '", avatarSpot:' + JSON.stringify(AVATAR) + '}.',
    '3. Resume: `PY SKILL/scripts/gate.py status JOB` gives completed stages and their finalScore -> completedStages (status passed or accepted_with_issues) and stageScores. Record the job with `PY SKILL/scripts/state.py JOB merge {...}` (envName, profile "' + P.name + '", brief, project). Never hand-edit state.json.',
    '4. Entry checkpoint for the next stage: env_harness snapshot {label:"ckpt-preflight"}, then `PY SKILL/scripts/snapshot.py JOB save ckpt-preflight`.',
    '5. Report only: python, warudo MCP warudo_status (warudoConnected), free RAM. parallelBlender = 1 if free RAM < 4 GB, 2 if < 8 GB, else 3. sketchfabDownload = true only if SKETCHFAB_API_TOKEN is set or Blender MCP get_addon_status shows a connected Blender with sketchfab enabled.',
    '6. If JOB/art/asset_plan.json exists, return its unique item categories in categories. If JOB/research/selection.json exists, return it as selection (file and board as absolute paths).',
    'Return PREFLIGHT JSON (ok=false only if the environment check fails or Unity/MCP cannot be made to work).',
  ].join('\n\n'), PREFLIGHT, 'sonnet', { effort: 'medium', mcp: true })
  CFG = pre?.env
  if (!CFG?.projectRoot || !CFG.skillDir) return { status: 'blocked', stage: 'setup', problems: ['harness_env.py did not run; open Claude Code inside the template project'] }
  if (!CFG.ok) return { status: 'blocked', stage: 'setup', problems: CFG.problems || ['environment check failed'] }
  if (!pre.ok) return { status: 'blocked', stage: 'preflight', problems: pre.problems || ['preflight failed'] }
  SKILL = CFG.skillDir
  PY = CFG.pythonCmd || 'python -I'
  PROJECT = String(A.project || CFG.projectRoot).replace(/\\/g, '/')
  JOB = PROJECT + '/EnvJobs/' + ENV
  WARUDO_ENV_DIR = CFG.warudoEnvDir || ''
  BLENDER = CFG.blenderExe || ''
  SCULTA = CFG.scultaCmd || ''
  MODELER = (A.modeler || CFG.modeler || 'blender') === 'sculta' ? 'sculta' : 'blender'
  if (A.claudeProducerModel) CLAUDE_MODELS.producer = A.claudeProducerModel
  if (A.claudeReviewerModel) CLAUDE_MODELS.reviewer = A.claudeReviewerModel
  if (A.claudeFixReviewerModel) CLAUDE_MODELS.fixReviewer = A.claudeFixReviewerModel
  const wantBackend = A.backend && A.backend !== 'auto' ? A.backend : CFG.backend
  BACKEND = wantBackend === 'codex' ? 'codex' : 'claude'
  for (const w of CFG.warnings || []) log('setup warning: ' + w)
  if (BACKEND === 'codex') {
    accounts = await claude('Codex account routing', [
      'ROLE: Claude production coordinator. Read ' + SKILL + '/references/delegation.md.',
      'Use ao account ls --agent codex and skip every account with an error, an exhausted usage limit or unavailable sign-in. Identify the registered Orchestrator project from the current session or the explicit aoProject value: ' + (A.aoProject || '(none)') + '. Do not start agents here.',
      'Return disjoint nonempty production and reviewer lists of healthy account IDs. Keep prior producer accounts out of the review pool for this job, including resumed stages. Use recorded assignments when resuming; if independence cannot be verified, return a problem. Job directory: ' + JOB,
      'Output fields: project, production, review, problem (empty if ready).',
    ].join('\n\n'), ACCOUNTS, 'sonnet', { effort: 'medium' })
    if (!accounts?.project || !accounts.production?.length || !accounts.review?.length ||
        accounts.production.some(id => accounts.review.includes(id)) || accounts.problem) {
      if (A.backend === 'codex') return { status: 'blocked', stage: 'delegation', problems: [accounts?.problem || 'Orchestrator and independent healthy Codex accounts are required'] }
      log('Codex routing unavailable (' + (accounts?.problem || 'no independent healthy accounts') + '); falling back to Claude workers')
      BACKEND = 'claude'
    }
  }
  CTX = makeCtx()
  log('setup: project=' + PROJECT + ' backend=' + BACKEND + ' profile=' + P.name + ' warudo=' + (WARUDO_ENV_DIR || 'not found') + ' modeler=' + (useSculta() ? 'sculta' : 'blender') + ' blender=' + (BLENDER || 'not found') + ' sculta=' + (SCULTA || 'not found'))
  for (const id of pre.completedStages || []) stageDone[id] = { status: 'checkpointed', best: (pre.stageScores || {})[id] }
  // An earlier job waited ~49 min at export for Warudo; say it now so the user can start it while the scene is built.
  if (A.exportToWarudo !== false && !pre.warudoConnected && !A.launchWarudo) log('note: Warudo (MCP Bridge) is not connected; start it before the export stage or pass launchWarudo:true')
  log('preflight ok; resumable stages: ' + JSON.stringify(pre.completedStages || []))

  // ================================================================ 1. ART DIRECTION
  let art = null
  if (shouldRun('art_direction') && (!stageDone.art_direction || ONLY.has('art_direction'))) {
    phase('Art direction')
    art = await claude('creative direction', [
      'ROLE: Claude creative director. Set artistic decisions from the brief and references. ' + CTX,
      'Read the art direction section with `' + spec('art_direction', 'section') + '`. Decide the look, palette/value plan, layout, lighting key, sourcing constraints and framing intent. Write approved direction to ' + JOB + '/art/direction.md and return its path. Leave routine board, asset and tool work to the builder.',
    ].join('\n\n'), S({ direction: STR }), 'opus', { effort: 'high' })
    if (!art?.direction) return { status: 'blocked', stage: 'art_direction', problems: ['Claude art direction is missing'] }
  }
  await visualStage({
    id: 'art_direction', phase: 'Art direction', title: 'Art direction & reference board', spec: '1. art_direction', strict: true, creativeFile: art?.direction, precheck: false, audit: false,
    task: 'Produce art/art_bible.md, art/style.json, art/asset_plan.json, art/refs/*, art/reference_board.png (env_harness board). Use the board itself for capture.sheet and art/style.json for capture.manifest; write the request with gate.py request --sheet <board> --manifest <style.json>. In data return {categories:[...category names from asset_plan...], items: <number of plan items>}.',
    reviewFocus: 'Judge the reference board + art bible + asset plan: coherent single look, explicit palette/values, lighting key, feasible with Poly Haven/Sketchfab/procedural, Warudo framing plan (avatar zone).',
  })
  if (STOPPED) return stoppedResult()

  // ================================================================ 2. ASSET RESEARCH (parallel, read-only) + curation + style review
  let selection = null
  if (!STOPPED && shouldRun('asset_research') && !(stageDone.asset_research && !ONLY.has('asset_research'))) {
    phase('Asset research')
    const cats = results.art_direction?.data?.categories?.length ? results.art_direction.data.categories
      : pre.categories?.length ? pre.categories : ['props']
    const research = (await pipeline(cats, c => run('research ' + c, [
      'ROLE: asset researcher for category "' + c + '". ' + READONLY, CTX, RULES,
      'Spec: `' + spec('asset_research', 'section') + '` and ' + SKILL + '/references/asset-sourcing.md. Items: those in ' + JOB + '/art/asset_plan.json with category "' + c + '". Style target: art/art_bible.md + art/style.json + art/reference_board.png (look at it once).',
      'Find up to ' + P.candidates + ' candidates per item (' + sc('assets.py') + ' ph-search / sf-search), download thumbnails into ' + JOB + '/research/' + slug(c) + '/thumbs and judge them a few at a time, then write ' + JOB + '/research/' + slug(c) + '.json: {category, items:[{key, candidates:[{source,id,name,author,license,tris,dims,thumb,thumbFile,fitScore0to10,fitNote}]}]}. Also check existing project assets (manage_asset search, read-only) that fit.',
      'Return RESEARCH JSON.'].join('\n\n'), RESEARCH, { effort: 'medium' }))).filter(Boolean)
    log('research: ' + research.length + '/' + cats.length + ' categories')
    const entry = entryOf('asset_research')
    const st = {
      id: 'asset_research', phase: 'Asset research', spec: '2. asset_research', audit: false, precheck: false,
      reviewFocus: 'Compare the selection board with the reference board for a cohesive look. Check realism, wear, palette, texel density, licences and triangle budgets in selection.json.',
      build: (stage, round, previous, best) => run('asset_research curation r' + round, [
        'ROLE: asset curator. ' + CTX, RULES,
        'Use the approved art bible, style and reference board. Follow ' + SKILL + '/references/asset-sourcing.md and `' + spec('asset_research', 'section') + '`. Escalate art direction changes to Claude.',
        pre.sketchfabDownload ? 'Sketchfab downloads are available.' : 'Use Poly Haven, existing project assets or procedural assets because Sketchfab downloads are unavailable.',
        'Read successful candidate files under research/. Pick one cohesive asset per plan item within profile budgets or write a procedural modeling spec.',
        previous ? 'Fix only asset_research issues from the prior reviewed selection. Verdicts: ' + previous.reviews.map(r => r.actor.resultPath).join(', ') : '',
        best ? 'Retain the current best prior round and its selection manifest for possible restore: ' + best.build.capture.manifest : '',
        'Off-scene curation, round ' + round + '. Save versioned copies research/selection-r' + pad(round) + '.json and research/selection_board-r' + pad(round) + '.png (env_harness board, cols:5), then copy them to research/selection.json and research/selection_board.png. capture.sheet = versioned board, capture.manifest = versioned selection, capture.compare = reference board. The scene does not change: use "' + entry + '" as snapshot. Request: `' + sc('gate.py') + ' request ' + JOB + ' asset_research ' + round + ' --snapshot ' + entry + ' --sheet <board> --manifest <selection> --compare <reference board>`. Put the SELECTION object in data. Return BUILD.',
      ].filter(Boolean).join('\n\n'), BUILD, { writer: true, effort: buildEffort('asset_research', round) }),
    }
    const gate = await visualStage(st)
    selection = gate?.data || null
  }
  if (STOPPED) return stoppedResult()

  // ================================================================ 3. NORMALIZATION (parallel off-Unity, then single Unity importer)
  let norm = []
  if (shouldRun('normalization') && !(stageDone.normalization && !ONLY.has('normalization'))) {
    phase('Normalization')
    if (!selection) selection = pre.selection || null
    if (!selection?.selected) return { status: 'blocked', stage: 'normalization', problems: ['no research/selection.json; run asset_research first'] }
    const items = (selection.selected || []).concat((selection.procedural || []).map(p => ({ key: p.key, assetId: slug(p.key).replace(/-/g, '_'), source: 'procedural', spec: p.spec })))
    const PAR = Math.max(1, Math.min(4, pre.parallelBlender || 2))
    for (let i = 0; i < items.length; i += PAR) {
      const chunk = items.slice(i, i + PAR)
      const got = await pipeline(chunk, it => run('normalize ' + it.assetId, [
        'ROLE: asset normalizer for "' + it.assetId + '". ' + READONLY, CTX, RULES,
        'Spec: `' + spec('normalization', 'section') + '`. Item: ' + JSON.stringify(it),
        it.source === 'procedural' ? proceduralOrder(it) : 'Download into ' + JOB + '/staging/' + it.assetId + '/src (' + sc('assets.py') + ' ph-get --type models --fmt gltf --res ' + (it.texRes >= 2048 ? '2k' : '1k') + ' | sf-get), then normalize with headless Blender.',
        'Headless Blender normalize (sourced models and Blender-built procedural models): "' + (BLENDER || 'blender.exe') + '" -b --factory-startup --python ' + SKILL + '/scripts/normalize_asset.py -- --input <file> --out ' + JOB + '/staging/' + it.assetId + '/out --id ' + it.assetId + ' --target-height ' + (it.targetHeight || 0) + ' --max-tris ' + (it.maxTris || 20000) + ' --max-tex ' + (it.texRes || P.texProp) + '  (omit --target-height if 0/unknown and the source has real-world scale).',
        'Resume: if ' + JOB + '/staging/' + it.assetId + '/out/manifest.json already exists and its preview.png passes the check below, reuse it instead of redoing the work.',
        'Look at out/preview.png: correct object, believable, materials present, no broken normals. Fix and rerun if not (max 2 retries). Return NORM JSON (tool used, manifest = absolute path of out/manifest.json, provenance = out/provenance.json for sculta).'].join('\n\n'), NORM, { effort: 'medium' }))
      norm = norm.concat(got.filter(Boolean))
    }
    const okNorm = norm.filter(n => n.ok)
    log('normalized ' + okNorm.length + '/' + items.length)
    await visualStage({
      id: 'normalization', phase: 'Normalization', title: 'Import + lineup review', spec: '3. normalization',
      captureArgs: 'viewSet:"lineup", neutralLight:true, avatarProxy:false',
      task: 'Import these normalized assets with env_harness import_model (one call each, maxTextureSize from the manifest texRes; collider:true for floors/large furniture): ' + JSON.stringify(okNorm.map(n => ({ assetId: n.assetId, manifest: n.manifest }))) + '. Then env_harness lineup and capture with viewSet "lineup". Failed normalizations: ' + JSON.stringify(norm.filter(n => !n.ok).map(n => n.assetId)) + ' - retry them yourself (headless Blender) or record them in data.missing.',
      reviewFocus: 'Lineup of every asset (front + back views) next to each other: consistent scale, facing +Z, material/value consistency, any style outlier, missing/black textures. Sizes are in the lineup data of the capture manifest and selection.json targetHeight.',
    })
  }
  if (STOPPED) return stoppedResult()

  // ================================================================ 4-10. VISUAL SCENE STAGES (single writer, sequential)
  const STAGES = [
    { id: 'blockout', phase: 'Blockout', title: 'Blockout & camera rig', spec: '4. blockout', captureArgs: 'neutralLight:true',
      task: 'Build the shell/terrain and proxies from art/art_bible.md + art/asset_plan.json (custom architecture such as walls with openings, alcoves or stairs: ProBuilder or ' + modelingNote() + '; ProBuilder for grey proxies); write ' + JOB + '/views.json (Warudo framings + 2 establishing + top; see Capture.View fields name/auto/position/lookAt/fov) - keep the default warudo_* auto views and add establishing views that show the space.',
      reviewFocus: 'Scale vs 1.6 m avatar proxy, composition of each warudo_* view, clear negative space behind the head, depth layers, matches reference layout/mood.' },
    { id: 'assembly', phase: 'Assembly', title: 'Asset assembly & set dressing', spec: '5. assembly', captureArgs: 'neutralLight:true',
      task: 'Place the imported prefabs (Assets/' + ENV + '/Prefabs) with env_harness place in a few batched calls, replace proxies, finish the shell, dress clusters, remove proxies. New custom pieces: ' + modelingNote() + '.',
      reviewFocus: 'Completeness vs asset_plan, grounding, intersections, density, storytelling clusters, repetition, avatar zone.' },
    { id: 'materials', phase: 'Materials', title: 'Materials & texture harmonization', spec: '6. materials', captureArgs: 'neutralLight:true',
      reviewFocus: 'Palette vs board, PBR plausibility in the gray sheet, tiling/stretching, texel density consistency, outliers.' },
    { id: 'shaders', phase: 'Shaders', title: 'Specialty shaders (BiRP)', spec: '7. shaders', captureArgs: 'neutralLight:true', auditBlock: 'shaders',
      task: 'Before editing any shader load the shader-art-coding skill if it is installed. Use its techniques, then hand-port the GLSL to ShaderLab CG/HLSL in Unity 2021.3 Built-in RP. Keep every shader and its shipped dependencies under ' + MOD + '.',
      reviewFocus: 'Glass/foliage/emissive/sky surfaces read correctly; audit lists no unsupported shaders; no pink/black; no sorting errors.' },
    { id: 'lighting', phase: 'Lighting', title: 'Lighting, sky dome & bake', spec: '8. lighting',
      task: 'Before baking check free RAM and VRAM; if RAM is tight, close headless Blender processes before baking (never close the user\'s apps without need; report if Warudo is open). Poll bake_status until done; failed bakes must be retried with lower settings, never reported as done.',
      reviewFocus: 'Value structure in gray sheet, mood vs board, contrast, leaks, lightmap blotches/seams, overexposure (clippedFrac), avatar face zone lit.' },
    { id: 'vfx', phase: 'VFX', title: 'Atmosphere & VFX', spec: '9. vfx',
      reviewFocus: 'Adds mood, subtle, nothing distracting behind the avatar, within budget.' },
    { id: 'optimization', phase: 'Optimization', title: 'Optimization (no visual regression)', spec: '10. optimization', auditBlock: 'all',
      baseline: JOB + '/reviews/ (the kept vfx or lighting request)',
      task: 'Compare your new capture against the previous stage final captures in ' + JOB + '/captures/vfx (or lighting); restore anything that regressed visibly.',
      reviewFocus: 'Budgets met per audit AND no visible regression versus ' + JOB + '/captures/vfx (latest round) - open both and compare.' },
  ]
  for (const st of STAGES) {
    await visualStage(st)
    if (STOPPED) break
  }
  if (STOPPED) return stoppedResult()

  // ================================================================ 11. EXPORT + WARUDO VALIDATION
  if (!STOPPED && A.exportToWarudo !== false && shouldRun('export')) {
    await visualStage({
      id: 'export', phase: 'Export & Warudo validation', title: 'Build .warudo and validate in Warudo', spec: '11. export + warudo_validation', gate: 'warudo_validation', strict: true, auditBlock: 'all',
      task: [
        'Unity: env_harness environment_settings; env_harness audit must be error-free (fix errors first); run recursive AssetDatabase.GetDependencies for the scene and export roots using Code Mode. Check all asset dependencies resolve within ' + MOD + ' and write data.outsideModDependencies (must be []). Fix any external path before building. env_harness ensure_profile {modName:"' + ENV + '", author:"' + (A.author || CFG.author || 'EnvHarness') + '", version:"' + (A.version || '0.1.0') + '", description:<one line from art bible>, exportPath:"' + (WARUDO_ENV_DIR || PROJECT + '/Build/Warudo') + '"}; env_harness build_mod; poll read_console for BUILD SUCCEEDED / errors; verify the fresh .warudo.',
        'Warudo (warudo MCP): if Warudo is running, note the current Environment selection, load "' + ENV + '" (inspect the Environment asset via warudo_list_assets / warudo_inspect_entity; set its source with warudo_set_entity_port_value; reload), wait for load, warudo_capture_viewport from the current camera and 2 more angles using the fixed runtime camera conditions; save every JPEG into ' + JOB + '/captures/export/warudo/. Restore the user\'s previous Environment selection afterwards; never save the Warudo scene. If Warudo is not running, launch it only if the user allowed it (args.launchWarudo), else return status blocked. Record data.warudoFile with the fresh loaded export and list each runtime image in capture.runtimeViews.',
        'Capture contract: env_harness capture as usual (Unity side). Then build a side-by-side board with env_harness board {files:[unity warudo_front.png, warudo captures...], out:"' + JOB + '/captures/export/unity_vs_warudo.png", cols:2} and put it in capture.compare.',
      ].join('\n'),
      reviewFocus: 'Warudo runtime captures (captures/export/warudo/*.jpg and unity_vs_warudo.png) vs Unity final: pink/black materials, missing lightmaps/sky, wrong scale/exposure. Missing Warudo capture or external mod dependencies leaves the gate open.',
    })
  }

  // ================================================================ REPORT
  if (STOPPED && stoppedResult().status === 'stopped') return stoppedResult()
  phase('Report')
  const report = await run('report', [
    'ROLE: production reporter. ' + READONLY, CTX,
    'Write ' + JOB + '/REPORT.md: per stage status/score/rounds (from `' + sc('gate.py') + ' status ' + JOB + '` and these results: ' + JSON.stringify(Object.fromEntries(Object.entries(results).map(([stage, summary]) => [stage, summary.status]))) + '), open ledger items (`gate.py open-items`), final audit stats vs budget, the .warudo path and size, Warudo validation outcome, every project/global setting touched, asset ledger with source/author/licence (from staging/*/src/SOURCE.json + selection.json) and write the same credits to ' + PROJECT + '/' + MOD + '/CREDITS.txt. Link the final capture sheets.',
    'Return {"report": path, "summary": 5-line plain summary, "warudoFile": path or "", "openIssues": number}.'].join('\n\n'),
    S({ report: STR, summary: STR, warudoFile: STR, openIssues: NUM }), { effort: 'medium' })
  return { status: report ? (STOPPED ? 'stopped_after' : 'done') : 'blocked', env: ENV, jobDir: JOB, report, results }
}

const outcome = await runProduction()
const stageStates = Object.entries(outcome.results || {}).map(([stage, result]) => stage + '=' + result.status)
log(['Warudo environment production: ' + outcome.status, outcome.stage, ...stageStates, ...(outcome.problems || []), outcome.report?.report].filter(Boolean).join(' | '))
