import assert from 'node:assert/strict'
import { test } from 'node:test'
import { base32, totp } from './totp.mjs'

// RFC 6238, appendix B: the SHA-1 secret "12345678901234567890", 8 digits.
const key = Buffer.from('12345678901234567890')

test('codes match the RFC 6238 test vectors', () => {
  for (const [seconds, code] of [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'], [20000000000, '65353130']]) {
    assert.equal(totp(key, { time: seconds * 1000, digits: 8 }), code)
  }
})

test('a base32 secret as an authenticator app shows it decodes, spaces and case ignored', () => {
  assert.deepEqual(base32('gezd gnbv gy3t qojq gezd gnbv gy3t qojq'), key)
  assert.throws(() => base32('not-base32!'), /not base32/)
})

test('a code is six digits by default', () => {
  assert.match(totp(key, { time: 59_000 }), /^\d{6}$/)
})
