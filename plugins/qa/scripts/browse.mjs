#!/usr/bin/env node
// Drives a headless Chromium through one journey and saves what each step
// shows, for a session that has no browser tool (the cloud run). The driver
// writes the journey as JSON; this saves the evidence files the driver's
// instructions name (<id>-page.md, <id>-page.png, <id>-dialogs.md) plus
// <id>-console.md, and appends every action to steps.md.
//
//   node browse.mjs <journey.json> <evidence folder>
//
// Journey:
// {
//   "viewport": {"width": 1440, "height": 900},          // optional
//   "steps": [
//     {"goto": "https://staging.example.com/"},
//     {"fill": {"label": "Email"}, "env": "ACME_EMAIL"},      // a secret: named, never written
//     {"fill": {"label": "Password"}, "env": "ACME_PASSWORD"},
//     {"click": {"role": "button", "name": "Sign in"}},
//     {"waitFor": {"text": "Forms"}},
//     {"fill": {"placeholder": "Search"}, "value": "seal"},
//     {"press": "Enter"},
//     {"wait": 1500},
//     {"upload": {"label": "Attach a photo"}, "file": "fixtures/upload/qa-test-photo.png"},
//     {"save": "c1"}                                       // evidence for check c1
//   ],
//   "signOut": [                                          // runs last, whatever happened
//     {"goto": "https://staging.example.com/account"},
//     {"click": {"role": "button", "name": "Account menu"}},
//     {"click": {"role": "menuitem", "name": "Sign out"}},
//     {"waitFor": {"label": "Email"}}
//   ]
// }
// A target is {"role", "name"} | {"label"} | {"text"} | {"placeholder"} | {"testId"} | {"css"}.
// "upload" puts a file in a file input. The file must be inside the run folder
// (the evidence folder's parent) or the plugin's fixtures/ folder; a path that
// starts "fixtures/" is the plugin's, any other relative path is the run
// folder's. Any other path is refused, so a journey cannot send a local file.
// "signOut" is a list of steps run after the journey, in a finally, whether it
// finished or was blocked, before the browser closes; then it waits for the
// requests those steps started (a sign-out request is often not awaited by the
// page). steps.md gets each sign-out step, every request it sent other than a
// GET with its status, and "signed out" or "SIGN-OUT FAILED" (a step that
// failed, or a request refused, failed or still open after 10 s). A journey that
// fills a secret ("env") signs in, so it is refused without a "signOut".
// Every value of an environment variable a step names, and of each name in
// QA_AGENT_SECRET_KEYS (comma-separated), is replaced by <NAME> in what is saved.
// Nothing saved is overwritten: when a save or a blocked step would write a
// file that is already there (a journey run again), the earlier files of that
// id move to earlier/<k>/ in the evidence folder first, and steps.md says so.
// Playwright is loaded from QA_BROWSER_DIR (default /opt/qa-browser, where the
// cloud environment's setup script installs it), else from the usual places.

import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SECRET = /(eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|Bearer\s+[\w.~+/-]{20,}|[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws)/gi

function loadPlaywright() {
  for (const dir of [process.env.QA_BROWSER_DIR, '/opt/qa-browser', process.cwd()].filter(Boolean)) {
    try { return createRequire(join(dir, 'package.json'))('playwright') } catch {}
  }
  throw new Error('playwright is not installed: run the qa-agent environment setup script, or npm install playwright in QA_BROWSER_DIR')
}

const secretNames = new Set((process.env.QA_AGENT_SECRET_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean))

export function scrub(text, names = secretNames) {
  let out = String(text).replace(/\x1b\[[0-9;]*m/g, '').replace(SECRET, '<redacted>')
  for (const name of names) {
    const value = process.env[name]
    if (value && value.length >= 4) out = out.split(value).join(`<${name}>`)
  }
  return out
}

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url))

// The file an upload step may send, or an error: only a file inside the run
// folder or the plugin's fixtures, after following links.
export function uploadPath(file, evidenceDir) {
  if (typeof file !== 'string' || !file) throw new Error('upload needs file')
  const run = resolve(dirname(resolve(evidenceDir)))
  const wanted = isAbsolute(file) ? file : file.startsWith('fixtures/') ? join(FIXTURES, '..', file) : join(run, file)
  let real
  try { real = realpathSync(wanted) } catch { throw new Error(`upload file ${file} does not exist`) }
  for (const [root, shown] of [[run, '<run>'], [FIXTURES, '<plugin>/fixtures']]) {
    let base
    try { base = realpathSync(root) } catch { continue }
    const rel = relative(base, real)
    if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return { path: real, shown: `${shown}/${rel}` }
  }
  throw new Error(`upload file ${file} is outside the run folder and the plugin's fixtures`)
}

function locate(page, t) {
  if (t.role) return page.getByRole(t.role, t.name ? { name: t.name, exact: t.exact ?? false } : {})
  if (t.label) return page.getByLabel(t.label, { exact: t.exact ?? false })
  if (t.placeholder) return page.getByPlaceholder(t.placeholder)
  if (t.testId) return page.getByTestId(t.testId)
  if (t.text) return page.getByText(t.text, { exact: t.exact ?? false })
  if (t.css) return page.locator(t.css)
  throw new Error(`no target in ${JSON.stringify(t)}`)
}

const describe = (t) => JSON.stringify(t)

// Moves the files of one save (or one blocked step) that an earlier journey
// wrote into earlier/<k>/, so a journey run again never overwrites evidence.
export function keepEarlier(out, id, log) {
  const names = ['page.md', 'page.png', 'dialogs.md', 'console.md', 'md', 'png']
    .map((end) => (end.includes('.') ? `${id}-${end}` : `${id}.${end}`))
    .filter((name) => existsSync(join(out, name)))
  if (!names.length) return
  let k = 1
  while (existsSync(join(out, 'earlier', String(k)))) k += 1
  mkdirSync(join(out, 'earlier', String(k)), { recursive: true })
  for (const name of names) renameSync(join(out, name), join(out, 'earlier', String(k), name))
  log(`kept the earlier ${names.join(', ')} in earlier/${k}/`)
}

async function act(page, step, label, out, log, dialogs, consoleLines) {
  const n = label
  if (step.goto) { const r = await page.goto(step.goto, { waitUntil: 'networkidle' }); log(`${n}. open ${step.goto} (${r?.status() ?? 'no response'})`) }
  else if (step.click) { await locate(page, step.click).first().click({ timeout: step.timeout ?? 30000 }); log(`${n}. click ${describe(step.click)}`) }
  else if (step.fill) {
    const value = step.env ? process.env[step.env] : step.value
    if (value === undefined) throw new Error(`step ${n}: ${step.env ? `environment variable ${step.env} is not set` : 'fill needs value or env'}`)
    await locate(page, step.fill).first().fill(String(value), { timeout: step.timeout ?? 30000 })
    log(`${n}. fill ${describe(step.fill)} with ${step.env ? `$${step.env}` : JSON.stringify(step.value)}`)
  }
  else if (step.select) { await locate(page, step.select).first().selectOption(step.value); log(`${n}. select ${JSON.stringify(step.value)} in ${describe(step.select)}`) }
  else if (step.press) { await page.keyboard.press(step.press); log(`${n}. press ${step.press}`) }
  else if (step.waitFor) { await locate(page, step.waitFor).first().waitFor({ timeout: step.timeout ?? 30000 }); log(`${n}. wait for ${describe(step.waitFor)}`) }
  else if (step.wait) { await page.waitForTimeout(step.wait); log(`${n}. wait ${step.wait} ms`) }
  else if (step.upload) {
    const file = uploadPath(step.file, out)
    await locate(page, step.upload).first().setInputFiles(file.path, { timeout: step.timeout ?? 30000 })
    log(`${n}. upload ${file.shown} to ${describe(step.upload)}`)
  }
  else if (step.scrollTo) { await locate(page, step.scrollTo).first().scrollIntoViewIfNeeded(); log(`${n}. scroll to ${describe(step.scrollTo)}`) }
  else if (step.save) {
    const id = step.save
    keepEarlier(out, id, log)
    writeFileSync(join(out, `${id}-page.md`), scrub(`# ${id}: ${page.url()}\n\n${await page.locator('body').ariaSnapshot()}\n`))
    await page.screenshot({ path: join(out, `${id}-page.png`), fullPage: step.fullPage ?? true })
    if (dialogs.length) writeFileSync(join(out, `${id}-dialogs.md`), scrub(dialogs.join('\n') + '\n'))
    writeFileSync(join(out, `${id}-console.md`), scrub((consoleLines.join('\n') || 'none') + '\n'))
    log(`${n}. saved ${id}-page.md, ${id}-page.png (${page.url()})`)
  }
  else throw new Error(`step ${n}: unknown step ${JSON.stringify(step)}`)
}

const pathOf = (url) => { try { return new URL(url).pathname } catch { return '?' } }

// Runs one journey with the given Playwright chromium and writes the evidence
// into out. Exported so the tests can drive it with a stand-in browser.
export async function runJourney(journey, out, chromium) {
  for (const step of [...(journey.steps ?? []), ...(journey.signOut ?? [])]) if (step.env) secretNames.add(step.env)
  const signsIn = journey.steps.some((step) => step.fill && step.env)
  if (signsIn && !(Array.isArray(journey.signOut) && journey.signOut.length)) {
    throw new Error('this journey signs in (it fills a secret) and has no "signOut" steps')
  }
  mkdirSync(out, { recursive: true })
  const log = (line) => appendFileSync(join(out, 'steps.md'), scrub(line) + '\n')

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: journey.viewport ?? { width: 1440, height: 900 } })
  const dialogs = []
  const consoleLines = []
  // While signing out: the requests the sign-out steps started, those still
  // open, what each non-GET one got, and whether one of those failed. Only
  // these count: a request the journey started earlier is not the sign-out's.
  let signingOut = null
  page.on('dialog', async (d) => { dialogs.push(`${d.type()}: ${d.message()}`); await d.dismiss() })
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleLines.push(`${m.type()}: ${m.text()}`) })
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`))
  page.on('request', (r) => { signingOut?.started.add(r); signingOut?.pending.add(r) })
  page.on('requestfinished', (r) => signingOut?.pending.delete(r))
  page.on('requestfailed', (r) => {
    consoleLines.push(`requestfailed: ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ''}`)
    if (!signingOut?.started.has(r)) return
    signingOut.pending.delete(r)
    if (r.method() !== 'GET') { signingOut.lines.push(`${r.method()} ${pathOf(r.url())} failed: ${r.failure()?.errorText ?? 'no answer'}`); signingOut.failed = true }
  })
  page.on('response', (r) => {
    if (r.status() >= 400) consoleLines.push(`http ${r.status()}: ${r.request().method()} ${r.url()}`)
    if (signingOut?.started.has(r.request()) && r.request().method() !== 'GET') {
      signingOut.lines.push(`${r.request().method()} ${pathOf(r.url())} ${r.status()}`)
      if (r.status() >= 400) signingOut.failed = true
    }
  })

  let n = 0
  try {
    for (const step of journey.steps) {
      n += 1
      await act(page, step, n, out, log, dialogs, consoleLines)
    }
  } catch (error) {
    const name = `blocked-step-${n}`
    try {
      keepEarlier(out, name, log)
      writeFileSync(join(out, `${name}.md`), scrub(`# Blocked at step ${n}: ${page.url()}\n\n${error.message}\n\n${await page.locator('body').ariaSnapshot()}\n`))
      await page.screenshot({ path: join(out, `${name}.png`), fullPage: true })
    } catch {}
    log(`${n}. BLOCKED: ${error.message}`)
    process.exitCode = 1
  } finally {
    if (journey.signOut?.length) {
      signingOut = { started: new Set(), pending: new Set(), lines: [], failed: false }
      let s = 0
      let failure = null
      try {
        for (const step of journey.signOut) {
          s += 1
          await act(page, step, `sign-out ${s}`, out, log, dialogs, consoleLines)
        }
      } catch (error) {
        failure = `at sign-out step ${s}: ${error.message}`
      }
      try {
        for (let waited = 0; signingOut.pending.size && waited < 10000; waited += 100) await page.waitForTimeout(100)
      } catch {}
      for (const r of signingOut.pending) signingOut.lines.push(`${r.method()} ${pathOf(r.url())} still open after 10 s`)
      for (const line of signingOut.lines) log(`sign-out request: ${line}`)
      if (!failure && signingOut.pending.size) failure = 'a sign-out request was not answered'
      if (!failure && signingOut.failed) failure = 'a sign-out request did not succeed'
      if (failure) { log(`SIGN-OUT FAILED ${failure}`); process.exitCode = 1 }
      else log('signed out')
    }
    await browser.close()
  }
}

async function main() {
  const [journeyFile, out] = process.argv.slice(2)
  if (!journeyFile || !out) throw new Error('usage: browse.mjs <journey.json> <evidence folder>')
  const journey = JSON.parse(readFileSync(journeyFile, 'utf8'))
  const { chromium } = loadPlaywright()
  await runJourney(journey, out, chromium)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { process.stderr.write(scrub(`browse: ${e.message}\n`)); process.exit(1) })
}
