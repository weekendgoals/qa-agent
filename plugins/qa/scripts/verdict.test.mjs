import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compose, Refused } from './verdict.mjs'

const base = {
  mode: 'verify',
  ticket: { tracker: 'jira', id: 'PROJ-1', title: 'A card', moves: true },
  target: { name: 'local', commit: '0a1b2c3daa' },
  onBehalfOf: 'Sam',
}
const pass = { id: 'c1', claim: 'the row shows the rule', result: 'pass', evidence: ['c1-page.md: the row'] }
const nearby = { id: 'r1', claim: 'the other row is unchanged', result: 'pass', evidence: ['r1-page.md: row'], regression: true }
const fail = { id: 'c2', claim: 'the button is enabled', result: 'fail', evidence: ['c2-page.png: greyed out'] }
const unknown = { id: 'c3', claim: 'the list is sorted', result: 'unknown' }

test('a verified card is closed, and the comment says who it was recorded for', () => {
  const out = compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby] })
  assert.equal(out.move, 'close')
  assert.match(out.comment, /^QA verdict: VERIFIED/)
  assert.match(out.comment, /on Sam's behalf/)
  assert.match(out.comment, /at 0a1b2c3d\./)
})

test('what a person checked is recorded as theirs, and must name them', () => {
  const out = compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby], byPerson: [{ who: 'Sam', when: '2026-12-05', what: 'the link worked' }] })
  assert.match(out.comment, /Checked by a person, not by this run:\n- Sam \(2026-12-05\): the link worked/)
  assert.throws(() => compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby], byPerson: [{ what: 'it worked' }] }), /who and what/)
})

test('what the run did not check is listed in the comment', () => {
  const out = compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby], notCovered: ['the e-mail with the link'] })
  assert.match(out.comment, /Not covered by this run:\n- the e-mail with the link/)
})

test('the test data a setup adapter gave is named, with every id a build created', () => {
  const built = compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby], setup: { how: 'built', name: 'QA discount store', id: 'f1', created: ['f1', 'd1'] } })
  assert.match(built.comment, /Test data: built for this run, "QA discount store" \(f1\); also created d1\./)
  const reused = compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby], setup: { how: 'reused', name: 'QA discount store', id: 'f1' } })
  assert.match(reused.comment, /Test data: the existing fixture "QA discount store" \(f1\)\./)
  const failed = compose({ ...base, verdict: 'INCONCLUSIVE', reason: 'needs setup: a store with a discount; the build failed at publish', setup: { how: 'build failed', created: ['f2'] } })
  assert.match(failed.comment, /Test data: the build failed; it left f2\./)
  assert.throws(() => compose({ ...base, verdict: 'VERIFIED', checks: [pass, nearby], setup: { how: 'built', name: 'QA X' } }), /give its id/)
})

test('a failed check on evidence reopens', () => {
  assert.equal(compose({ ...base, verdict: 'REOPENED', checks: [pass, fail] }).move, 'reopen')
})

test('verdicts the results do not support are refused', () => {
  const refused = (run, match) => assert.throws(() => compose({ ...base, ...run }), (e) => e instanceof Refused && match.test(e.message))
  refused({ verdict: 'VERIFIED', checks: [pass, unknown, nearby] }, /every check/)
  refused({ verdict: 'VERIFIED', checks: [pass] }, /regression/)
  refused({ verdict: 'REOPENED', checks: [pass, unknown] }, /failed on evidence/)
  refused({ verdict: 'VERIFIED', checks: [{ ...pass, evidence: [] }, nearby] }, /no evidence/)
  refused({ verdict: 'INCONCLUSIVE', checks: [unknown] }, /reason/)
  refused({ verdict: 'REPRODUCED', checks: [pass] }, /not a verify verdict/)
})

test('nothing moves when inconclusive, unattended, on a tracker whose tickets are not moved, or reproducing', () => {
  const checks = [pass, nearby]
  assert.equal(compose({ ...base, verdict: 'INCONCLUSIVE', reason: 'sign-in is out of reach', checks: [unknown] }).move, 'none')
  assert.equal(compose({ ...base, verdict: 'VERIFIED', checks, proposed: true }).move, 'none')
  assert.equal(compose({ ...base, verdict: 'VERIFIED', checks, ticket: { tracker: 'jira', id: 'PROJ-12' } }).move, 'none')
  const reproduced = compose({ ...base, mode: 'reproduce', verdict: 'REPRODUCED', checks: [pass], steps: ['Open the form', 'Press Save'] })
  assert.equal(reproduced.move, 'none')
  assert.match(reproduced.comment, /1\. Open the form\n2\. Press Save/)
})

test('a comment that carries a token is refused', () => {
  const leaking = { ...pass, evidence: ['c1-response.json: Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345'] }
  assert.throws(() => compose({ ...base, verdict: 'VERIFIED', checks: [leaking, nearby] }), /token/)
})
