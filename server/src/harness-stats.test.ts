import assert from 'node:assert/strict'
import test from 'node:test'
import { collectHarnessStats, countHookCommands, type ScriptRunner } from './harness-stats'

const statusPayload = {
  dbPath: '/tmp/state.db',
  activeSessions: { activeCount: 1, sessions: [{ id: 's1' }] },
  skillRuns: { windowSize: 20, recent: [] },
  installHealth: { status: 'healthy', totalCount: 1 },
  governance: { pendingCount: 0, events: [] },
}

const auditPayload = {
  scope: 'repo',
  overall_score: 62,
  max_score: 68,
  categories: {
    'Tool Coverage': { score: 8, earned: 8, max: 10 },
  },
}

const catalogPayload = {
  catalog: {
    skills: { count: 127 },
    commands: { count: 177 },
    agents: { count: 22 },
  },
  checks: [],
}

function runnerReturning(payloads: Record<string, { stdout: string; stderr?: string; exitCode?: number }>): ScriptRunner {
  return async (scriptPath) => {
    const key = Object.keys(payloads).find((name) => scriptPath.endsWith(name))
    assert.ok(key, `unexpected script ${scriptPath}`)
    const payload = payloads[key]
    return {
      stdout: payload.stdout,
      stderr: payload.stderr ?? '',
      exitCode: payload.exitCode ?? 0,
    }
  }
}

test('collectHarnessStats shells out to status, audit, and catalog and returns their JSON', async () => {
  const calls: Array<{ scriptPath: string; args: string[]; cwd: string }> = []
  const run: ScriptRunner = async (scriptPath, args, cwd) => {
    calls.push({ scriptPath, args, cwd })
    if (scriptPath.endsWith('scripts/status.js')) {
      assert.deepEqual(args, ['--json'])
      return { stdout: JSON.stringify(statusPayload), stderr: '', exitCode: 0 }
    }
    if (scriptPath.endsWith('scripts/harness-audit.js')) {
      assert.deepEqual(args, ['--format', 'json'])
      return { stdout: JSON.stringify(auditPayload), stderr: '', exitCode: 0 }
    }
    if (scriptPath.endsWith('scripts/ci/catalog.js')) {
      assert.deepEqual(args, ['--json'])
      return { stdout: JSON.stringify(catalogPayload), stderr: '', exitCode: 0 }
    }
    throw new Error(`unexpected script ${scriptPath}`)
  }

  const stats = await collectHarnessStats('/opt/staksmith', { run, pathExists: () => true })

  assert.equal(stats.ok, true)
  assert.equal(stats.staksmithPath, '/opt/staksmith')
  assert.equal(calls.length, 3)
  assert.ok(calls.every((call) => call.cwd === '/opt/staksmith'))
  assert.deepEqual(stats.status, statusPayload)
  assert.deepEqual(stats.audit, auditPayload)
  assert.deepEqual(stats.catalog, catalogPayload)
  assert.equal(stats.summary?.catalog.skills, 127)
  assert.equal(stats.summary?.catalog.commands, 177)
  assert.equal(stats.summary?.catalog.agents, 22)
  assert.equal(stats.summary?.audit?.overallScore, 62)
  assert.equal(stats.summary?.audit?.maxScore, 68)
  assert.ok(stats.sources)
  assert.equal(stats.sources.status.ok, true)
  assert.equal(stats.sources.audit.ok, true)
  assert.equal(stats.sources.catalog.ok, true)
})

test('catalog.js doc drift (exit 1) still returns its JSON and records a warning', async () => {
  const run = runnerReturning({
    'scripts/status.js': { stdout: JSON.stringify(statusPayload) },
    'scripts/harness-audit.js': { stdout: JSON.stringify(auditPayload) },
    'scripts/ci/catalog.js': {
      stdout: JSON.stringify(catalogPayload),
      stderr: 'Documentation count mismatches found',
      exitCode: 1,
    },
  })

  const stats = await collectHarnessStats('/opt/staksmith', { run, pathExists: () => true })

  assert.equal(stats.ok, true)
  assert.deepEqual(stats.catalog, catalogPayload)
  assert.ok(stats.sources)
  assert.equal(stats.sources.catalog.ok, true)
  assert.equal(stats.sources.catalog.exitCode, 1)
  assert.match(stats.sources.catalog.warning ?? '', /exit 1/)
})

test('a script that exits without JSON is reported and does not fail the other sources', async () => {
  const run = runnerReturning({
    'scripts/status.js': { stdout: 'Error: database locked', stderr: 'Error: database locked', exitCode: 1 },
    'scripts/harness-audit.js': { stdout: JSON.stringify(auditPayload) },
    'scripts/ci/catalog.js': { stdout: JSON.stringify(catalogPayload) },
  })

  const stats = await collectHarnessStats('/opt/staksmith', { run, pathExists: () => true })

  assert.equal(stats.ok, false)
  assert.equal(stats.status, null)
  assert.deepEqual(stats.audit, auditPayload)
  assert.ok(stats.sources)
  assert.equal(stats.sources.status.ok, false)
  assert.match(stats.sources.status.error ?? '', /not JSON|database locked/)
  assert.equal(stats.summary?.catalog.agents, 22)
  assert.equal(stats.summary?.audit?.overallScore, 62)
})

test('hooks count comes from hooks.json when catalog.js omits hooks', async () => {
  const run = runnerReturning({
    'scripts/status.js': { stdout: JSON.stringify(statusPayload) },
    'scripts/harness-audit.js': { stdout: JSON.stringify(auditPayload) },
    'scripts/ci/catalog.js': { stdout: JSON.stringify(catalogPayload) },
  })
  const hooksJson = JSON.stringify({
    hooks: {
      PreToolUse: [{ hooks: [{ type: 'command' }, { type: 'command' }] }],
      Stop: [{ hooks: [{ type: 'command' }] }],
    },
  })

  const stats = await collectHarnessStats('/opt/staksmith', {
    run,
    pathExists: (target) => target.endsWith('hooks/hooks.json') || target === '/opt/staksmith' || target.endsWith('.js'),
    readFile: (target) => {
      assert.equal(target, '/opt/staksmith/hooks/hooks.json')
      return hooksJson
    },
  })

  assert.equal(countHookCommands(JSON.parse(hooksJson)), 3)
  assert.equal(stats.summary?.catalog.hooks, 3)
  assert.equal(stats.summary?.catalog.hooksSource, 'hooks.json')
})

test('missing Staksmith checkout does not spawn scripts', async () => {
  let spawned = false
  const run: ScriptRunner = async () => {
    spawned = true
    return { stdout: '', stderr: '', exitCode: 0 }
  }

  const stats = await collectHarnessStats('/missing/staksmith', { run, pathExists: () => false })

  assert.equal(spawned, false)
  assert.equal(stats.ok, false)
  assert.equal(stats.status, null)
  assert.match(stats.error ?? '', /not found/)
})
