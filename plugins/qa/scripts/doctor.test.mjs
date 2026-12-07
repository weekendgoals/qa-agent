import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { check, initLogin, loginFromEnv, parseEnvFile, profiles, profilesDir, quote, readBlock, Refused } from './doctor.mjs'

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '../examples/profiles')

const block = {
  product: 'demo',
  repository: 'example/demo',
  tracker: 'github',
  targets: [{ name: 'staging', url: 'https://staging.example.test', check: '/health', default: true }],
  login: { file: '~/.config/qa-agent/demo.env', keys: ['DEMO_EMAIL', 'DEMO_PASSWORD', 'DEMO_TOTP_SECRET'] },
  secondFactor: { kind: 'totp', key: 'DEMO_TOTP_SECRET' },
  tools: ['gh'],
}
const md = (b) => `# Profile\n\n\`\`\`json qa-setup\n${JSON.stringify(b, null, 2)}\n\`\`\`\n`
const refused = (fn, match) => assert.throws(fn, (e) => e instanceof Refused && match.test(e.message))

test('the example profile has a valid qa-setup block', () => {
  assert.deepEqual(profiles(EXAMPLES).map((b) => b.product), ['acme-shop'])
})

test('profiles come from QA_AGENT_PROFILES, else .qa/profiles at the top of the repository', () => {
  assert.equal(profilesDir({ QA_AGENT_PROFILES: EXAMPLES }), EXAMPLES)
  const repo = mkdtempSync(join(tmpdir(), 'repo-'))
  execFileSync('git', ['init', '-q', repo])
  assert.equal(profilesDir({}, repo).endsWith(join('.qa', 'profiles')), true)
  refused(() => profiles(join(repo, '.qa', 'profiles')), /no profiles in/)
})

test('a block that would mislead the checks is refused', () => {
  assert.equal(readBlock(md(block)).product, 'demo')
  refused(() => readBlock('# no block'), /no qa-setup block/)
  refused(() => readBlock(md({ ...block, repository: 'https://github.com/example/demo' })), /owner\/name/)
  refused(() => readBlock(md({ ...block, targets: [{ name: 'x', url: 'http://plain.test' }] })), /https address/)
  refused(() => readBlock(md({ ...block, targets: [{ name: 'x', url: 'https://a.test/path' }] })), /no path/)
  refused(() => readBlock(md({ ...block, secondFactor: { kind: 'sms' } })), /none, totp or person/)
  refused(() => readBlock(md({ ...block, tickets: '^(#' })), /not a valid regular expression/)
  refused(() => readBlock(md({ ...block, secondFactor: { kind: 'totp', key: 'OTHER' } })), /belongs in login.keys/)
})

test('init adds the missing keys empty, keeps every value, and makes the file private', () => {
  const home = mkdtempSync(join(tmpdir(), 'doctor-'))
  const first = initLogin(block, { home })
  assert.deepEqual(first.added, block.login.keys)
  assert.equal(statSync(first.file).mode & 0o777, 0o600)
  writeFileSync(first.file, 'DEMO_EMAIL="qa@example.test"\nDEMO_PASSWORD=\n', { mode: 0o644 })
  const again = initLogin(block, { home })
  assert.deepEqual(again.added, ['DEMO_TOTP_SECRET'])
  assert.deepEqual(again.empty, ['DEMO_PASSWORD', 'DEMO_TOTP_SECRET'])
  assert.equal(parseEnvFile(readFileSync(again.file, 'utf8')).DEMO_EMAIL, 'qa@example.test')
  assert.equal(statSync(again.file).mode & 0o777, 0o600)
})

const awkward = `a\\b "c" $HOME \`x\` it's`

test('a cloud run writes the login file from its environment, and a value survives being written again', () => {
  const home = mkdtempSync(join(tmpdir(), 'doctor-'))
  const r = loginFromEnv(block, { home, env: { DEMO_EMAIL: 'qa@example.test', DEMO_PASSWORD: awkward } })
  assert.deepEqual(r.written, ['DEMO_EMAIL', 'DEMO_PASSWORD'])
  assert.deepEqual(r.missing, ['DEMO_TOTP_SECRET'])
  loginFromEnv(block, { home, env: {} })
  loginFromEnv(block, { home, env: {} })
  assert.equal(parseEnvFile(readFileSync(r.file, 'utf8')).DEMO_PASSWORD, awkward)
})

test('sourcing the login file in a shell gives every value back unchanged', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'doctor-')), 'login.env')
  writeFileSync(file, `V=${quote(awkward)}\n`)
  const out = execFileSync('bash', ['-c', 'set -a; . "$1"; printf %s "$V"', 'bash', file]).toString()
  assert.equal(out, awkward)
})

test('an existing login file with a loose mode is made private', () => {
  const home = mkdtempSync(join(tmpdir(), 'doctor-'))
  const { file } = initLogin(block, { home })
  writeFileSync(file, 'DEMO_EMAIL=\n', { mode: 0o644 })
  chmodSync(file, 0o644)
  loginFromEnv(block, { home, env: { DEMO_PASSWORD: 'p' } })
  assert.equal(statSync(file).mode & 0o777, 0o600)
})

const deps = (over = {}) => ({
  home: mkdtempSync(join(tmpdir(), 'doctor-')),
  env: {},
  fetch: async () => ({ status: 200 }),
  run: () => 0,
  browserDirs: [],
  ...over,
})

test('check reports what is missing, never a value', async () => {
  const d = deps()
  initLogin(block, { home: d.home, env: { DEMO_EMAIL: 'qa@example.test', DEMO_PASSWORD: 'hunter2' } })
  const r = await check(block, d)
  const by = Object.fromEntries(r.checks.map((c) => [c.name, c]))
  assert.equal(by['login values set'].ok, false)
  assert.match(by['login values set'].detail, /empty: DEMO_TOTP_SECRET/)
  assert.equal(by['authenticator secret'].ok, false)
  assert.equal(r.ok, false)
  assert.ok(!JSON.stringify(r).includes('hunter2'))
})

test('a product with every value set, its default target up and gh signed in passes', async () => {
  const d = deps({ env: { DEMO_EMAIL: 'e', DEMO_PASSWORD: 'p', DEMO_TOTP_SECRET: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' } })
  const r = await check(block, d)
  assert.equal(r.ok, true, JSON.stringify(r.checks.filter((c) => !c.ok)))
})

test('gh is checked by reading the product repository over REST, not gh auth status', async () => {
  const calls = []
  const env = { DEMO_EMAIL: 'e', DEMO_PASSWORD: 'p', DEMO_TOTP_SECRET: 'GEZDGNBVGY3TQOJQ' }
  const restOnly = (cmd, args) => { calls.push([cmd, ...args]); return cmd === 'gh' && args[0] === 'auth' ? 1 : 0 }
  const r = await check(block, deps({ env, run: restOnly }))
  assert.equal(r.checks.find((c) => c.name === 'gh signed in').ok, true)
  assert.deepEqual(calls.find((c) => c[0] === 'gh'), ['gh', 'api', 'repos/example/demo', '--silent'])
})

test('a default target that is down, or gh signed out, fails the check', async () => {
  const env = { DEMO_EMAIL: 'e', DEMO_PASSWORD: 'p', DEMO_TOTP_SECRET: 'GEZDGNBVGY3TQOJQ' }
  const down = await check(block, deps({ env, fetch: async () => { throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }) } }))
  assert.match(down.checks.find((c) => c.name === 'staging answers').detail, /ENOTFOUND/)
  assert.equal(down.ok, false)
  const signedOut = await check(block, deps({ env, run: () => 1 }))
  assert.equal(signedOut.ok, false)
})

test('a product whose second factor needs a person says so without failing', async () => {
  const b = { ...block, login: { ...block.login, keys: ['DEMO_EMAIL'] }, secondFactor: { kind: 'person' }, tools: [] }
  const r = await check(b, deps({ env: { DEMO_EMAIL: 'e' } }))
  assert.equal(r.ok, true)
  assert.match(r.checks.find((c) => c.name === 'second factor').detail, /a person signs in/)
})
