import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scrub } from './browse.mjs'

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
