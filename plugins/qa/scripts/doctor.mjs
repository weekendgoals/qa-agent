#!/usr/bin/env node
// Checks that this machine (or a cloud session) is ready to test a product,
// and prepares the private file its test login lives in. What a product needs
// comes from the "qa-setup" block in its profile, so nothing here names a
// product, a tracker or an address. Profiles are read from $QA_AGENT_PROFILES,
// else from .qa/profiles/ at the top of the git repository the command runs in.
//
//   node doctor.mjs check [product…]    every check, for the named products (default: all)
//   node doctor.mjs init <product>      creates the login file with empty keys to fill in
//   node doctor.mjs from-env [product…] writes the login file from environment variables (cloud runs)
//
// Prints one JSON object. Never prints a secret: only whether each is set.
// Exit 0: everything needed passed; 1: something needed failed; 2: usage.
//
// The block, in the profile (a fenced code block whose info string is "json qa-setup"):
// {
//   "product": "acme-shop",
//   "repository": "acme/shop",                    // where its fixes land; gh is checked by reading it
//   "tracker": "github",                          // or "jira", "linear", an MCP server's name, …
//   "tickets": "^#\\d+$",                          // the ticket ids this profile answers for (a regular expression)
//   "targets": [{"name": "staging", "url": "https://…", "check": "/health", "default": true}],
//   "login": {"file": "~/.config/qa-agent/acme-staging.env", "keys": ["ACME_EMAIL", "ACME_PASSWORD"]},
//   "secondFactor": {"kind": "none" | "totp" | "person", "key": "ACME_TOTP_SECRET"},
//   "tools": ["gh"],                              // command-line tools a run needs
//   "setupAdapter": "tools/qa-setup/setup.mjs"    // optional, relative to the product's repository
// }

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { base32 } from './totp.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
/** Where profiles live: $QA_AGENT_PROFILES, else .qa/profiles at the top of the current git repository. */
export function profilesDir(env = process.env, cwd = process.cwd()) {
  if (env.QA_AGENT_PROFILES) return resolve(env.QA_AGENT_PROFILES)
  let top = cwd
  try { top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch {}
  return join(top, '.qa', 'profiles')
}

export class Refused extends Error {}
const need = (condition, message) => { if (!condition) throw new Refused(message) }

/** The qa-setup block of one profile's Markdown, checked. */
export function readBlock(markdown, source = 'profile') {
  const m = /```json qa-setup\n([\s\S]*?)```/.exec(markdown)
  need(m, `${source} has no qa-setup block`)
  let block
  try { block = JSON.parse(m[1]) } catch (error) { throw new Refused(`${source}: the qa-setup block is not JSON (${error.message})`) }
  need(typeof block.product === 'string' && /^[a-z0-9-]+$/.test(block.product), `${source}: product is a lower-case name`)
  if (block.tickets !== undefined) {
    need(typeof block.tickets === 'string', `${source}: tickets is a regular expression, as a string`)
    try { new RegExp(block.tickets) } catch { throw new Refused(`${source}: tickets is not a valid regular expression`) }
  }
  need(block.repository === undefined || /^[\w.-]+\/[\w.-]+$/.test(block.repository), `${source}: repository is owner/name`)
  need(Array.isArray(block.targets) && block.targets.length > 0, `${source}: targets lists at least one place to test`)
  for (const t of block.targets) need(typeof t.name === 'string' && /^https:\/\/[^/]+$/.test(t.url ?? ''), `${source}: each target has a name and an https address with no path`)
  if (block.login) need(typeof block.login.file === 'string' && Array.isArray(block.login.keys), `${source}: login has a file and its keys`)
  const kind = block.secondFactor?.kind ?? 'none'
  need(['none', 'totp', 'person'].includes(kind), `${source}: secondFactor.kind is none, totp or person`)
  need(kind !== 'totp' || typeof block.secondFactor.key === 'string', `${source}: a totp second factor names the key that holds its secret`)
  need(kind !== 'totp' || block.login?.keys.includes(block.secondFactor.key), `${source}: the totp key belongs in login.keys`)
  return block
}

export function profiles(dir = profilesDir()) {
  need(existsSync(dir), `no profiles in ${dir}: run /qa:setup new, or set QA_AGENT_PROFILES`)
  return readdirSync(dir).filter((f) => f.endsWith('.md'))
    .map((f) => readBlock(readFileSync(join(dir, f), 'utf8'), f))
}

export const expand = (p, home = homedir()) => (p.startsWith('~/') ? join(home, p.slice(2)) : p)

/**
 * KEY=value lines, read the way a shell reads them when the file is sourced
 * (`set -a; . file`): 'single quotes' are literal, "double quotes" undo
 * \\ \" \$ and \`. Comments and blank lines are ignored.
 */
export function parseEnvFile(text) {
  const vars = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m) continue
    const raw = m[2]
    if (/^'.*'$/.test(raw)) vars[m[1]] = raw.slice(1, -1).replace(/'\\''/g, "'")
    else if (/^".*"$/.test(raw)) vars[m[1]] = raw.slice(1, -1).replace(/\\([\\"$`])/g, '$1')
    else vars[m[1]] = raw
  }
  return vars
}

/** A value quoted so that sourcing the file in a shell gives it back unchanged, and parseEnvFile does too. */
export const quote = (v) => `'${v.replace(/'/g, "'\\''")}'`

/** Writes the login file private: an existing file is restricted before anything is written to it. */
function writePrivate(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  if (existsSync(file)) chmodSync(file, 0o600)
  writeFileSync(file, text, { mode: 0o600 })
  chmodSync(file, 0o600)
}

/** Adds the keys the file lacks, empty; keeps every value already there. Mode 600. */
export function initLogin(block, { home = homedir(), env = {} } = {}) {
  need(block.login, `${block.product} has no login file to prepare`)
  const file = expand(block.login.file, home)
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const have = parseEnvFile(text)
  const added = []
  const lines = text === '' ? [`# Test login for ${block.product}. Private: never commit, never paste into a chat.`] : [text.replace(/\n+$/, '')]
  for (const key of block.login.keys) {
    if (key in have) continue
    lines.push(env[key] ? `${key}=${quote(env[key])}` : `${key}=`)
    added.push(key)
  }
  writePrivate(file, lines.join('\n') + '\n')
  return { file, added, empty: block.login.keys.filter((k) => !(have[k] || env[k])) }
}

/** Fills the file from the environment (a cloud run's variables): a set variable wins over an empty line. */
export function loginFromEnv(block, { home = homedir(), env = process.env } = {}) {
  need(block.login, `${block.product} has no login file`)
  const file = expand(block.login.file, home)
  const have = existsSync(file) ? parseEnvFile(readFileSync(file, 'utf8')) : {}
  const merged = { ...have }
  for (const key of block.login.keys) if (env[key]) merged[key] = env[key]
  writePrivate(file, [`# Test login for ${block.product}, written from the environment.`, ...Object.entries(merged).map(([k, v]) => `${k}=${quote(v)}`)].join('\n') + '\n')
  return { file, written: block.login.keys.filter((k) => merged[k]), missing: block.login.keys.filter((k) => !merged[k]) }
}

/**
 * Every check for one product. `deps` lets the tests replace the network and
 * the command line.
 */
export async function check(block, deps = {}) {
  const { home = homedir(), env = process.env, fetch: f = fetch, run = defaultRun, repo = process.cwd(), browserDirs } = deps
  const checks = []
  const add = (name, ok, detail, needed = true) => checks.push({ name, ok, needed, detail })

  const [major] = process.versions.node.split('.').map(Number)
  add('node 22 or newer', major >= 22, `node ${process.versions.node}`)

  if (block.login) {
    const file = expand(block.login.file, home)
    const vars = existsSync(file) ? parseEnvFile(readFileSync(file, 'utf8')) : {}
    const from = (k) => (env[k] ? 'environment' : vars[k] ? 'file' : null)
    const missing = block.login.keys.filter((k) => !from(k))
    add('login file', existsSync(file) || missing.length === 0, existsSync(file) ? block.login.file : `${block.login.file} does not exist: run doctor.mjs init ${block.product}`)
    if (existsSync(file)) {
      const mode = statSync(file).mode & 0o777
      add('login file is private', (mode & 0o077) === 0, `mode ${mode.toString(8)}${mode & 0o077 ? `: run chmod 600 ${block.login.file}` : ''}`)
    }
    add('login values set', missing.length === 0, missing.length ? `empty: ${missing.join(', ')}` : `${block.login.keys.length} set (${block.login.keys.map((k) => `${k} from ${from(k)}`).join(', ')})`)
    const sf = block.secondFactor ?? { kind: 'none' }
    if (sf.kind === 'totp') {
      const secret = env[sf.key] || vars[sf.key]
      let ok = false
      try { ok = Boolean(secret) && base32(secret).length >= 10 } catch { ok = false }
      add('authenticator secret', ok, ok ? `${sf.key} decodes` : `${sf.key} is empty or not base32 (the text under the QR code)`)
    }
  }
  if ((block.secondFactor?.kind ?? 'none') === 'person') {
    add('second factor', true, 'a person signs in: unattended runs cannot reach this product', false)
  }

  for (const t of block.targets) {
    const url = t.url + (t.check ?? '/')
    try {
      const res = await f(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      add(`${t.name} answers`, res.status < 500, `${t.url}${t.check ?? '/'}: ${res.status}`, Boolean(t.default))
    } catch (error) {
      add(`${t.name} answers`, false, `${t.url}${t.check ?? '/'}: ${error.cause?.code ?? error.name}`, Boolean(t.default))
    }
  }

  for (const tool of block.tools ?? []) {
    if (tool === 'gh') {
      // A REST read of the product's repository: what a run uses gh for. Not
      // `gh auth status`, which fails in a cloud session whose token reads
      // repositories over REST perfectly well.
      const args = block.repository ? ['api', `repos/${block.repository}`, '--silent'] : ['auth', 'status']
      const ok = run('gh', args) === 0
      const what = block.repository ? `reads ${block.repository}` : 'gh auth status'
      add('gh signed in', ok, ok ? `${what}: ok` : `${what} failed: run gh auth login, or check the token can read it`)
    } else {
      const ok = run(tool, ['--version']) === 0
      add(`${tool} installed`, ok, ok ? 'found' : `${tool} not found`)
    }
  }

  const dirs = browserDirs ?? [env.QA_BROWSER_DIR, '/opt/qa-browser', process.cwd()].filter(Boolean)
  const browser = dirs.some((dir) => { try { createRequire(join(dir, 'noop.js')).resolve('playwright'); return true } catch { return false } })
  add('browser helper', browser, browser ? 'playwright found for browse.mjs' : 'no playwright for browse.mjs: a session with the Playwright MCP needs none; a cloud run gets it from cloud-setup.sh', false)

  if (block.setupAdapter) {
    const there = existsSync(join(repo, block.setupAdapter))
    add('test data script', there, there ? block.setupAdapter : `${block.setupAdapter} is not in this checkout: tickets that need new test data stay "needs setup"`, false)
  }

  return { product: block.product, ok: checks.every((c) => c.ok || !c.needed), checks }
}

function defaultRun(cmd, args) {
  try { execFileSync(cmd, args, { stdio: 'ignore', timeout: 15_000 }); return 0 } catch (error) { return error.status ?? 1 }
}

async function main(argv) {
  const [command, ...names] = argv
  const out = (o) => process.stdout.write(JSON.stringify(o, null, 2) + '\n')
  if (!['check', 'init', 'from-env'].includes(command) || (command === 'init' && names.length !== 1)) {
    process.stderr.write('usage: doctor.mjs check [product…] | init <product> | from-env [product…]\n')
    return 2
  }
  try {
    const all = profiles()
    const pick = names.length ? names.map((n) => all.find((b) => b.product === n) ?? (() => { throw new Refused(`no profile for "${n}"; there are ${all.map((b) => b.product).join(', ')}`) })()) : all
    if (command === 'init') { out({ ok: true, ...initLogin(pick[0]) }); return 0 }
    if (command === 'from-env') { const r = pick.filter((b) => b.login).map((b) => ({ product: b.product, ...loginFromEnv(b) })); out({ ok: r.every((x) => x.missing.length === 0), products: r }); return 0 }
    const results = []
    for (const b of pick) results.push(await check(b))
    out({ ok: results.every((r) => r.ok), products: results })
    return results.every((r) => r.ok) ? 0 : 1
  } catch (error) {
    out({ ok: false, refused: error.message })
    return 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((code) => process.exit(code))
