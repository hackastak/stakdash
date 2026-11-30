import assert from 'node:assert/strict'
import test from 'node:test'
import type { ScriptResult } from './harness-stats'
import { collectMomentumStats, isoWeekId, previousIsoWeekId, type ShellRunner } from './momentum-stats'

const NOW = new Date(2026, 10, 30, 12, 0, 0)

const reposJson = JSON.stringify([
  { name: 'stakdash', commit_count: 3, uncommitted_changes: 1 },
  { name: 'My_Notes', commit_count: 0, uncommitted_changes: 4 },
])

const tasksJson = JSON.stringify({
  Stakdash: { pending_count: 11, completed_count: 1 },
  Quiet: { pending_count: 10, completed_count: 0 },
  Empty: { pending_count: 0, completed_count: 0 },
  RepoG: { pending_count: 14, completed_count: 2 },
})

function runner(scripts: Record<string, ScriptResult>): ShellRunner {
  return async (scriptPath, args) => {
    const key = `${scriptPath.split('/').pop()} ${args.join(' ')}`
    const result = scripts[key]
    if (!result) throw new Error(`unexpected ${key}`)
    return result
  }
}

test('ISO week matches the Mac week id used by the scan scripts', () => {
  assert.equal(isoWeekId(NOW), '2026-W49')
  assert.equal(previousIsoWeekId(NOW), '2026-W48')
  assert.equal(previousIsoWeekId(new Date(2026, 0, 1)), '2025-W52')
})

test('live scan metrics match generate-report totals and flag projects over 10 todos', async () => {
  const calls: string[] = []
  const stats = await collectMomentumStats({
    staksmithPath: '/opt/staksmith',
    skillDir: '/skill',
    now: NOW,
    home: '/Users/me',
    pathExists: async () => true,
    readText: async (filePath) => {
      if (filePath.endsWith('config.json')) return JSON.stringify({ cache_path: '~/cache/momentum/' })
      if (filePath === '/Users/me/cache/momentum/last-report.json') {
        return JSON.stringify({
          week_id: '2026-W47',
          generated_at: '2026-11-23T04:50:16Z',
          report_path: '/notes/_Weekly/2026/2026-W47.md',
          metrics: { total_commits: 0, active_repos: 0, tasks_completed: 1, tasks_pending: 210 },
        })
      }
      throw new Error(`unexpected read ${filePath}`)
    },
    run: async (scriptPath, args, cwd) => {
      calls.push(`${cwd} ${scriptPath} ${args.join(' ')}`)
      return runner({
        'scan-repos.sh --from-notes 2026-W49': { stdout: reposJson, stderr: 'scanning\n', exitCode: 0 },
        'scan-vault-tasks.sh --week 2026-W49': { stdout: tasksJson, stderr: '', exitCode: 0 },
      })(scriptPath, args, cwd)
    },
  })

  assert.equal(stats.ok, true)
  assert.equal(stats.weekId, '2026-W49')
  assert.equal(stats.previousWeekId, '2026-W48')
  assert.equal(stats.live?.totalCommits, 3)
  assert.equal(stats.live?.activeRepos, 1)
  assert.equal(stats.live?.tasksCompleted, 3)
  assert.equal(stats.live?.tasksPending, 35)
  assert.deepEqual(stats.live?.repos, [{ name: 'stakdash', commits: 3, uncommitted: 1 }])
  assert.deepEqual(
    stats.projects.map((project) => [project.name, project.pending, project.high]),
    [
      ['RepoG', 14, true],
      ['Stakdash', 11, true],
      ['Quiet', 10, false],
    ],
  )
  assert.equal(stats.cached?.weekId, '2026-W47')
  assert.equal(stats.cached?.matchesPreviousWeek, false)
  assert.equal(stats.cached?.metrics.tasksPending, 210)
  assert.deepEqual(calls, [
    '/skill /skill/scripts/scan-repos.sh --from-notes 2026-W49',
    '/skill /skill/scripts/scan-vault-tasks.sh --week 2026-W49',
  ])
})

test('a failed scan still returns the cached report', async () => {
  const stats = await collectMomentumStats({
    staksmithPath: '/opt/staksmith',
    skillDir: '/skill',
    now: NOW,
    pathExists: async (filePath) => filePath.endsWith('scan-vault-tasks.sh'),
    readText: async (filePath) => {
      if (filePath.endsWith('config.json')) return JSON.stringify({ cache_path: '/tmp/momentum' })
      return JSON.stringify({
        week_id: '2026-W48',
        generated_at: '2026-11-29T00:00:00Z',
        metrics: { total_commits: 4, active_repos: 1, tasks_completed: 2, tasks_pending: 9 },
      })
    },
    run: async () => ({ stdout: tasksJson, stderr: '', exitCode: 0 }),
  })

  assert.equal(stats.ok, false)
  assert.equal(stats.live, null)
  assert.match(stats.sources.repos.error ?? '', /not found/)
  assert.equal(stats.projects[0]?.name, 'RepoG')
  assert.equal(stats.cached?.matchesPreviousWeek, true)
  assert.equal(stats.cached?.metrics.totalCommits, 4)
})
