import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { parseDocument } from 'yaml'
import { apply } from '../src/compat/handoff.js'

const overlay = parseDocument(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')).toJS()
const disabledIds = overlay.filter(row => row.disabled === true).map(row => row.id)
const replacements = overlay.flatMap(row => row.insert ?? []).filter(row =>
  row.name.startsWith('dsh-brain-knowledge/compat-') && row.name !== 'dsh-brain-knowledge/compat-handoff',
)

function loaderEntry(id, fiber, disabled = true) {
  return { id, options: { id: id.split(':').at(-1) }, disabled, fiber }
}

function context(entries, provide, nested = []) {
  // Loader.entries() also includes other trees. Store keys are local to
  // this profile tree regardless of its host-assigned include prefix.
  const store = Object.fromEntries(entries.map(entry => [entry.options.id, entry]))
  return {
    loader: { entries: () => [...entries, ...nested] },
    fiber: { entry: { parent: { tree: { store } } } },
    provide,
  }
}

test('every replacement waits until the last real native provider finishes disposing', async () => {
  assert.equal(replacements.length, 7)
  assert.equal(disabledIds.length, replacements.length)
  const host = new Context()
  const releases = []
  const entries = disabledIds.map(id => {
    const fiber = host.plugin(ctx => {
      ctx.provide(id, {})
      ctx.effect(() => () => new Promise(resolve => releases.push(resolve)))
    })
    return loaderEntry('include:' + id, fiber)
  })
  await Promise.all(entries.map(entry => entry.fiber.await()))
  const retiring = Promise.all(entries.map(entry => entry.fiber.dispose()))
  const ready = []
  const run = apply(context(entries, key => ready.push(key)))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(releases.length, disabledIds.length)
  const last = releases.pop()
  releases.forEach(resolve => resolve())
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(ready, [])
  last()
  await Promise.all([retiring, run])
  for (const row of replacements) assert.deepEqual(row.inject, ready)
})

test('cold startup ignores native entries that never ran or remain enabled', async () => {
  const ready = []
  const untouched = { get inertia() { assert.fail('non-retiring fibers must not be read') } }
  const entries = [
    loaderEntry('tools'), loaderEntry('workspace', untouched, false), loaderEntry('another-plugin', untouched),
  ]
  await apply(context(entries, key => ready.push(key)))
  assert.deepEqual(ready, ['brainCompatibilityReady'])
})

test('a disposed native fiber with a previous startup error cannot block its replacement', async () => {
  const host = new Context()
  const error = new Error('native failed before handoff')
  const fiber = host.plugin(() => { throw error })
  await assert.rejects(fiber.await(), error)
  await fiber.dispose()
  assert.equal(fiber.provisions.size, 0)
  const ready = []
  await apply(context([loaderEntry('include:tools', fiber)], key => ready.push(key)))
  assert.deepEqual(ready, ['brainCompatibilityReady'])
})

test('a nested plugin with the same local id as a native provider is independent', async () => {
  const forbidden = {
    await() { assert.fail('unrelated nested fiber was awaited') },
    get inertia() { assert.fail('unrelated nested fiber was awaited') },
  }
  const ready = []
  await apply(context([], key => ready.push(key), [loaderEntry('include:independent-plugin:tools', forbidden)]))
  assert.deepEqual(ready, ['brainCompatibilityReady'])
})

test('a rejected active lifecycle transition prevents replacements and preserves the error', async () => {
  const error = new Error('native provider failed to settle')
  const fiber = { inertia: Promise.reject(error) }
  const entries = [loaderEntry('tools', fiber)]
  await assert.rejects(apply(context(entries, () => assert.fail())), error)
})
