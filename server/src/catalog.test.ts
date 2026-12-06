import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { collectCatalog, deriveCatalogItems, type CatalogResult } from './catalog'
import { createApp, type AppDeps } from './index'

const RAW = {
  catalog: {
    agents: { count: 2, files: ['agents/architect.md', 'agents/code-reviewer.md'] },
    commands: { count: 2, files: ['commands/code-review.md', 'commands/draft-commit.md'] },
    skills: {
      count: 2,
      files: ['skills/code-review/SKILL.md', 'skills/what-next/SKILL.md'],
    },
  },
}

test('deriveCatalogItems maps files to runnable items', () => {
  const items = deriveCatalogItems(RAW)
  // code-review exists as both skill and command → collapsed to one command invocation
  assert.deepEqual(
    items.find((i) => i.name === 'code-review'),
    { type: 'command', name: 'code-review', invocation: '/staksmith:code-review' },
  )
  assert.deepEqual(
    items.find((i) => i.name === 'what-next'),
    { type: 'skill', name: 'what-next', invocation: '/staksmith:what-next' },
  )
  assert.deepEqual(
    items.find((i) => i.name === 'architect'),
    { type: 'agent', name: 'architect', invocation: 'Use the staksmith:architect subagent to: ' },
  )
})

test('deriveCatalogItems dedupes a skill that already has a matching command', () => {
  const items = deriveCatalogItems(RAW)
  const codeReview = items.filter((i) => i.invocation === '/staksmith:code-review')
  assert.equal(codeReview.length, 1)
})

test('deriveCatalogItems is sorted by name and tolerates a missing section', () => {
  const items = deriveCatalogItems({ catalog: { commands: { files: ['commands/z.md', 'commands/a.md'] } } })
  assert.deepEqual(
    items.map((i) => i.name),
    ['a', 'z'],
  )
})

test('deriveCatalogItems returns empty for junk input', () => {
  assert.deepEqual(deriveCatalogItems(null), [])
  assert.deepEqual(deriveCatalogItems({ catalog: 'nope' }), [])
})

async function withServer(run: (baseUrl: string) => Promise<void>, extra: Partial<AppDeps> = {}) {
  const app = createApp({ staksmithPath: '/opt/staksmith', ...extra })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address() as AddressInfo
  try {
    await run(`http://127.0.0.1:${address.port}`)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

function result(overrides: Partial<CatalogResult> = {}): CatalogResult {
  return {
    ok: true,
    error: null,
    items: [{ type: 'command', name: 'code-review', invocation: '/staksmith:code-review' }],
    ...overrides,
  }
}

test('GET /api/catalog returns derived items', async () => {
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/catalog`)
      assert.equal(res.status, 200)
      const body = (await res.json()) as CatalogResult
      assert.equal(body.ok, true)
      assert.equal(body.items[0]?.invocation, '/staksmith:code-review')
    },
    { collectCatalog: async () => result() },
  )
})

test('GET /api/catalog returns 503 when the catalog cannot be read', async () => {
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/catalog`)
      assert.equal(res.status, 503)
      const body = (await res.json()) as CatalogResult
      assert.equal(body.ok, false)
      assert.match(body.error ?? '', /catalog/i)
    },
    { collectCatalog: async () => result({ ok: false, items: [], error: 'catalog.js not found' }) },
  )
})

test('collectCatalog reports failure when the script is missing', async () => {
  const out = await collectCatalog('/opt/staksmith', {
    pathExists: () => false,
    run: async () => ({ stdout: '', stderr: '', exitCode: 1 }),
  })
  assert.equal(out.ok, false)
  assert.equal(out.items.length, 0)
  assert.match(out.error ?? '', /not found/i)
})

test('collectCatalog derives items from the script stdout', async () => {
  const out = await collectCatalog('/opt/staksmith', {
    pathExists: () => true,
    run: async () => ({ stdout: JSON.stringify(RAW), stderr: '', exitCode: 0 }),
  })
  assert.equal(out.ok, true)
  assert.ok(out.items.some((i) => i.invocation === '/staksmith:what-next'))
})
