import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import type { BrainStats } from './brain-stats'
import type { HarnessStats } from './harness-stats'
import type { MomentumStats } from './momentum-stats'
import { createApp, type AppDeps } from './index'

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
  extra: Partial<AppDeps> = {},
) {
  const app = createApp({
    staksmithPath: '/opt/staksmith',
    collectHarnessStats,
    collectMomentum: async () => momentum(),
    ...extra,
  })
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

function momentum(overrides: Partial<MomentumStats> = {}): MomentumStats {
  return {
    ok: true,
    error: null,
    weekId: '2026-W49',
    previousWeekId: '2026-W48',
    generatedAt: '2026-11-30T00:00:00.000Z',
    highThreshold: 10,
    live: { totalCommits: 2, activeRepos: 1, tasksCompleted: 1, tasksPending: 11, repos: [] },
    projects: [{ name: 'Stakdash', pending: 11, completed: 1, high: true }],
    cached: null,
    sources: {
      repos: { script: 'scripts/scan-repos.sh', args: ['--from-notes', '2026-W49'], ok: true, error: null },
      tasks: { script: 'scripts/scan-vault-tasks.sh', args: ['--week', '2026-W49'], ok: true, error: null },
      cache: { path: null, ok: false, error: 'missing' },
    },
    ...overrides,
  }
}

function brain(overrides: Partial<BrainStats> = {}): BrainStats {
  return {
    ok: true,
    vaultPath: '/notes',
    generatedAt: '2026-11-24T00:00:00.000Z',
    error: null,
    total: 4,
    buckets: {
      inbox: 1,
      projects: 1,
      areas: 1,
      resources: 0,
      archive: 0,
      notes: 0,
      weekly: 1,
      other: 0,
    },
    inboxBacklog: 1,
    orphans: { count: 2, deadEnds: 1, isolated: 1, unresolved: 0 },
    activity: {
      windowDays: 7,
      since: '2026-11-18',
      created: 1,
      modified: 1,
      touched: 1,
      byDay: [],
    },
    ...overrides,
  }
}

test('GET /api/stats/brain returns the vault scan', async () => {
  let seenPath = ''
  await withServer(
    async () => stats(),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/stats/brain`)
      assert.equal(res.status, 200)
      const body = (await res.json()) as BrainStats & { momentum: MomentumStats }
      assert.equal(body.ok, true)
      assert.equal(body.total, 4)
      assert.equal(body.inboxBacklog, 1)
      assert.equal(body.orphans?.count, 2)
      assert.equal(body.momentum.weekId, '2026-W49')
      assert.equal(body.momentum.projects[0]?.high, true)
    },
    {
      vaultPath: '/notes',
      collectBrainStats: async (vaultPath) => {
        seenPath = vaultPath
        return brain()
      },
    },
  )
  assert.equal(seenPath, '/notes')
})

test('GET /api/stats/brain returns 503 when the vault is missing', async () => {
  await withServer(
    async () => stats(),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/stats/brain`)
      assert.equal(res.status, 503)
      const body = (await res.json()) as BrainStats
      assert.equal(body.ok, false)
      assert.match(body.error ?? '', /not found/)
    },
    {
      collectBrainStats: async (vaultPath) =>
        brain({
          ok: false,
          vaultPath,
          error: `Vault not found: ${vaultPath}`,
          total: null,
          buckets: null,
          inboxBacklog: null,
          orphans: null,
          activity: null,
        }),
    },
  )
})

test('GET /api/stats/brain returns 500 when the scan throws', async () => {
  await withServer(
    async () => stats(),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/stats/brain`)
      assert.equal(res.status, 500)
      const body = (await res.json()) as { ok: boolean; error: string }
      assert.equal(body.ok, false)
      assert.match(body.error, /vault unreadable/)
    },
    {
      collectBrainStats: async () => {
        throw new Error('vault unreadable')
      },
    },
  )
})
