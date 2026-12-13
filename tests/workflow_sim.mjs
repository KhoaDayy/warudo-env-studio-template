// Runs the workflow with fake agents to check control flow and agent counts (no Unity, no model calls).
//   node tests/workflow_sim.mjs <scenario> '<args json>'   -> prints {calls, logs}
// Scenarios: pass (every reviewer scores 8), slow (assembly gains only 0.1 per fix round), precheck (lighting r0 fails precheck),
// capped (the lighting r0 builder asks for a continuation every time).
import fs from 'node:fs'; import path from 'node:path'; import url from 'node:url'; import os from 'node:os'
const [scenario = 'pass', argsJson = '{"brief":"cozy study"}'] = process.argv.slice(2)
const here = path.dirname(url.fileURLToPath(import.meta.url))
const wf = fs.readFileSync(path.join(here, '..', '.claude', 'workflows', 'warudo-env-production.js'), 'utf8')
const src = 'const SCN = ' + JSON.stringify(scenario) + '\nconst args = ' + argsJson + '\n' +
  fs.readFileSync(path.join(here, 'workflow_sim_mock.js'), 'utf8') +
  wf.replace('export const meta', 'const meta') + '\nconsole.log(JSON.stringify({ calls, logs, normalizePrompt: prompts["normalize rug"] || "", prompts }))\n'
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wfsim-')), 'wf.mjs')
fs.writeFileSync(tmp, src)
await import(url.pathToFileURL(tmp).href)
