import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runJourney, scrub, uploadPath } from './browse.mjs'

test('evidence never carries the session, the API host or the login', () => {
  process.env.DEMO_PASSWORD = 'correct-horse-battery'
  process.env.DEMO_EMAIL = 'qa@example.test'
  const page = [
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345',
    'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl',
    'GET https://abc123def.lambda-url.eu-central-1.on.aws/api/accounts',
    'textbox "Password": correct-horse-battery',
    'signed in as qa@example.test',
    '\x1b[2mwaiting\x1b[22m',
  ].join('\n')
  const out = scrub(page, ['DEMO_PASSWORD', 'DEMO_EMAIL'])
  for (const leaked of ['abcdefghijklmnopqrstuvwxyz012345', 'eyJhbGci', 'lambda-url', 'correct-horse-battery', 'qa@example.test', '\x1b[']) {
    assert.ok(!out.includes(leaked), `${leaked} survived: ${out}`)
  }
  assert.match(out, /<DEMO_PASSWORD>/)
})

function runFolder() {
  const run = mkdtempSync(join(tmpdir(), 'qa-run-'))
  mkdirSync(join(run, 'evidence'))
  mkdirSync(join(run, 'setup'))
  writeFileSync(join(run, 'setup', 'note.txt'), 'an invented test fixture\n')
  return run
}

for (const [where, file, shown] of [
  ['the plugin fixtures', 'fixtures/upload/qa-test-photo.png', '<plugin>/fixtures/upload/qa-test-photo.png'],
  ['the run folder', 'setup/note.txt', '<run>/setup/note.txt'],
]) {
  test(`an upload from ${where} is accepted`, () => {
    const run = runFolder()
    assert.equal(uploadPath(file, join(run, 'evidence')).shown, shown)
  })
}

for (const [why, file] of [
  ['an absolute path elsewhere', '/etc/hosts'],
  ['a path that climbs out', '../../../../../../../../etc/hosts'],
  ['a link that points out', 'setup/out'],
]) {
  test(`an upload of ${why} is refused`, () => {
    const run = runFolder()
    symlinkSync('/etc/hosts', join(run, 'setup', 'out'))
    assert.throws(() => uploadPath(file, join(run, 'evidence')), /outside the run folder and the plugin's fixtures/)
  })
}

// A stand-in for Playwright's chromium. Clicking a control named "Sign out"
// sends DELETE /api/session, answered with the given status: at once, at the
// next wait (late), or never (status null). A control named "Missing" is not
// there. With stray, an answer 500 to a POST the journey sent earlier arrives
// first. The browser records when it was closed. Every page shows snapshot,
// and its screenshot holds the same text.
function fakeChromium({ status = 200, late = false, stray = false, snapshot = '- main' } = {}) {
  const done = []
  const handlers = {}
  const later = []
  const emit = (event, value) => handlers[event]?.(value)
  const page = {
    on: (event, fn) => { handlers[event] = fn },
    url: () => 'https://console.example.test/account',
    goto: async (url) => { done.push(`goto ${url}`); return { status: () => 200 } },
    getByRole: (role, { name }) => ({
      first: () => ({
        click: async () => {
          if (name === 'Missing') throw new Error('no such control')
          done.push(`click ${name}`)
          if (name !== 'Sign out') return
          if (stray) {
            const earlier = { method: () => 'POST', url: () => 'https://api.example.test/api/drafts', failure: () => null }
            emit('response', { status: () => 500, url: earlier.url, request: () => earlier })
          }
          const request = { method: () => 'DELETE', url: () => 'https://api.example.test/api/session', failure: () => null }
          emit('request', request)
          if (status === null) return
          const answer = () => {
            emit('response', { status: () => status, url: request.url, request: () => request })
            emit('requestfinished', request)
          }
          if (late) later.push(answer)
          else answer()
        },
      }),
    }),
    locator: () => ({ ariaSnapshot: async () => snapshot }),
    screenshot: async ({ path }) => writeFileSync(path, snapshot),
    waitForTimeout: async () => { later.splice(0).forEach((answer) => answer()) },
  }
  return { done, chromium: { launch: async () => ({ newPage: async () => page, close: async () => { done.push('close') } }) } }
}

const signOut = [{ click: { role: 'button', name: 'Account menu' } }, { click: { role: 'menuitem', name: 'Sign out' } }]

async function journeyLog(journey, browser) {
  const out = join(runFolder(), 'evidence')
  const exitCode = process.exitCode
  process.exitCode = undefined
  await runJourney(journey, out, browser.chromium)
  const failed = process.exitCode === 1
  process.exitCode = exitCode
  return { failed, steps: readFileSync(join(out, 'steps.md'), 'utf8') }
}

for (const [how, last, options] of [
  ['finishes', 'Open', {}],
  ['is blocked', 'Missing', {}],
  ['left a request open', 'Open', { stray: true }],
]) {
  test(`a journey that ${how} still signs out before the browser closes`, async () => {
    const browser = fakeChromium(options)
    const { steps } = await journeyLog({ steps: [{ goto: 'https://console.example.test/' }, { click: { role: 'button', name: last } }], signOut }, browser)
    assert.deepEqual(browser.done.slice(-3), ['click Account menu', 'click Sign out', 'close'])
    assert.match(steps, /sign-out request: DELETE \/api\/session 200\nsigned out\n$/)
  })
}

for (const [why, browser, steps, written] of [
  ['the server refuses it', fakeChromium({ status: 500 }), signOut, /DELETE \/api\/session 500\nSIGN-OUT FAILED a sign-out request did not succeed/],
  ['it is never answered', fakeChromium({ status: null }), signOut, /DELETE \/api\/session still open after 10 s\nSIGN-OUT FAILED a sign-out request was not answered/],
  ['a later step fails', fakeChromium({ late: true }), [...signOut, { click: { role: 'button', name: 'Missing' } }], /DELETE \/api\/session 200\nSIGN-OUT FAILED at sign-out step 3: no such control/],
]) {
  test(`a sign-out is written down as failed when ${why}`, async () => {
    const result = await journeyLog({ steps: [{ goto: 'https://console.example.test/' }], signOut: steps }, browser)
    assert.ok(result.failed)
    assert.equal(browser.done.at(-1), 'close')
    assert.match(result.steps, written)
  })
}

test('a journey that signs in without sign-out steps is refused before the browser starts', async () => {
  const { done, chromium } = fakeChromium()
  const journey = { steps: [{ fill: { label: 'Password' }, env: 'DEMO_PASSWORD' }] }
  await assert.rejects(runJourney(journey, join(runFolder(), 'evidence'), chromium), /signs in .* has no "signOut" steps/)
  assert.deepEqual(done, [])
})

test('a journey run again keeps the evidence the first run saved', async () => {
  const out = join(runFolder(), 'evidence')
  const exitCode = process.exitCode
  for (const [attempt, last] of [[1, 'Open'], [2, 'Missing'], [3, 'Missing']]) {
    const journey = { steps: [{ goto: 'https://console.example.test/' }, { save: 'c1' }, { click: { role: 'button', name: last } }] }
    await runJourney(journey, out, fakeChromium({ snapshot: `- attempt ${attempt}` }).chromium)
  }
  process.exitCode = exitCode
  for (const [file, attempt] of [
    ['earlier/1/c1-page.md', 1], ['earlier/1/c1-page.png', 1], ['earlier/2/c1-page.md', 2], ['earlier/2/c1-page.png', 2],
    ['earlier/3/blocked-step-3.md', 2], ['earlier/3/blocked-step-3.png', 2],
    ['c1-page.md', 3], ['c1-page.png', 3], ['blocked-step-3.md', 3], ['blocked-step-3.png', 3],
  ]) {
    assert.ok(existsSync(join(out, file)), `${file} is missing`)
    assert.match(readFileSync(join(out, file), 'utf8'), new RegExp(`- attempt ${attempt}`), `${file} is not attempt ${attempt}'s`)
  }
  assert.ok(existsSync(join(out, 'earlier/1/c1-console.md')))
  assert.match(readFileSync(join(out, 'steps.md'), 'utf8'), /kept the earlier c1-page.md, c1-page.png, c1-console.md in earlier\/1\//)
})
