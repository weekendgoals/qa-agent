#!/usr/bin/env node
// Prints the current six-digit code of an authenticator-app (TOTP, RFC 6238)
// secret, so a test account with an authenticator second factor can sign in
// unattended. The secret is the text under the QR code; it is read from the
// environment variable named on the command line and never printed.
//
//   CODE=$(node totp.mjs ACME_TOTP_SECRET)
//
// Then fill it like any secret: browse.mjs {"fill": {...}, "env": "CODE"}.

import { createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32(text) {
  const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
  let bits = ''
  for (const ch of clean) {
    const v = BASE32.indexOf(ch)
    if (v < 0) throw new Error('the secret is not base32 (letters A-Z and digits 2-7)')
    bits += v.toString(2).padStart(5, '0')
  }
  const bytes = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

export function totp(key, { time = Date.now(), step = 30, digits = 6, algorithm = 'sha1' } = {}) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / step)))
  const mac = createHmac(algorithm, key).update(counter).digest()
  const offset = mac[mac.length - 1] & 0x0f
  const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits
  return String(n).padStart(digits, '0')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const name = process.argv[2]
  const secret = name ? process.env[name] : undefined
  if (!name || !secret) {
    process.stderr.write(`usage: totp.mjs <ENV_VAR>; ${name ? `${name} is not set` : 'name the variable that holds the secret'}\n`)
    process.exit(2)
  }
  try {
    process.stdout.write(totp(base32(secret)) + '\n')
  } catch (error) {
    process.stderr.write(`refused: ${error.message}\n`)
    process.exit(1)
  }
}
