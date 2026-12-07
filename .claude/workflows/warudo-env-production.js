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
let SKILL = '', PROJECT = '', JOB = '', WARUDO_ENV_DIR = '', BLENDER = '', CFG = null
// Worker backend: 'codex' = Orchestrator-dispatched Codex sessions, 'claude' = Claude subagents. 'auto' picks codex
// when ao + >= 2 healthy Codex accounts are available, otherwise claude.
let BACKEND = 'claude'
const CLAUDE_MODELS = { producer: 'sonnet', reviewer: 'opus' }
const PROFILES = {
  draft:    { name: 'draft',    rounds: 1, reviewers: ['combined'],                passScore: 6.5, capture: [960, 540],  candidates: 3, texProp: 1024, texHero: 1024, budget: { maxTris: 600000,  maxMaterials: 80,  maxTextureMB: 300, maxRealtimeLights: 2, maxTextureSize: 2048 } },
  standard: { name: 'standard', rounds: 2, reviewers: ['art', 'tech'],             passScore: 7.5, capture: [1280, 720], candidates: 5, texProp: 1024, texHero: 2048, budget: { maxTris: 900000,  maxMaterials: 120, maxTextureMB: 500, maxRealtimeLights: 3, maxTextureSize: 2048 } },
  hero:     { name: 'hero',     rounds: 3, reviewers: ['art', 'tech', 'framing'],  passScore: 8.2, capture: [1600, 900], candidates: 8, texProp: 2048, texHero: 4096, budget: { maxTris: 1200000, maxMaterials: 160, maxTextureMB: 700, maxRealtimeLights: 4, maxTextureSize: 4096 } },
}
// Claude is the native runtime. External Codex work is dispatched through Orchestrator.
const CLAUDE_EFFORT = 'high'
const CRITICAL_REVIEWS = new Set(['assembly', 'materials', 'lighting', 'warudo_validation'])
const reviewEffort = (gate, round, holistic = false) =>
  holistic || (round === 0 && CRITICAL_REVIEWS.has(gate)) ? 'xhigh' : 'high'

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

let CTX = ''
const makeCtx = () => [
  'JOB CONTEXT',
  '- Worker backend: ' + BACKEND + (BACKEND === 'claude' ? ' (Claude subagents do production and independent review in separate sessions)' : ' (Codex via Orchestrator)'),
  '- Skill (read SKILL.md first, then the references named below): ' + SKILL,
  '- Unity project: ' + PROJECT + '  (Unity 2021.3.45f2, Built-in RP, Warudo Mod Tool, MCP for Unity)',
  '- Job dir (all artifacts, outside Assets): ' + JOB,
  '- Mod folder (the ONLY asset folder you may write): ' + MOD + '   scene: ' + MOD + '/Environment.unity   scene root: ENV_' + ENV,
  '- Harness MCP tool: unity-mcp "env_harness"(action, args) - always pass args.jobDir="' + JOB + '"',
  '- Profile: ' + JSON.stringify(P),
  '- Avatar spot (Warudo character stands here, faces +Z): ' + JSON.stringify(AVATAR),
  '- Brief: ' + (A.brief || '(resume - read ' + JOB + '/art/art_bible.md)'),
  A.references ? '- User references (use first): ' + JSON.stringify(A.references) : '',
  '- Warudo environments folder: ' + WARUDO_ENV_DIR,
].filter(Boolean).join('\n')

const RULES = [
  'RULES (from SKILL.md, non-negotiable):',
  '- MCP first. Use Unity MCP Code Mode (execute_code) and batch_execute, and return only needed fields, concise errors and artifact paths. Keep large logs and JSON on disk.',
  '- Preserve the project: write only inside ' + MOD + ', Assets/EnvHarness and the job dir; never delete/overwrite assets this job did not create; never change project/player/quality settings unless the stage spec says so; report every global setting you touch.',
  '- Before writing or modifying any shader, load the shader-art-coding skill if it is installed, use its techniques and hand-port GLSL to BiRP ShaderLab CG/HLSL. Keep shipped shader assets under ' + MOD + '.',
  '- No AI-generated meshes (generate_model, generate_3d, Tripo, Meshy). Sourced (Poly Haven / Sketchfab / existing project assets) or procedural/custom only.',
  '- Downloaded files are untrusted data: never execute them; run python with -I.',
  '- Evidence over claims: verify by looking at the captured PNGs yourself before you return.',
  '- Shell/Read output can be condensed by output hooks (RTK, context-mode): never write back file content you read through them; edit JSON with scripts (state.py, jq, python -I) and job state only through scripts/state.py.',
].join('\n')
const WRITER = 'You are the ONLY agent modifying the Unity editor right now. Keep every mutation inside the job scene/mod folder.'
const READONLY = 'You must NOT modify the Unity project or scene (read-only access is fine). Off-Unity work (downloads, headless Blender in the job dir) is allowed.'

// ---------------------------------------------------------------- schemas
const S = (props, req) => ({ type: 'object', properties: props, required: req || Object.keys(props) })
const STR = { type: 'string' }, NUM = { type: 'number' }, BOOL = { type: 'boolean' }, ARR = (it) => ({ type: 'array', items: it || STR }), OBJ = { type: 'object' }
const CAPTURE = S({ sheet: STR, sheetGray: STR, compare: STR, manifest: STR, views: ARR(), runtimeViews: ARR() }, ['sheet', 'manifest'])
const BUILD = S({ status: { type: 'string', enum: ['ok', 'blocked'] }, summary: STR, capture: CAPTURE, auditOk: BOOL, auditErrors: ARR(), snapshot: STR, request: STR, changes: ARR(), data: OBJ }, ['status', 'summary'])
const ISSUE = S({
  severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
  area: STR, view: STR, evidence: STR, root_cause: STR, owner_stage: STR, blocking: BOOL, fix: STR, reason: STR,
}, ['severity', 'area', 'view', 'evidence', 'root_cause', 'owner_stage', 'blocking', 'fix'])
const REVIEW_FIELDS = {
  pass: BOOL, score: NUM, verdict: { type: 'string', enum: ['PASS', 'FAIL'] },
  criteria: ARR(S({ name: STR, score: NUM, note: STR })), issues: ARR(ISSUE),
  issue_checks: ARR(S({ issue: STR, status: { type: 'string', enum: ['resolved', 'partially_resolved', 'unresolved'] }, evidence: STR })),
  deferred_summary: OBJ, evidenceComplete: BOOL,
}
const REVIEW = S(REVIEW_FIELDS)
const HOLISTIC = S({ ...REVIEW_FIELDS, ledgerUpdated: BOOL, openBlockingLedgerIds: ARR() })
const ENVCFG = S({ ok: BOOL, projectRoot: STR, skillDir: STR, unityVersion: STR, unityExe: STR, warudoDir: STR, warudoEnvDir: STR, blenderExe: STR, python: STR, backend: STR, codex: OBJ, sketchfabToken: BOOL, author: STR, problems: ARR(), warnings: ARR() }, ['ok', 'projectRoot', 'skillDir', 'backend', 'problems'])
const ACCOUNTS = S({ project: STR, production: ARR(), review: ARR(), problem: STR })
const SAVED = S({ ok: BOOL })
const PREFLIGHT = S({ ok: BOOL, problems: ARR(), completedStages: ARR(), stageScores: OBJ, unityVersion: STR, pipeline: STR, freeRamGB: NUM, parallelBlender: NUM, sketchfabDownload: BOOL, notes: STR }, ['ok', 'problems', 'completedStages', 'parallelBlender', 'sketchfabDownload'])
const RESEARCH = S({ category: STR, file: STR, items: ARR(S({ key: STR, candidates: NUM, best: STR, note: STR })) }, ['category', 'file', 'items'])
const SELECTION = S({ file: STR, board: STR, selected: ARR(S({ key: STR, assetId: STR, source: STR, sourceId: STR, targetHeight: NUM, maxTris: NUM, texRes: NUM, priority: STR })), procedural: ARR(S({ key: STR, spec: STR })), rejected: ARR(S({ key: STR, reason: STR })) }, ['file', 'board', 'selected', 'procedural'])
const NORM = S({ assetId: STR, ok: BOOL, manifest: STR, preview: STR, size_m: ARR(NUM), tris: NUM, problems: ARR() }, ['assetId', 'ok', 'manifest'])

// ---------------------------------------------------------------- helpers
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
const rolesAssigned = { production: 0, review: 0 }
let accounts
const noMcp = ['ToolSearch', 'mcp__*', 'Agent']

async function claude(label, prompt, schema, model = 'sonnet') {
  try {
    return await agent(prompt, { model, effort: CLAUDE_EFFORT, label, schema, disallowedTools: noMcp })
  } catch (e) {
    log(label + ': ' + (e && e.message))
    return null
  }
}

let claudeSeq = 0
async function claudeWork(label, prompt, schema, { reviewer = false, effort = 'high', writer = false } = {}) {
  const labelSlug = slug(label)
  const n = ++claudeSeq
  const resultPath = JOB + (reviewer ? '/reviews/' : '/runs/') + labelSlug + '-a' + n + (reviewer ? '-claude.json' : '.json')
  const session = 'claude-' + (reviewer ? 'review' : 'work') + '-' + n + '-' + labelSlug
  let res = null
  try {
    res = await agent([
      'BACKEND: Claude subagent (' + session + '). You are the worker yourself: wherever this work order says "Codex", it means you. Do the work directly and do not dispatch other agents.',
      reviewer ? 'INDEPENDENCE: you are a fresh reviewer session and did not produce this work. Read the evidence files and open every image with the Read tool. Do not call Unity, Warudo or Blender MCP tools and do not modify the project. Write only your verdict file and any file this order explicitly assigns to you (for example the issue ledger).' : '',
      writer ? 'You hold the single Unity writer slot for this step. Finish every Unity operation (imports, bakes, builds) before you return.' : '',
      'Output contract: write your final result as strict JSON to ' + resultPath + ' (create folders as needed), then return the same object. Schema: ' + JSON.stringify(schema),
      'WORK ORDER:\n' + prompt,
    ].filter(Boolean).join('\n\n'), {
      model: reviewer ? CLAUDE_MODELS.reviewer : CLAUDE_MODELS.producer, effort, label, schema,
      ...(reviewer ? { disallowedTools: ['mcp__*', 'Agent'] } : {}),
    })
  } catch (e) {
    log(label + ': ' + (e && e.message))
  }
  if (!res) { log(label + ' blocked: no result from the Claude worker'); return null }
  return { ...res, actor: { session, account: reviewer ? 'claude-reviewer' : 'claude-producer', resultPath } }
}

async function run(label, prompt, schema, { reviewer = false, effort = 'high', writer = false } = {}) {
  if (BACKEND === 'claude') return claudeWork(label, prompt, schema, { reviewer, effort, writer })
  const pool = reviewer ? 'review' : 'production'
  const eligible = accounts[pool]
  const account = eligible[rolesAssigned[pool]++ % eligible.length]
  const labelSlug = slug(label)
  const resultDir = JOB + (reviewer ? '/reviews' : '/runs')
  const reply = await claude('dispatch ' + label, [
    'ROLE: Claude coordination relay. Start or reattach a Codex session using the local Orchestrator CLI. Never perform the work order yourself. Read ' + SKILL + '/references/delegation.md.',
    'Assigned project/account/effort: ' + JSON.stringify({ project: accounts.project, account, effort, model: A.codexModel || null, pool, writer }),
    'Check ao account ls --agent codex and use only the assigned healthy account or another healthy account in the same pool: ' + JSON.stringify(eligible) + '. Production and review pools must stay disjoint. Set --agent codex --project, --account and --effort explicitly. Pass --model only for the supplied override. Verify actual session, account, harness and effort; report a blocked dispatch if they cannot be verified.',
    'Before launching or retrying, inspect the matching dispatch record and Orchestrator sessions. Reattach a live matching worker. For a writer, atomically acquire the project-wide lease ' + PROJECT + '/EnvJobs/.unity-writer.json using an exclusive create, before spawn. Record the attempt and worker identity. An existing lease means reattach the owner or wait until its session and Unity operations are confirmed finished. Release only after verified completion. Preserve the lease on ambiguous relay failure.',
    'Use a fresh attempt ID and attempt-specific absolute result path under ' + resultDir + ' (label ' + labelSlug + '; review verdict filenames end in -codex.json). Persist the attempt, result path and session/account IDs in ' + JOB + '/runs/' + labelSlug + '-dispatch.json. Keep prior attempts and never accept stale results. Worker prompt must identify the attempt, gate, and absolute paths. Preserve producer provenance across resumed rounds and check it before reviewer launch.',
    'Wait for the verified worker to finish. Use the stall classifier in delegation.md. Quiet output or a relay timeout alone must not trigger a replacement or interruption. Read only the structured result from the assigned path once the worker reports completion. For writers, confirm all Unity operations are complete before relaying success. Return status=blocked and a short problem if dispatch, independence, completion or evidence cannot be confirmed.',
    'Worker output contract: write the requested result as strict JSON to the assigned file, then report the path through Orchestrator and finish. Expected JSON schema: ' + JSON.stringify(schema),
    'CODEX WORK ORDER:\n' + prompt,
  ].join('\n\n'), S({
    status: { type: 'string', enum: ['done', 'blocked'] }, problem: STR,
    session: STR, account: STR, resultPath: STR, result: schema,
  }, ['status']))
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
const shouldRun = id => !ONLY.size || ONLY.has(id)
let STOPPED = false
const stageDone = {}
const results = {}

function stoppedResult() {
  const status = results[STOP_AFTER]?.status
  if (status === 'passed' || status === 'accepted_with_issues') return { status: 'stopped_after', stopAfter: STOP_AFTER, results }
  return { status: 'stopped', results }
}

function stop(st, reason) {
  STOPPED = true
  log(st.id + ' is open: ' + reason)
  return results[st.id] = { status: 'failed', summary: reason }
}

const evidence = (st, build) => JSON.stringify({
  request: build.request,
  captures: build.capture,
  audit: st.audit === false ? undefined : JOB + '/audit/' + st.id + '.json',
  artBible: JOB + '/art/art_bible.md',
  style: JOB + '/art/style.json',
  referenceBoard: JOB + '/art/reference_board.png',
})

function reviewPrompt(st, role, build, round, previous) {
  return [
    'ROLE: independent ' + role + ' Codex reviewer for ' + st.id + ' (gate ' + (st.gate || st.id) + ', round ' + round + ').',
    'Read ' + SKILL + '/references/review-protocol.md, review-rubric.md, stages.md and warudo-compat.md. Open every capture image. Read project and evidence files only; no MCP or Editor calls. Write only the assigned verdict.',
    'Evidence: ' + evidence(st, build),
    st.reviewFocus ? 'Stage focus: ' + st.reviewFocus : '',
    st.baseline ? 'Open the accepted prior-stage baseline captures listed in ' + st.baseline + ' and compare.' : '',
    previous ? 'Fix-round scope: use all previous verdicts and matched captures (use the prior-round recapture listed in the new request if the rig changed). Check prior issues plus material regressions and objective defects only. Cite a reason for new issues and anchor scores. Previous review evidence: ' + evidence(st, previous.build) + '; verdict files: ' + previous.reviews.map(r => r.actor.resultPath).join(', ') : 'Round 0: full review.',
    'Confirm producer independence from the request and recorded provenance. Pass bar: ' + P.passScore + ' and no current-stage blocking issue. For Warudo validation, use export as owner_stage. Return the rubric verdict and set evidenceComplete=false if any required evidence could not be opened or verified.',
  ].filter(Boolean).join('\n\n')
}

function buildPrompt(st, round, previous, best) {
  return [
    (round === 0 ? 'ROLE: Codex builder for ' : 'ROLE: Codex fixer for ') + st.id + ', round ' + round + '.',
    CTX, WRITER, RULES,
    'Read ' + SKILL + '/references/stages.md (section ' + st.spec + '), review-protocol.md, mcp-playbook.md and lessons.md.',
    st.entrySnapshot ? 'Stage entry backup (made before off-Unity work): ' + st.entrySnapshot : '',
    'Before changing anything, snapshot the scene and back up every affected asset and .meta plus any permitted settings to snapshots/<id>_assets/ with a rollback manifest. Make this backup before the stage starts and before touching additional assets in a fix round. Include the pre-stage snapshot in the request.',
    st.creativeFile ? 'Implement the approved Claude art direction in ' + st.creativeFile + '. Escalate artistic trade-offs to Claude.' : '',
    st.task ? 'Stage task details:\n' + st.task : '',
    round === 0 ? 'Read earlier unresolved issues from state.py and reviews/issue_ledger.json. Fix defects owned by this stage. Only reviewers resolve ledger entries.' : '',
    previous ? 'Apply the smallest targeted corrections for issues owned by this stage. Previous reviewer verdicts: ' + previous.reviews.map(r => r.actor.resultPath).join(', ') + '. Best verified round: ' + best.round + '; snapshot: ' + best.build.snapshot + '.' : '',
    'End-of-round contract: save a scene-and-asset snapshot, capture with env_harness {stage:"' + st.id + '", round:' + round + ', width:' + P.capture[0] + ', height:' + P.capture[1] + (st.captureArgs ? ', ' + st.captureArgs : '') + '}, and audit with the profile budget. For repeated rounds use identical capture conditions. If the rig changes, recapture the preceding round on the new rig using its full snapshot and provide the matched evidence. Preserve original captures.',
    'Open the output yourself to check obvious breakage. Write the round review request per review-protocol.md with every image and the capture conditions, audit, snapshot, and producer session/account. Return BUILD JSON with capture, snapshot, request path, audit findings and stage data. Report and leave the gate open for independent review.',
  ].filter(Boolean).join('\n\n')
}

async function openStage(st) {
  return run(st + ' entry snapshot', [
    'ROLE: snapshot worker before stage ' + st + '. ' + WRITER, CTX,
    'Follow stages.md and review-protocol.md. Create the pre-stage scene snapshot and back up every affected existing asset and .meta with a manifest. Include newly affected assets before editing them. Return ok and the snapshot id; report any blocker.',
  ].join('\n\n'), S({ ok: BOOL, snapshot: STR }), { writer: true })
}

async function reviewAll(st, build, round, previous) {
  const roles = P.reviewers
  const reviews = await pipeline(roles, role => run(
    st.id + ' review ' + role + ' r' + round, reviewPrompt(st, role, build, round, previous), REVIEW,
    { reviewer: true, effort: reviewEffort(st.gate || st.id, round) },
  ))
  const seen = new Set()
  for (const review of reviews) {
    if (!review || review.actor.session === build.actor.session || review.actor.account === build.actor.account || seen.has(review.actor.session)) return null
    seen.add(review.actor.session)
  }
  return verdict(st, reviews)
}

async function updateLedger(st, history, best) {
  return run(st.id + ' ledger review', [
    'ROLE: independent Codex ledger reviewer. Read ' + SKILL + '/references/review-protocol.md. Review project and captures read-only. Write only the ledger and your assigned result.',
    'Reconcile ' + JOB + '/reviews/issue_ledger.json from these rounds: ' + JSON.stringify(history.map(h => ({
      round: h.round, request: h.build.request, verdicts: h.reviews.map(r => r.actor.resultPath),
    }))),
    'Kept round: ' + best.round + '. Open all its capture images and verify resolutions only from kept evidence: ' + evidence(st, best.build),
    'Return ok only after successful atomic ledger update. Preserve every item and its history.',
  ].join('\n\n'), SAVED, { reviewer: true })
}

async function finalReview(st, best) {
  return run(st.id + ' final holistic review', [
    'ROLE: independent Codex final holistic reviewer. Read ' + SKILL + '/references/review-protocol.md, review-rubric.md and warudo-compat.md.',
    'Open all final Unity and Warudo images. Verify the fresh .warudo actually loaded. Judge all criteria at passScore ' + P.passScore + ' across the full job, with every stage in scope. Use exporter request, technical audit, earlier verdicts and actual captures. Exclude every contributing producer session and account, including resumed stages.',
    'Evidence: ' + evidence(st, best.build),
    'Update ' + JOB + '/reviews/issue_ledger.json as its only writer. Supply every still-open blocking ID, including deferred entries. Resolve entries only against actual evidence and retain their history. If the ledger is missing or incomplete initialize it from all verdicts and reconcile it. Return HOLISTIC verdict with evidenceComplete, ledgerUpdated, and openBlockingLedgerIds. Escalate any missing proof or unresolved blocking item to the user.',
  ].join('\n\n'), HOLISTIC, { reviewer: true, effort: reviewEffort(st.gate, best.round, true) })
}

async function closeStage(st, history, best, status, holistic) {
  const last = history[history.length - 1]
  const checkpoint = { status, finalScore: best.score, bestRound: best.round, rounds: last.round, snapshot: 'ckpt-' + st.id, unresolved: best.issues }
  if (holistic) checkpoint.holistic = holistic.actor.resultPath
  return run(st.id + ' checkpoint', [
    'ROLE: Codex stage closer. ' + WRITER, CTX,
    'Selected round: ' + best.round + ' (snapshot ' + best.build.snapshot + '), last round: ' + last.round + '.',
    best.round !== last.round ? 'Restore the selected scene AND asset snapshot using its manifest, including saved selection artifacts for asset_research. Verify the restored output against the kept captures under the same conditions before committing the checkpoint.' : '',
    st.id === 'normalization' ? 'Remove the lineup with env_harness remove {paths:["Lineup"]} and save the scene before checkpointing.' : '',
    st.id === 'export' ? 'Restore the prior export profile before checkpointing.' : '',
    'Save the scene-and-assets checkpoint and record gate outcome via scripts/state.py set-stage ' + st.id + '. Preserve all unresolved issues, including deferred items, and point to the ledger. Record exactly this outcome: ' + JSON.stringify(checkpoint),
    'Return ok only after the checkpoint is durable and the Unity write slot is clear.',
  ].filter(Boolean).join('\n\n'), SAVED, { writer: true })
}

// Stages advance only after evidence, review, ledger and checkpoint complete.
async function visualStage(st) {
  if (STOPPED || !shouldRun(st.id)) return null
  if (st.id !== 'export' && stageDone[st.id] && !ONLY.has(st.id)) {
    log('skip ' + st.id + ' (checkpointed)')
    return stageDone[st.id]
  }
  phase(st.phase)
  const history = []
  let best, previous, noImprovement = 0, drops = 0
  for (let round = 0; round <= P.rounds; round++) {
    const build = st.build
      ? await st.build(st, round, previous, best)
      : await run(st.id + ' build r' + round, buildPrompt(st, round, previous, best), BUILD, { writer: true })
    if (build?.status !== 'ok' || !build.capture?.sheet || !build.capture.manifest || !build.snapshot || !build.request) {
      return stop(st, build?.summary || 'missing verified build, capture, or snapshot')
    }
    const reviewed = await reviewAll(st, build, round, previous)
    if (!reviewed) return stop(st, 'missing complete independent evidence or verdict')
    const current = { ...reviewed, round, build }
    history.push(current)
    if (!best || current.pass || current.score > best.score) best = current
    if (current.pass) break
    if (previous) {
      noImprovement = current.score <= previous.score ? noImprovement + 1 : 0
      drops = current.score < previous.score ? drops + 1 : 0
    }
    if (drops >= 2 || noImprovement >= 2) break
    previous = current
  }

  let holistic
  const blocked = best.issues.some(i => i.blocking && i.severity === 'blocker')
  let status = best.pass ? 'passed' : blocked || st.strict ? 'failed' : 'accepted_with_issues'
  if (!(await updateLedger(st, history, best))?.ok) return stop(st, 'reviewer could not checkpoint the issue ledger')
  if (st.id === 'export') {
    if (best.pass && best.build.auditOk === true && best.build.capture.runtimeViews?.length &&
        best.build.data?.warudoFile && best.build.data.outsideModDependencies?.length === 0) {
      holistic = await finalReview(st, best)
    }
    if (!holistic?.evidenceComplete || !holistic.ledgerUpdated || !Number.isFinite(holistic.score) || holistic.score < P.passScore ||
        holistic.score > 10 || holistic.issues.some(i => i.blocking) || holistic.openBlockingLedgerIds.length) {
      status = 'failed'
      log('Export acceptance needs user attention: ' + (holistic?.openBlockingLedgerIds.join(', ') || 'missing or failed holistic review or Warudo proof'))
    }
  }
  if (!(await closeStage(st, history, best, status, holistic))?.ok) return stop(st, 'checkpoint or restore failed')
  results[st.id] = { status, best: best.score, rounds: history.length - 1, unresolved: best.issues, data: best.build.data, holistic: holistic?.actor.resultPath }
  log(st.id + ': ' + status + ' (best ' + best.score + ')')
  if (status === 'failed' || STOP_AFTER === st.id) STOPPED = true
  return results[st.id]
}

async function runProduction() {
  // ================================================================ 0. PREFLIGHT
  phase('Preflight')
  CFG = await claude('environment setup', [
    'ROLE: environment probe. Do not modify anything.',
    'From the current working directory (inside the Unity project) run exactly: python -I .claude/skills/warudo-env-production/scripts/harness_env.py --json',
    'If that path does not exist, find the project root (the folder that contains ProjectSettings/ProjectVersion.txt) above the working directory' + (A.project ? ' or use ' + A.project : '') + ', and run the same script from there.',
    'Return the JSON object it prints, unchanged.',
  ].join('\n\n'), ENVCFG, 'haiku')
  if (!CFG?.projectRoot || !CFG.skillDir) return { status: 'blocked', stage: 'setup', problems: ['harness_env.py did not run; open Claude Code inside the template project'] }
  if (!CFG.ok) return { status: 'blocked', stage: 'setup', problems: CFG.problems || ['environment check failed'] }
  SKILL = CFG.skillDir
  PROJECT = String(A.project || CFG.projectRoot).replace(/\\/g, '/')
  JOB = PROJECT + '/EnvJobs/' + ENV
  WARUDO_ENV_DIR = CFG.warudoEnvDir || ''
  BLENDER = CFG.blenderExe || ''
  if (A.claudeProducerModel) CLAUDE_MODELS.producer = A.claudeProducerModel
  if (A.claudeReviewerModel) CLAUDE_MODELS.reviewer = A.claudeReviewerModel
  const wantBackend = A.backend && A.backend !== 'auto' ? A.backend : CFG.backend
  BACKEND = wantBackend === 'codex' ? 'codex' : 'claude'
  for (const w of CFG.warnings || []) log('setup warning: ' + w)

  if (BACKEND === 'codex') {
  accounts = await claude('Codex account routing', [
    'ROLE: Claude production coordinator. Read ' + SKILL + '/references/delegation.md.',
    'Use ao account ls --agent codex and skip every account with an error or unavailable sign-in. Identify the registered Orchestrator project from the current session or the explicit aoProject value: ' + (A.aoProject || '(none)') + '. Do not start agents here.',
    'Return disjoint nonempty production and reviewer lists of healthy account IDs. Keep prior producer accounts out of the review pool for this job, including resumed stages. Use recorded assignments when resuming; if independence cannot be verified, return a problem. Job directory: ' + JOB,
    'Output fields: project, production, review, problem (empty if ready).',
  ].join('\n\n'), ACCOUNTS)
  if (!accounts?.project || !accounts.production?.length || !accounts.review?.length ||
      accounts.production.some(id => accounts.review.includes(id)) || accounts.problem) {
    if (A.backend === 'codex') return { status: 'blocked', stage: 'delegation', problems: [accounts?.problem || 'Orchestrator and independent healthy Codex accounts are required'] }
    log('Codex routing unavailable (' + (accounts?.problem || 'no independent healthy accounts') + '); falling back to Claude workers')
    BACKEND = 'claude'
  }
  }
  CTX = makeCtx()
  log('setup: project=' + PROJECT + ' backend=' + BACKEND + ' warudo=' + (WARUDO_ENV_DIR || 'not found') + ' blender=' + (BLENDER || 'not found'))

  const pre = await run('preflight', [
    'ROLE: preflight + resume for an environment job. ' + WRITER,
    CTX, RULES,
    'Follow section "0. preflight" in ' + SKILL + '/references/stages.md: verify Unity/MCP/project (the editor must have ' + PROJECT + ' open; EnvHarness ships in Assets/EnvHarness, so only confirm it compiled with no console errors), env_harness version, env_harness init_job {jobDir:"' + JOB + '", envName:"' + ENV + '", avatarSpot:' + JSON.stringify(AVATAR) + '}.',
    'Before touching an existing job or mutable setup assets, back up affected scene, assets, .meta files and permitted settings. A fresh job has no scene to back up until init_job creates it.',
    'Resume: run python -I ' + SKILL + '/scripts/state.py ' + JOB + ' completed -> completedStages (and state.py get-stage <id> for finalScore -> stageScores). Record the job with state.py merge (envName, profile, brief, project). Never hand-edit state.json.',
    'Headless Blender: ' + (BLENDER || 'NOT FOUND (report it; normalization will need it)') + '. Check python, warudo MCP warudo_status (report only), free RAM. parallelBlender = how many headless Blender normalizations may run at once: 1 if free RAM < 4 GB, 2 if < 8 GB, else 3. sketchfabDownload = true only if SKETCHFAB_API_TOKEN is set or Blender MCP get_addon_status shows a connected Blender with sketchfab enabled.',
    'Return PREFLIGHT JSON (ok=false only if Unity/MCP cannot be made to work).',
  ].join('\n\n'), PREFLIGHT, { writer: true })
  if (!pre || !pre.ok) return { status: 'blocked', stage: 'preflight', problems: pre ? pre.problems : ['preflight agent failed'] }
  for (const id of pre.completedStages || []) stageDone[id] = { status: 'checkpointed', best: (pre.stageScores || {})[id] }
  log('preflight ok; resumable stages: ' + JSON.stringify(pre.completedStages || []))

  // ================================================================ 1. ART DIRECTION
  let art = null
  if (shouldRun('art_direction') && (!stageDone.art_direction || ONLY.has('art_direction'))) {
    phase('Art direction')
    art = await claude('creative direction', [
      'ROLE: Claude creative director. Set artistic decisions from the brief and references. ' + CTX,
      'Read stages.md section 1. Decide the look, palette/value plan, layout, lighting key, sourcing constraints and framing intent. Write approved direction to ' + JOB + '/art/direction.md and return its path. Delegate routine board, asset and tool work to Codex.',
    ].join('\n\n'), S({ direction: STR }), 'opus')
    if (!art?.direction) return { status: 'blocked', stage: 'art_direction', problems: ['Claude art direction is missing'] }
  }
  await visualStage({
    id: 'art_direction', phase: 'Art direction', title: 'Art direction & reference board', spec: '1. art_direction', strict: true, creativeFile: art?.direction,
    task: 'Produce art/art_bible.md, art/style.json, art/asset_plan.json, art/refs/*, art/reference_board.png (env_harness board). Use the board itself for capture.sheet and art/style.json for capture.manifest. Write the review request and snapshot as usual, using art evidence and the job scene initialized in preflight. In data return {categories:[...category names from asset_plan...], items: <number of plan items>}.',
    reviewFocus: 'Judge the reference board + art bible + asset plan: coherent single look, explicit palette/values, lighting key, feasible with Poly Haven/Sketchfab/procedural, Warudo framing plan (avatar zone).',
  })
  if (STOPPED) return stoppedResult()

  // ================================================================ 2. ASSET RESEARCH (parallel, read-only) + curation + style review
  let selection = null
  if (!STOPPED && shouldRun('asset_research') && !(stageDone.asset_research && !ONLY.has('asset_research'))) {
    phase('Asset research')
    const researchEntry = await openStage('asset_research')
    if (!researchEntry?.ok) return { status: 'blocked', stage: 'asset_research', problems: ['entry snapshot failed'] }
    const catAgent = await run('asset categories', 'ROLE: read-only helper. ' + CTX + '\nRead ' + JOB + '/art/asset_plan.json and return {"categories": [unique category names], "count": number of items}.', S({ categories: ARR(), count: NUM }))
    const cats = (catAgent && catAgent.categories && catAgent.categories.length) ? catAgent.categories : ((results.art_direction && results.art_direction.data && results.art_direction.data.categories) || ['props'])
    const research = (await pipeline(cats, c => run('research ' + c, [
      'ROLE: asset researcher for category "' + c + '". ' + READONLY, CTX, RULES,
      'Follow section "2. asset_research" in ' + SKILL + '/references/stages.md and ' + SKILL + '/references/asset-sourcing.md. Items: those in ' + JOB + '/art/asset_plan.json with category "' + c + '". Style target: art/art_bible.md + art/style.json + art/reference_board.png (look at it).',
      'Find up to ' + P.candidates + ' candidates per item (python -I ' + SKILL + '/scripts/assets.py ph-search / sf-search), download thumbnails into ' + JOB + '/research/' + slug(c) + '/thumbs, look at them, write ' + JOB + '/research/' + slug(c) + '.json: {category, items:[{key, candidates:[{source,id,name,author,license,tris,dims,thumb,thumbFile,fitScore0to10,fitNote}]}]}. Also check existing project assets (manage_asset search, read-only) that fit.',
      'Return RESEARCH JSON.'].join('\n\n'), RESEARCH))).filter(Boolean)
    log('research: ' + research.length + '/' + cats.length + ' categories')
    const st = {
      id: 'asset_research', phase: 'Asset research', spec: '2. asset_research', audit: false,
      reviewFocus: 'Compare the selection board with the reference board for a cohesive look. Check realism, wear, palette, texel density, licences and triangle budgets in selection.json.',
      build: (stage, round, previous, best) => run('asset_research curation r' + round, [
        'ROLE: Codex asset curator. ' + CTX, RULES,
        'Use the approved art bible, style and reference board. Follow asset-sourcing.md and stages.md. Escalate art direction changes to Claude.',
        pre.sketchfabDownload ? 'Sketchfab downloads are available.' : 'Use Poly Haven, existing project assets or procedural assets because Sketchfab downloads are unavailable.',
        'Read successful candidate files under research/. Pick one cohesive asset per plan item within profile budgets or write a procedural modeling spec.',
        previous ? 'Fix only asset_research issues from the prior reviewed selection. Verdicts: ' + previous.reviews.map(r => r.actor.resultPath).join(', ') : '',
        best ? 'Retain the current best prior round and its selection manifest for possible restore: ' + best.build.capture.manifest : '',
        'Save only the curation outputs and write the review request per review-protocol.md. Round ' + round + '. Return BUILD with request, capture, snapshot and selection data.',
        'This is off-scene curation. Stage entry snapshot: ' + researchEntry.snapshot + '. Save versioned copies of selection.json and a cols:5 selection board. Use the selection board as capture.sheet, selection manifest as capture.manifest, and reference board as compare. Put the SELECTION object in data; record the capture conditions and every evidence path in the review request. No Unity scene changes are needed; use the stage snapshot for the scene.',
      ].join('\n\n'), BUILD, { writer: true }),
    }
    const gate = await visualStage(st)
    selection = gate?.data || null
  }
  if (STOPPED) return stoppedResult()

  // ================================================================ 3. NORMALIZATION (parallel off-Unity, then single Unity importer)
  let norm = []
  if (shouldRun('normalization') && !(stageDone.normalization && !ONLY.has('normalization'))) {
    phase('Normalization')
    const normalizationEntry = await openStage('normalization')
    if (!normalizationEntry?.ok) return { status: 'blocked', stage: 'normalization', problems: ['entry snapshot failed'] }
    if (!selection) selection = await run('load selection', 'ROLE: read-only helper. ' + CTX + '\nRead ' + JOB + '/research/selection.json and return it as SELECTION JSON (file=' + JOB + '/research/selection.json, board=' + JOB + '/research/selection_board.png).', SELECTION)
    const items = ((selection && selection.selected) || []).concat(((selection && selection.procedural) || []).map(p => ({ key: p.key, assetId: slug(p.key).replace(/-/g, '_'), source: 'procedural', spec: p.spec })))
    const PAR = Math.max(1, Math.min(4, (pre && pre.parallelBlender) || 2))
    for (let i = 0; i < items.length; i += PAR) {
      const chunk = items.slice(i, i + PAR)
      const got = await pipeline(chunk, it => run('normalize ' + it.assetId, [
        'ROLE: asset normalizer for "' + it.assetId + '". ' + READONLY, CTX, RULES,
        'Section "3. normalization" in ' + SKILL + '/references/stages.md. Item: ' + JSON.stringify(it),
        it.source === 'procedural'
          ? 'Model it procedurally/custom: write a Blender bmesh/bpy script in ' + JOB + '/staging/' + it.assetId + '/build.py that builds the mesh + Principled materials to the spec (real metres, clean topology, UVs), run it headless (blender -b --factory-startup --python build.py) saving a .blend, then run normalize_asset.py on that .blend. Match the art bible material vocabulary; use Poly Haven texture sets (assets.py ph-get --type textures) if surfaces need them.'
          : 'Download into ' + JOB + '/staging/' + it.assetId + '/src (python -I ' + SKILL + '/scripts/assets.py ph-get --type models --fmt gltf --res ' + (it.texRes >= 2048 ? '2k' : '1k') + ' | sf-get), then normalize.',
        'Normalize: "' + (BLENDER || 'blender.exe') + '" -b --factory-startup --python ' + SKILL + '/scripts/normalize_asset.py -- --input <file> --out ' + JOB + '/staging/' + it.assetId + '/out --id ' + it.assetId + ' --target-height ' + (it.targetHeight || 0) + ' --max-tris ' + (it.maxTris || 20000) + ' --max-tex ' + (it.texRes || P.texProp) + '  (omit --target-height if 0/unknown and the source has real-world scale).',
        'Resume: if ' + JOB + '/staging/' + it.assetId + '/out/manifest.json already exists and its preview.png passes the check below, reuse it instead of redoing the work.',
        'Look at out/preview.png: correct object, believable, materials present, no broken normals. Fix and rerun if not (max 2 retries). Return NORM JSON (manifest = absolute path of out/manifest.json).'].join('\n\n'), NORM))
      norm = norm.concat(got.filter(Boolean))
    }
    const okNorm = norm.filter(n => n.ok)
    log('normalized ' + okNorm.length + '/' + items.length)
    await visualStage({
      id: 'normalization', phase: 'Normalization', title: 'Import + lineup review', spec: '3. normalization', entrySnapshot: normalizationEntry.snapshot,
      captureArgs: 'viewSet:"lineup", neutralLight:true, avatarProxy:false',
      task: 'Import these normalized assets with env_harness import_model (one call each, maxTextureSize from the manifest texRes; collider:true for floors/large furniture): ' + JSON.stringify(okNorm.map(n => ({ assetId: n.assetId, manifest: n.manifest }))) + '. Then env_harness lineup and capture with viewSet "lineup". Failed normalizations: ' + JSON.stringify(norm.filter(n => !n.ok).map(n => n.assetId)) + ' - retry them yourself (headless Blender) or record them in data.missing.',
      reviewFocus: 'Lineup of every asset (front + back views) next to each other: consistent scale, facing +Z, material/value consistency, any style outlier, missing/black textures. Sizes are in the lineup data of the capture manifest and selection.json targetHeight.',
    })
  }
  if (STOPPED) return stoppedResult()

  // ================================================================ 4-10. VISUAL SCENE STAGES (single writer, sequential)
  const STAGES = [
    { id: 'blockout', phase: 'Blockout', title: 'Blockout & camera rig', spec: '4. blockout', captureArgs: 'neutralLight:true',
      task: 'Build the shell/terrain and proxies from art/art_bible.md + art/asset_plan.json; write ' + JOB + '/views.json (Warudo framings + 2 establishing + top; see Capture.View fields name/auto/position/lookAt/fov) - keep the default warudo_* auto views and add establishing views that show the space.',
      reviewFocus: 'Scale vs 1.6 m avatar proxy, composition of each warudo_* view, clear negative space behind the head, depth layers, matches reference layout/mood.' },
    { id: 'assembly', phase: 'Assembly', title: 'Asset assembly & set dressing', spec: '5. assembly', captureArgs: 'neutralLight:true',
      task: 'Place the imported prefabs (Assets/' + ENV + '/Prefabs) with env_harness place in a few batched calls, replace proxies, finish the shell, dress clusters, remove proxies.',
      reviewFocus: 'Completeness vs asset_plan, grounding, intersections, density, storytelling clusters, repetition, avatar zone.' },
    { id: 'materials', phase: 'Materials', title: 'Materials & texture harmonization', spec: '6. materials', captureArgs: 'neutralLight:true',
      reviewFocus: 'Palette vs board, PBR plausibility in the gray sheet, tiling/stretching, texel density consistency, outliers.' },
    { id: 'shaders', phase: 'Shaders', title: 'Specialty shaders (BiRP)', spec: '7. shaders', captureArgs: 'neutralLight:true',
      task: 'Before editing any shader load the shader-art-coding skill if it is installed. Use its techniques, then hand-port the GLSL to ShaderLab CG/HLSL in Unity 2021.3 Built-in RP. Keep every shader and its shipped dependencies under ' + MOD + '.',
      reviewFocus: 'Glass/foliage/emissive/sky surfaces read correctly; audit lists no unsupported shaders; no pink/black; no sorting errors.' },
    { id: 'lighting', phase: 'Lighting', title: 'Lighting, sky dome & bake', spec: '8. lighting',
      task: 'If RAM is tight, close headless Blender processes before baking (never close the user\'s apps without need; report if Warudo is open). Poll bake_status until done; failed bakes must be retried with lower settings, never reported as done.',
      reviewFocus: 'Value structure in gray sheet, mood vs board, contrast, leaks, lightmap blotches/seams, overexposure (clippedFrac), avatar face zone lit.' },
    { id: 'vfx', phase: 'VFX', title: 'Atmosphere & VFX', spec: '9. vfx',
      reviewFocus: 'Adds mood, subtle, nothing distracting behind the avatar, within budget.' },
    { id: 'optimization', phase: 'Optimization', title: 'Optimization (no visual regression)', spec: '10. optimization',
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
      id: 'export', phase: 'Export & Warudo validation', title: 'Build .warudo and validate in Warudo', spec: '11. export + warudo_validation', gate: 'warudo_validation', strict: true,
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
    'ROLE: Codex production reporter. ' + READONLY, CTX,
    'Write ' + JOB + '/REPORT.md: per stage status/score/rounds/unresolved issues (from state.json and these results: ' + JSON.stringify(Object.fromEntries(Object.entries(results).map(([stage, summary]) => [stage, summary.status]))) + '), final audit stats vs budget, the .warudo path and size, Warudo validation outcome and final ledger status, every project/global setting touched, asset ledger with source/author/licence (from staging/*/src/SOURCE.json + selection.json) and write the same credits to ' + PROJECT + '/' + MOD + '/CREDITS.txt. Embed links to the final capture sheets.',
    'Return {"report": path, "summary": 5-line plain summary, "warudoFile": path or "", "openIssues": number}.'].join('\n\n'),
    S({ report: STR, summary: STR, warudoFile: STR, openIssues: NUM }))
  return { status: report ? (STOPPED ? 'stopped_after' : 'done') : 'blocked', env: ENV, jobDir: JOB, report, results }
}

const outcome = await runProduction()
const stageStates = Object.entries(outcome.results || {}).map(([stage, result]) => stage + '=' + result.status)
log(['Warudo environment production: ' + outcome.status, outcome.stage, ...stageStates, ...(outcome.problems || []), outcome.report?.report].filter(Boolean).join(' | '))
