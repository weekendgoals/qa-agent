#!/usr/bin/env node
// Refuses a plan whose requests would be thrown away as malformed before they
// reach the rule a check is about. Run it after writing plan.json and before
// sending the driver; fix the plan until it passes.
//
//   node plan-check.mjs <plan.json>
//
// What it reads from the plan (besides the fields pipeline.md step 3 lists):
// {
//   "values": [                               // every key, id, pass or token the plan uses
//     {"name": "testPass", "value": "ct_…",
//      "pattern": "^ct_[A-Za-z0-9_-]{43}$", "flags": "",   // copied from the code
//      "validator": "src/contracts/test-pass.ts:14",
//      "malformedOnPurpose": false, "why": "…"},           // why: only when malformed on purpose
//     {"name": "password", "env": "ACME_PASSWORD"}       // a secret: named, never written
//   ],
//   "requests": [                             // api layer: every request the driver sends
//     {"id": "q1", "for": ["c1"],              // the checks it is evidence for; [] = shape check only
//      "method": "POST", "url": "<API>/api/sessions",     // <API> has no trailing slash
//      "headers": {"Origin": "https://app.example.com"},
//      "body": {"apiKey": "{publicKey}", "test": "{testPass}"},
//      "expect": 403}                         // a status (403) or a class ("2xx")
//   ],
//   "shapeChecks": [{"request": "q0", "status": 200}],      // sent by the orchestrator before the driver
//   "shapeChecksSkipped": [{"endpoint": "POST <API>/api/chat", "why": "uses the model"}]
// }
// Output: "plan ok: …" on stdout, or "refused: …" on stderr and exit 1.

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export class Refused extends Error {}

function need(condition, message) {
  if (!condition) throw new Refused(message)
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const PLACEHOLDER = /\{([A-Za-z][\w-]*)\}/g

export const endpointOf = (request) => `${request.method} ${request.url.split('?')[0]}`

function statusMatches(expect, status) {
  if (typeof expect === 'number') return expect === status
  const cls = /^([1-5])xx$/.exec(String(expect ?? ''))
  return cls !== null && Math.floor(status / 100) === Number(cls[1])
}

function checkValue(v) {
  need(typeof v?.name === 'string' && v.name, 'every value needs a name')
  if (v.env !== undefined) {
    need(typeof v.env === 'string' && /^[A-Z][A-Z0-9_]*$/.test(v.env), `value ${v.name}: env must name an environment variable`)
    need(v.value === undefined, `value ${v.name}: a secret is named with env, never written as value`)
    return
  }
  need(typeof v.value === 'string', `value ${v.name}: needs value (or env for a secret)`)
  need(typeof v.pattern === 'string' && v.pattern, `value ${v.name}: needs the pattern the product checks it against, copied from the code`)
  need(typeof v.validator === 'string' && /^[^\s:]+:\d+$/.test(v.validator), `value ${v.name}: validator must be "<file>:<line>" where the pattern is defined`)
  let re
  try { re = new RegExp(v.pattern, v.flags ?? '') } catch (e) { throw new Refused(`value ${v.name}: pattern does not compile: ${e.message}`) }
  if (v.malformedOnPurpose) {
    need(typeof v.why === 'string' && v.why, `value ${v.name}: malformed on purpose needs a why`)
    need(!re.test(v.value), `value ${v.name}: marked malformed on purpose but matches ${v.pattern}`)
  } else {
    need(re.test(v.value), `value ${v.name} does not match ${v.pattern} (${v.validator}): the product would drop it as malformed and the check would prove nothing. A value meant to be refused by a rule (never minted, expired, another customer's) must still be well-formed.`)
  }
}

function checkRequest(r, ids, values) {
  need(typeof r?.id === 'string' && r.id, 'every request needs an id')
  need(METHODS.includes(r.method), `request ${r.id}: method must be one of ${METHODS.join(', ')}`)
  need(typeof r.url === 'string' && (r.url.startsWith('<API>/') || r.url.startsWith('https://')),
    `request ${r.id}: url must start with "<API>/" or "https://"`)
  const path = r.url.split('?')[0].replace(/^https:\/\//, '').replace(/^<API>/, '')
  need(!path.includes('//'), `request ${r.id}: "//" in the path (${r.url}); <API> is written without its trailing slash`)
  need(Array.isArray(r.for), `request ${r.id}: for lists the checks it is evidence for ([] for a shape check only)`)
  for (const id of r.for) need(ids.has(id), `request ${r.id}: for names "${id}", which is not a check in the plan`)
  need(r.expect !== undefined && (typeof r.expect === 'number' || /^[1-5]xx$/.test(String(r.expect))),
    `request ${r.id}: expect is the status the plan expects (403) or its class ("2xx")`)
  const text = JSON.stringify([r.url, r.headers ?? {}, r.body ?? null])
  for (const [, name] of text.matchAll(PLACEHOLDER)) {
    need(values.has(name), `request ${r.id}: {${name}} is not one of the plan's values`)
  }
}

export function checkPlan(plan) {
  const checks = [...(plan?.checks ?? []), ...(plan?.regression ? [plan.regression] : [])]
  need(plan?.checks?.length, 'the plan has no checks')
  const ids = new Set(checks.map((c) => c.id))

  const values = plan.values ?? []
  need(Array.isArray(values), 'values must be a list')
  values.forEach(checkValue)
  const names = new Set(values.map((v) => v.name))
  need(names.size === values.length, 'two values share a name')

  const requests = plan.requests ?? []
  need(Array.isArray(requests), 'requests must be a list')
  if (plan.layer === 'api') need(requests.length, 'an api plan lists the requests the driver sends')
  requests.forEach((r) => checkRequest(r, ids, names))
  const byId = new Map(requests.map((r) => [r.id, r]))
  need(byId.size === requests.length, 'two requests share an id')

  if (plan.layer === 'api') {
    for (const c of checks) need(requests.some((r) => r.for.includes(c.id)), `check ${c.id} has no request that is evidence for it`)
  }

  const shapeChecks = plan.shapeChecks ?? []
  const skipped = plan.shapeChecksSkipped ?? []
  for (const s of shapeChecks) {
    const r = byId.get(s.request)
    need(r, `shape check names request "${s.request}", which is not in requests`)
    need(Number.isInteger(s.status), `shape check ${s.request}: status is the status it got, a number`)
    need(statusMatches(r.expect, s.status),
      `shape check ${s.request} got ${s.status}, the plan expects ${r.expect}: the request is wrong (a 404 is usually the path, a 400 the shape). Fix the plan, not the expectation, unless the code says otherwise.`)
  }
  for (const s of skipped) need(typeof s?.endpoint === 'string' && typeof s.why === 'string' && s.why, 'a skipped shape check needs an endpoint and a why')

  const endpoints = [...new Set(requests.map(endpointOf))]
  const checked = new Set(shapeChecks.map((s) => endpointOf(byId.get(s.request))))
  for (const e of endpoints) {
    need(checked.has(e) || skipped.some((s) => s.endpoint === e),
      `no shape check for ${e}: send one harmless request to it before the driver, or list it in shapeChecksSkipped with why`)
  }

  return { values: values.length, requests: requests.length, endpoints: endpoints.length, shapeChecked: checked.size }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const file = process.argv[2]
    if (!file) throw new Refused('usage: plan-check.mjs <plan.json>')
    const s = checkPlan(JSON.parse(readFileSync(file, 'utf8')))
    process.stdout.write(`plan ok: ${s.values} values, ${s.requests} requests, ${s.shapeChecked} of ${s.endpoints} endpoints shape-checked\n`)
  } catch (error) {
    process.stderr.write(`refused: ${error.message}\n`)
    process.exit(1)
  }
}
