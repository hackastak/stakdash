import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { createApp } from './index'
import type { HarnessStats } from './harness-stats'

function stats(overrides: Partial<HarnessStats> = {}): HarnessStats {
  return {
    ok: true,
    staksmithPath: '/opt/staksmith',
    generatedAt: '2026-11-22T00:00:00.000Z',
    error: null,
    status: { dbPath: '/tmp/state.db' },
    audit: { overall_score: 62, max_score: 68 },
    catalog: { catalog: { skills: { count: 3 } } },
    summary: null,
    sources: {
      status: { script: 'scripts/status.js', args: ['--json'], exitCode: 0, ok: true, error: null, warning: null },
      audit: {
        script: 'scripts/harness-audit.js',
        args: ['--format', 'json'],
        exitCode: 0,
        ok: true,
        error: null,
        warning: null,
      },
      catalog: {
        script: 'scripts/ci/catalog.js',
        args: ['--json'],
        exitCode: 0,
        ok: true,
        error: null,
        warning: null,
      },
    },
    ...overrides,
  }
}

async function withServer(
  collectHarnessStats: (staksmithPath: string) => Promise<HarnessStats>,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = createApp({ staksmithPath: '/opt/staksmith', collectHarnessStats })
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

test('GET /api/stats/harness returns the wrapped script payloads', async () => {
  let seenPath = ''
  await withServer(
    async (staksmithPath) => {
      seenPath = staksmithPath
      return stats()
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/stats/harness`)
      assert.equal(res.status, 200)
      const body = (await res.json()) as HarnessStats
      assert.equal(body.ok, true)
      assert.deepEqual(body.status, { dbPath: '/tmp/state.db' })
      assert.equal((body.audit as { overall_score: number }).overall_score, 62)
    },
  )
  assert.equal(seenPath, '/opt/staksmith')
})

test('GET /api/stats/harness returns 503 when the Staksmith checkout is missing', async () => {
  await withServer(
    async (staksmithPath) =>
      stats({
        ok: false,
        staksmithPath,
        error: `Staksmith checkout not found: ${staksmithPath}`,
        status: null,
        audit: null,
        catalog: null,
        sources: null,
      }),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/stats/harness`)
      assert.equal(res.status, 503)
      const body = (await res.json()) as HarnessStats
      assert.equal(body.ok, false)
      assert.match(body.error ?? '', /not found/)
    },
  )
})

test('GET /api/stats/harness returns 500 when collection throws', async () => {
  await withServer(
    async () => {
      throw new Error('state store exploded')
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/stats/harness`)
      assert.equal(res.status, 500)
      const body = (await res.json()) as { ok: boolean; error: string }
      assert.equal(body.ok, false)
      assert.match(body.error, /state store exploded/)
    },
  )
})
