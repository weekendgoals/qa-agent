import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), '../reference/schedule-template.md')

test('the schedule template is complete and every placeholder in the prompt is declared', () => {
  const text = readFileSync(TEMPLATE, 'utf8')
  const block = JSON.parse(/```json qa-schedule\n([\s\S]*?)```/.exec(text)[1])
  for (const key of ['product', 'name', 'cron', 'model', 'repository', 'connectors', 'allowedTools', 'environmentVariables', 'placeholders']) assert.ok(block[key], `missing ${key}`)
  const prompt = /~~~~text\n([\s\S]*?)~~~~/.exec(text)?.[1]
  assert.ok(prompt, 'no ~~~~text prompt block')
  const used = new Set([...prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))
  assert.deepEqual([...used].sort(), Object.keys(block.placeholders).sort())
  for (const name of block.connectors) assert.match(name, /^[A-Za-z0-9_-]+$/, 'a connector name is letters, digits, - and _')
  for (const tool of block.allowedTools.filter((t) => t.startsWith('mcp__'))) assert.ok(block.connectors.includes(tool.split('__')[1]), `${tool} needs its connector in connectors`)
})
