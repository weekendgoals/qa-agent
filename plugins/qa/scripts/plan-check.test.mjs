import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkPlan, Refused } from './plan-check.mjs'

const WELL_FORMED_PASS = 'ct_' + 'A'.repeat(43)
const passValue = {
  name: 'testPass', value: WELL_FORMED_PASS, pattern: '^ct_[A-Za-z0-9_-]{43}$',
  validator: 'src/contracts/test-pass.ts:14',
}
const key = {
  name: 'publicKey', value: 'pk_live_examplekey00000000000000', pattern: '^pk_(live|test)_[A-Za-z0-9]{8,64}$',
  validator: 'src/contracts/session.ts:6',
}
const session = {
  id: 'q1', for: ['c1'], method: 'POST', url: '<API>/api/sessions',
  body: { apiKey: '{publicKey}', test: '{testPass}' }, expect: 403,
}
const config = { id: 'q0', for: ['r1'], method: 'GET', url: '<API>/api/config?apiKey={publicKey}', expect: 200 }
const plan = {
  layer: 'api',
  checks: [{ id: 'c1', claim: 'a never-minted pass opens no test session' }],
  regression: { id: 'r1', claim: 'the live config still answers' },
  values: [passValue, key, { name: 'password', env: 'ACME_PASSWORD' }],
  requests: [config, session],
  shapeChecks: [{ request: 'q0', status: 200 }],
  shapeChecksSkipped: [{ endpoint: 'POST <API>/api/sessions', why: 'opens a session; the check itself' }],
}
const refused = (p, match) => assert.throws(() => checkPlan(p), (e) => e instanceof Refused && match.test(e.message))

test('a plan whose values match the code and whose endpoints are shape-checked passes', () => {
  assert.deepEqual(checkPlan(plan), { values: 3, requests: 2, endpoints: 2, shapeChecked: 1 })
})

test('a made-up value that the product would drop as malformed is refused', () => {
  refused({ ...plan, values: [{ ...passValue, value: 'ct_' + 'a1'.repeat(20) }, key] }, /testPass does not match .*must still be well-formed/)
})

test('a value malformed on purpose must say why and must not match', () => {
  refused({ ...plan, values: [{ ...passValue, value: 'nope', malformedOnPurpose: true }, key] }, /needs a why/)
  refused({ ...plan, values: [{ ...passValue, malformedOnPurpose: true, why: 'malformed input' }, key] }, /matches/)
  assert.ok(checkPlan({ ...plan, values: [{ ...passValue, value: 'nope', malformedOnPurpose: true, why: 'the check is about malformed input' }, key] }))
})

test('a value needs the pattern and where the code defines it', () => {
  refused({ ...plan, values: [{ ...key, pattern: undefined }, passValue] }, /needs the pattern/)
  refused({ ...plan, values: [{ ...key, validator: 'session.ts' }, passValue] }, /"<file>:<line>"/)
  refused({ ...plan, values: [{ name: 'password', env: 'ACME_PASSWORD', value: 'x' }, key, passValue] }, /never written as value/)
})

test('a doubled slash after <API> is refused', () => {
  refused({ ...plan, requests: [{ ...config, url: '<API>//api/config' }, session] }, /"\/\/" in the path/)
})

test('a placeholder the plan does not define is refused', () => {
  refused({ ...plan, requests: [config, { ...session, body: { apiKey: '{apiKey}' } }] }, /\{apiKey\} is not one of the plan's values/)
})

test('every check of an api plan has a request, and every request names real checks', () => {
  refused({ ...plan, requests: [config] }, /check c1 has no request/)
  refused({ ...plan, requests: [config, { ...session, for: ['c9'] }] }, /"c9", which is not a check/)
})

test('an endpoint with no shape check and no reason is refused', () => {
  refused({ ...plan, shapeChecksSkipped: [] }, /no shape check for POST <API>\/api\/sessions/)
})

test('a shape check that got another status than the plan expects is refused', () => {
  refused({ ...plan, shapeChecks: [{ request: 'q0', status: 404 }] }, /got 404, the plan expects 200/)
  assert.ok(checkPlan({ ...plan, requests: [{ ...config, expect: '2xx' }, session], shapeChecks: [{ request: 'q0', status: 201 }] }))
})

test('a browser plan needs no requests', () => {
  assert.ok(checkPlan({ layer: 'browser', checks: [{ id: 'c1', claim: 'the list shows it' }] }))
})
