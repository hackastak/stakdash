import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectHarnessStats } from './harness-stats'

const execFileAsync = promisify(execFile)

function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p
}

const staksmithPath = expandHome(process.env.STAKSMITH_PATH ?? '~/Developer/staksmith')

function withoutGeneratedAt(value: unknown): unknown {
  const record = { ...(value as Record<string, unknown>) }
  delete record.generatedAt
  return record
}

async function cliJson(script: string, args: string[]): Promise<unknown> {
  const { stdout } = await execFileAsync(process.execPath, [script, ...args], {
    cwd: staksmithPath,
    maxBuffer: 10 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

test('GET payload matches status.js, harness-audit.js, and catalog.js', async () => {
  const [stats, status, audit, catalog] = await Promise.all([
    collectHarnessStats(staksmithPath),
    cliJson('scripts/status.js', ['--json']),
    cliJson('scripts/harness-audit.js', ['--format', 'json']),
    cliJson('scripts/ci/catalog.js', ['--json']).catch(async (error: { stdout?: string }) => {
      if (error.stdout) return JSON.parse(error.stdout)
      throw error
    }),
  ])

  assert.equal(stats.ok, true)
  assert.deepEqual(withoutGeneratedAt(stats.status), withoutGeneratedAt(status))
  assert.deepEqual(stats.audit, audit)
  assert.deepEqual(stats.catalog, catalog)
  assert.equal(stats.summary?.catalog.skills, (catalog as { catalog: { skills: { count: number } } }).catalog.skills.count)
  assert.equal(stats.summary?.catalog.commands, (catalog as { catalog: { commands: { count: number } } }).catalog.commands.count)
  assert.equal(stats.summary?.catalog.agents, (catalog as { catalog: { agents: { count: number } } }).catalog.agents.count)
  assert.equal(stats.summary?.audit?.overallScore, (audit as { overall_score: number }).overall_score)
  assert.equal(stats.summary?.audit?.categories.length, 7)
})
