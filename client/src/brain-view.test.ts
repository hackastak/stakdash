import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBrainPanel } from './brain-view.ts'

const payload = {
  ok: true,
  generatedAt: '2026-11-30T12:00:00.000Z',
  error: null,
  total: 100,
  buckets: { inbox: 16, projects: 40, areas: 20, resources: 10, archive: 4, notes: 5, weekly: 3, other: 2 },
  inboxBacklog: 16,
  orphans: { count: 8, deadEnds: 4, isolated: 2, unresolved: 1 },
  activity: {
    since: '2026-11-24',
    created: 2,
    modified: 3,
    touched: 4,
    byDay: [
      { date: '2026-11-24', created: 0, modified: 0 },
      { date: '2026-11-30', created: 2, modified: 2 },
    ],
  },
  momentum: {
    ok: true,
    error: null,
    weekId: '2026-W49',
    previousWeekId: '2026-W48',
    highThreshold: 10,
    live: {
      totalCommits: 3,
      activeRepos: 1,
      tasksCompleted: 1,
      tasksPending: 21,
      repos: [{ name: 'stakdash', commits: 3 }],
    },
    projects: [
      { name: 'RepoG', pending: 14, completed: 0, high: true },
      { name: 'Quiet', pending: 10, completed: 0, high: false },
    ],
    cached: {
      weekId: '2026-W47',
      generatedAt: '2026-11-23T04:50:16Z',
      matchesPreviousWeek: false,
      metrics: { totalCommits: 0, activeRepos: 0, tasksCompleted: 1, tasksPending: 210 },
    },
    sources: { cache: { ok: true, error: null } },
  },
}

test('second-brain view keeps PARA separate from residual notes and flags only server-marked projects', () => {
  const model = projectBrainPanel(payload)
  assert.equal(model.total, 100)
  assert.equal(model.para[0]?.count, 16)
  assert.equal(model.para[0]?.percent, 16)
  assert.equal(model.residual.count, 10)
  assert.equal(model.inboxCount, 16)
  assert.equal(model.highThreshold, 10)
  assert.equal(model.highCount, 1)
  assert.equal(model.projects[1]?.high, false)
  assert.equal(model.orphans?.count, 8)
  assert.equal(model.activity?.days[1]?.height, 100)
  assert.equal(model.activity?.days[0]?.height, 0)
  assert.equal(model.momentum?.live?.commits, 3)
  assert.equal(model.momentum?.live?.activeRepos, 1)
  assert.match(model.momentum?.cached?.note ?? '', /2026-W47/)
  assert.match(model.momentum?.cached?.note ?? '', /2026-W48/)
  assert.equal(model.momentum?.cached?.matchesPreviousWeek, false)
})

test('a missing momentum block does not invent a high inbox flag', () => {
  const model = projectBrainPanel({ ...payload, inboxBacklog: 89, momentum: null })
  assert.equal(model.inboxCount, 89)
  assert.equal(model.projects.length, 0)
  assert.equal(model.highCount, 0)
  assert.equal(model.momentum, null)
})
