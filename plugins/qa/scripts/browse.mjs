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
//     {"save": "c1"}                                       // evidence for check c1
//   ]
// }
// Every value of an environment variable a step names, and of each name in
// QA_AGENT_SECRET_KEYS (comma-separated), is replaced by <NAME> in what is saved.
// A target is {"role", "name"} | {"label"} | {"text"} | {"placeholder"} | {"testId"} | {"css"}.
// Playwright is loaded from QA_BROWSER_DIR (default /opt/qa-browser, where the
// cloud environment's setup script installs it), else from the usual places.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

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

async function main() {
  const [journeyFile, out] = process.argv.slice(2)
  if (!journeyFile || !out) throw new Error('usage: browse.mjs <journey.json> <evidence folder>')
  const journey = JSON.parse(readFileSync(journeyFile, 'utf8'))
  for (const step of journey.steps ?? []) if (step.env) secretNames.add(step.env)
  mkdirSync(out, { recursive: true })
  const log = (line) => appendFileSync(join(out, 'steps.md'), scrub(line) + '\n')

  const { chromium } = loadPlaywright()
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: journey.viewport ?? { width: 1440, height: 900 } })
  const dialogs = []
  const consoleLines = []
  page.on('dialog', async (d) => { dialogs.push(`${d.type()}: ${d.message()}`); await d.dismiss() })
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleLines.push(`${m.type()}: ${m.text()}`) })
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`))
  page.on('requestfailed', (r) => consoleLines.push(`requestfailed: ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ''}`))
  page.on('response', (r) => { if (r.status() >= 400) consoleLines.push(`http ${r.status()}: ${r.request().method()} ${r.url()}`) })

  let n = 0
  try {
    for (const step of journey.steps) {
      n += 1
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
      else if (step.scrollTo) { await locate(page, step.scrollTo).first().scrollIntoViewIfNeeded(); log(`${n}. scroll to ${describe(step.scrollTo)}`) }
      else if (step.save) {
        const id = step.save
        writeFileSync(join(out, `${id}-page.md`), scrub(`# ${id}: ${page.url()}\n\n${await page.locator('body').ariaSnapshot()}\n`))
        await page.screenshot({ path: join(out, `${id}-page.png`), fullPage: step.fullPage ?? true })
        if (dialogs.length) writeFileSync(join(out, `${id}-dialogs.md`), scrub(dialogs.join('\n') + '\n'))
        writeFileSync(join(out, `${id}-console.md`), scrub((consoleLines.join('\n') || 'none') + '\n'))
        log(`${n}. saved ${id}-page.md, ${id}-page.png (${page.url()})`)
      }
      else throw new Error(`step ${n}: unknown step ${JSON.stringify(step)}`)
    }
  } catch (error) {
    const name = `blocked-step-${n}`
    try {
      writeFileSync(join(out, `${name}.md`), scrub(`# Blocked at step ${n}: ${page.url()}\n\n${error.message}\n\n${await page.locator('body').ariaSnapshot()}\n`))
      await page.screenshot({ path: join(out, `${name}.png`), fullPage: true })
    } catch {}
    log(`${n}. BLOCKED: ${error.message}`)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { process.stderr.write(scrub(`browse: ${e.message}\n`)); process.exit(1) })
}
