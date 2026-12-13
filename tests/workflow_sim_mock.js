// Fake workflow globals for tests/workflow_sim.mjs (SCN and args are defined before this file is prepended).
const calls = [], logs = [], prompts = {}
const review = score => ({ pass: score >= 7.5, score, verdict: 'PASS', criteria: [], issues: [], issue_checks: [], deferred_summary: {}, evidenceComplete: true })
const agent = async (prompt, o) => {
  const l = o.label; calls.push(l + ' [' + o.model + '/' + o.effort + ']'); prompts[l] = prompt
  if (l === 'preflight') return { env: { ok: true, projectRoot: 'C:/p', skillDir: 'C:/p/skill', backend: 'claude', scultaCmd: SCN === 'noSculta' ? '' : 'npx -y sculta-3d', blenderExe: 'C:/blender.exe', problems: [] }, ok: true, problems: [], completedStages: [], parallelBlender: 2, sketchfabDownload: false }
  if (l === 'creative direction') return { direction: 'direction.md' }
  if (l.startsWith('research ')) return { category: 'x', file: 'f', items: [] }
  if (l.startsWith('normalize ')) return { assetId: 'a', ok: true, manifest: 'm' }
  if (SCN === 'capped' && l.startsWith('lighting build r0')) return { status: 'continue', summary: 's', progress: 'progress.md' }
  if (l.includes(' build r') || l.includes('curation')) return { status: 'ok', summary: 's', capture: { sheet: 's.png', manifest: 'm.json', runtimeViews: ['w.jpg'] },
    precheck: { ok: !(SCN === 'precheck' && l.startsWith('lighting build r0')), blockers: 1, file: 'precheck.json', issues: [{ severity: 'blocker', view: 'v', evidence: 'magenta' }] },
    auditOk: true, snapshot: 'snap', request: 'req.json',
    data: { categories: ['furniture', 'decor'], file: 'sel.json', board: 'b.png', selected: [{ key: 'chair', assetId: 'chair' }], procedural: [{ key: 'rug', spec: 'flat' }], warudoFile: 'x.warudo', outsideModDependencies: [] } }
  if (l.includes('review')) return review(SCN === 'slow' && l.startsWith('assembly') ? (l.endsWith('r0') ? 7.0 : 7.1) : 8)
  if (l.includes('checkpoint')) return { ok: true, status: 'passed', openBlocking: [] }
  if (l === 'report') return { report: 'REPORT.md', summary: 's', warudoFile: 'x', openIssues: 0 }
  return null
}
const pipeline = async (xs, f) => Promise.all(xs.map(f))
const phase = () => {}
const log = m => logs.push(m)
