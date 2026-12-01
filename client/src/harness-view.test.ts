import assert from 'node:assert/strict'
import test from 'node:test'
import { projectHarnessPanel, sessionContext, stoplightForScore } from './harness-view.ts'

const payload = {
  ok: true,
  staksmithPath: '/opt/staksmith',
  generatedAt: '2026-11-30T15:21:51.167Z',
  error: null,
  summary: {
    catalog: {
      skills: 127,
      commands: 177,
      agents: 22,
      hooks: 21,
      hooksSource: 'hooks.json',
    },
    audit: {
      scope: 'repo',
      overallScore: 62,
      maxScore: 68,
      categories: [
        { name: 'Tool Coverage', score: 8, earned: 8, max: 10 },
        { name: 'Context Efficiency', score: 10, earned: 10, max: 10 },
        { name: 'Quality Gates', score: 4, earned: 4, max: 10 },
        { name: 'Memory Persistence', score: 6, earned: 6, max: 10 },
        { name: 'Eval Coverage', score: 10, earned: 10, max: 10 },
        { name: 'Security Guardrails', score: 10, earned: 8, max: 8 },
        { name: 'Cost Efficiency', score: 10, earned: 10, max: 10 },
      ],
    },
    skillRuns: {
      windowSize: 20,
      summary: { successRate: 50, failureRate: 50 },
      recent: [
        {
          id: 'run-1',
          skillId: 'inbox',
          skillVersion: '1.2.0',
          outcome: 'success',
          createdAt: '2026-11-30T12:00:00.000Z',
          taskDescription: 'clear inbox',
        },
      ],
    },
    activeSessions: {
      activeCount: 2,
      sessions: [
        {
          id: 's-smith',
          state: 'active',
          repoRoot: '/opt/staksmith',
          startedAt: '2026-11-30T11:00:00.000Z',
        },
        {
          id: 's-vault',
          state: 'idle',
          repoRoot: '/Users/me/vault',
          startedAt: '2026-11-30T10:00:00.000Z',
        },
      ],
    },
    installHealth: {
      status: 'warning',
      totalCount: 1,
      healthyCount: 0,
      warningCount: 1,
      installations: [{ targetId: 'claude', status: 'warning', targetRoot: '/Users/me/.claude' }],
    },
    governance: {
      pendingCount: 1,
      events: [{ id: 'g1', eventType: 'install-drift', createdAt: '2026-11-29T08:00:00.000Z' }],
    },
  },
  sources: {
    status: { ok: true, error: null, warning: null },
    audit: { ok: true, error: null, warning: null },
    catalog: { ok: true, error: null, warning: 'exit 1: doc drift' },
  },
}

test('stoplight bands match the 0-10 audit score', () => {
  assert.equal(stoplightForScore(10), 'green')
  assert.equal(stoplightForScore(8), 'green')
  assert.equal(stoplightForScore(6), 'amber')
  assert.equal(stoplightForScore(4), 'red')
  assert.equal(stoplightForScore(null), 'unknown')
})

test('session context distinguishes the Staksmith checkout from other repos', () => {
  assert.equal(sessionContext('/opt/staksmith', '/opt/staksmith'), 'Staksmith')
  assert.equal(sessionContext('/opt/staksmith/skills', '/opt/staksmith'), 'Staksmith')
  assert.equal(sessionContext('/Users/me/vault', '/opt/staksmith'), 'vault')
  assert.equal(sessionContext(null, '/opt/staksmith'), 'Unknown repo')
})

test('projectHarnessPanel maps live catalog, audit, runs, sessions, and health', () => {
  const model = projectHarnessPanel(payload)

  assert.deepEqual(
    model.catalog.map((tile) => [tile.label, tile.value, tile.source]),
    [
      ['Skills', 127, 'catalog.js'],
      ['Commands', 177, 'catalog.js'],
      ['Agents', 22, 'catalog.js'],
      ['Hooks', 21, 'hooks/hooks.json'],
    ],
  )
  assert.equal(model.audit?.overall, '62/68')
  assert.equal(model.audit?.lights.length, 7)
  assert.equal(model.audit?.lights[0]?.tone, 'green')
  assert.equal(model.audit?.lights[2]?.name, 'Quality Gates')
  assert.equal(model.audit?.lights[2]?.tone, 'red')
  assert.equal(model.audit?.lights[3]?.tone, 'amber')
  assert.equal(model.skillRuns.recent[0]?.skill, 'inbox@1.2.0')
  assert.equal(model.skillRuns.recent[0]?.when, 'Nov 30, 12:00 UTC')
  assert.equal(model.sessions.activeCount, 2)
  assert.deepEqual(
    model.sessions.items.map((item) => item.context),
    ['Staksmith', 'vault'],
  )
  assert.equal(model.install.status, 'warning')
  assert.equal(model.governance.pendingCount, 1)
  assert.deepEqual(model.warnings, ['catalog: exit 1: doc drift'])
})

test('skill runs and installations are not cut shorter than the source window', () => {
  const runs = Array.from({ length: 9 }, (_, index) => ({
    id: `run-${index}`,
    skillId: `skill-${index}`,
    outcome: 'success',
    createdAt: '2026-11-30T12:00:00.000Z',
  }))
  const installations = Array.from({ length: 9 }, (_, index) => ({
    targetId: `target-${index}`,
    status: 'healthy',
    targetRoot: `/opt/${index}`,
  }))
  const model = projectHarnessPanel({
    ...payload,
    summary: {
      ...payload.summary,
      skillRuns: { windowSize: 20, summary: { successRate: 100, failureRate: 0 }, recent: runs },
      installHealth: {
        status: 'healthy',
        totalCount: 9,
        healthyCount: 9,
        warningCount: 0,
        installations,
      },
    },
  })

  assert.equal(model.skillRuns.windowLabel, 'Skill runs (last 20)')
  assert.equal(model.skillRuns.recent.length, 9)

  const capped = projectHarnessPanel({
    ...payload,
    summary: {
      ...payload.summary,
      skillRuns: { windowSize: 2, summary: { successRate: 100, failureRate: 0 }, recent: runs },
    },
  })
  assert.equal(capped.skillRuns.windowLabel, 'Skill runs (last 2)')
  assert.equal(capped.skillRuns.recent.length, 2)
  assert.equal(model.install.summary, '9 healthy · 0 warning · 9 recorded')
  assert.equal(model.install.items.length, 9)
})

test('a missing summary does not invent counts', () => {
  const model = projectHarnessPanel({ ok: false, error: 'Staksmith checkout not found', summary: null, sources: null })
  assert.equal(model.error, 'Staksmith checkout not found')
  assert.ok(model.catalog.every((tile) => tile.value === null))
  assert.equal(model.audit, null)
  assert.equal(model.sessions.activeCount, null)
  assert.equal(model.skillRuns.recent.length, 0)
})
