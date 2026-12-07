#!/usr/bin/env node
// Turns the judge's results into the comment that is posted and the move that
// is proposed, and refuses a verdict the results do not support.
//
// Input, a JSON file:
// {
//   "mode": "verify" | "reproduce",
//   "ticket": {"tracker": "github" | "jira" | …, "id": "PROJ-178", "title": "…",
//              "moves": true},             // the profile's Writing section says its tickets are moved
//   "verdict": "VERIFIED" | "REOPENED" | "REPRODUCED" | "NOT REPRODUCED" | "INCONCLUSIVE",
//   "target": {"name": "local", "commit": "0a1b2c3d"},
//   "onBehalfOf": "Sam",
//   "proposed": false,                     // true on an unattended run
//   "checks": [{"id": "c1", "claim": "…", "result": "pass" | "fail" | "unknown",
//               "evidence": ["c1-page.md: …"], "why": "…", "regression": false}],
//   "steps": ["…"],                        // reproduce: the steps as driven
//   "reason": "…",                         // INCONCLUSIVE: what was in the way
//   "notCovered": ["…"],                   // parts of the ticket this run did not check
//   "byPerson": [{"who": "Sam", "when": "2026-12-05", "what": "…"}], // what a person reported checking
//   "alsoSeen": ["…"],
//   "setup": {"how": "reused" | "built" | "build failed",  // the test data a setup adapter gave
//             "name": "…", "id": "…", "created": ["…"]}    // (reference/setup.md); created: every id a build made
// }
// Output, JSON on stdout: {"comment": "…", "move": "close" | "reopen" | "none"}

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const VERDICTS = {
  verify: ['VERIFIED', 'REOPENED', 'INCONCLUSIVE'],
  reproduce: ['REPRODUCED', 'NOT REPRODUCED', 'INCONCLUSIVE'],
}
const SECRET = /(eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|AKIA[0-9A-Z]{16}|gh[pousr]_\w{20,}|sk-ant-[\w-]{20,}|xox[abprs]-[\w-]{10,}|Bearer\s+[\w.~+/-]{20,})/

export class Refused extends Error {}

function need(condition, message) {
  if (!condition) throw new Refused(message)
}

export function compose(run) {
  const { mode, ticket, verdict, target, checks = [] } = run
  need(VERDICTS[mode], `mode must be verify or reproduce, not "${mode}"`)
  need(VERDICTS[mode].includes(verdict), `"${verdict}" is not a ${mode} verdict`)
  need(ticket?.id && ticket?.tracker, 'the ticket needs an id and a tracker')
  need(target?.name && target?.commit, 'the target needs a name and the commit it ran')
  need(run.onBehalfOf, 'onBehalfOf is missing: a verdict is recorded for a named person')

  for (const check of checks) {
    need(['pass', 'fail', 'unknown'].includes(check.result), `check ${check.id}: result "${check.result}"`)
    need(check.result === 'unknown' || check.evidence?.length, `check ${check.id} is ${check.result} with no evidence`)
  }
  const own = checks.filter((c) => !c.regression)
  const all = (list, result) => list.length > 0 && list.every((c) => c.result === result)
  const any = (list, result) => list.some((c) => c.result === result)

  if (verdict === 'VERIFIED') {
    need(all(own, 'pass'), 'VERIFIED needs every check to pass')
    need(all(checks.filter((c) => c.regression), 'pass'), 'VERIFIED needs the regression check to pass')
  }
  if (verdict === 'REOPENED') need(any(checks, 'fail'), 'REOPENED needs a check that failed on evidence')
  if (verdict === 'REPRODUCED') {
    need(any(own, 'pass'), 'REPRODUCED needs evidence that the problem showed')
    need(run.steps?.length, 'REPRODUCED needs the steps as driven')
  }
  if (verdict === 'NOT REPRODUCED') need(all(own, 'fail'), 'NOT REPRODUCED needs every check judged at the right place')
  if (verdict === 'INCONCLUSIVE') need(run.reason, 'INCONCLUSIVE needs the reason: what was in the way')

  const mark = { pass: mode === 'verify' ? 'holds' : 'showed', fail: mode === 'verify' ? 'does not hold' : 'did not show', unknown: 'could not be told' }
  const lines = [`QA verdict${run.proposed ? ' (proposed, not yet confirmed by a person)' : ''}: ${verdict}`, '']
  lines.push(`Checked on ${target.name} at ${String(target.commit).slice(0, 8)}.`)
  if (run.setup) lines.push(setupLine(run.setup))
  if (verdict === 'INCONCLUSIVE') lines.push('', `Not tested: ${run.reason}`)
  if (checks.length) {
    lines.push('')
    for (const check of checks) {
      lines.push(`- ${check.regression ? 'Nearby check' : 'Check'}: ${check.claim}: ${mark[check.result]}.${check.why ? ' ' + check.why : ''}`)
      for (const item of check.evidence ?? []) lines.push(`  - ${item}`)
    }
  }
  if (run.byPerson?.length) {
    lines.push('', 'Checked by a person, not by this run:')
    for (const item of run.byPerson) {
      need(item.who && item.what, 'each byPerson entry needs who and what')
      lines.push(`- ${item.who}${item.when ? ` (${item.when})` : ''}: ${item.what}`)
    }
  }
  if (run.notCovered?.length) {
    lines.push('', 'Not covered by this run:')
    for (const item of run.notCovered) lines.push(`- ${item}`)
  }
  if (run.steps?.length) {
    lines.push('', 'Steps:')
    run.steps.forEach((step, k) => lines.push(`${k + 1}. ${step}`))
  }
  if (run.alsoSeen?.length) {
    lines.push('', 'Also seen, not part of this verdict:')
    for (const item of run.alsoSeen) lines.push(`- ${item}`)
  }
  lines.push('', `Recorded by the QA agent on ${run.onBehalfOf}'s behalf.`)

  const comment = lines.join('\n')
  need(!SECRET.test(comment), 'the comment holds something shaped like a token; remove it from the evidence lines')

  const moves = ticket.moves === true && !run.proposed && mode === 'verify'
  const move = !moves ? 'none' : verdict === 'VERIFIED' ? 'close' : verdict === 'REOPENED' ? 'reopen' : 'none'
  return { comment, move }
}

// Every id a build made goes in the comment, so a person can find what the run left behind.
function setupLine({ how, name, id, created = [] }) {
  need(['reused', 'built', 'build failed'].includes(how), `setup.how is reused, built or build failed, not "${how}"`)
  need(Array.isArray(created), 'setup.created lists ids')
  if (how === 'build failed') {
    return created.length ? `Test data: the build failed; it left ${created.join(', ')}.` : 'Test data: the build failed before creating anything.'
  }
  need(name && id, `setup ${how}: name the fixture and give its id`)
  if (how === 'reused') return `Test data: the existing fixture "${name}" (${id}).`
  const rest = created.filter((c) => c !== id)
  return `Test data: built for this run, "${name}" (${id})${rest.length ? `; also created ${rest.join(', ')}` : ''}. It stays for later runs.`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const file = process.argv[2]
    if (!file) throw new Refused('usage: verdict.mjs <verdict.json>')
    process.stdout.write(JSON.stringify(compose(JSON.parse(readFileSync(file, 'utf8'))), null, 2) + '\n')
  } catch (error) {
    process.stderr.write(`refused: ${error.message}\n`)
    process.exit(1)
  }
}
