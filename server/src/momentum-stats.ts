import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ScriptResult } from './harness-stats'

/**
 * Weekly momentum for the second-brain panel.
 *
 * Live numbers come from the weekly-momentum-report scan scripts
 * (`scan-repos.sh --from-notes <week>`, `scan-vault-tasks.sh --week <week>`).
 * Those scripts refresh their own scan cache. This module does not run
 * `generate-report.sh`, so it does not rewrite the weekly note or last-report.json.
 *
 * The cached block is last-report.json as the skill last wrote it. That file is
 * the previous generated report, which may be older than the immediately
 * previous ISO week — the payload says which.
 */

export const HIGH_TODO_THRESHOLD = 10
const SCRIPT_TIMEOUT_MS = 120_000
const STDERR_LIMIT = 500

export type ShellRunner = (scriptPath: string, args: string[], cwd: string) => Promise<ScriptResult>

export interface MomentumMetrics {
  totalCommits: number
  activeRepos: number
  tasksCompleted: number
  tasksPending: number
}

export interface MomentumRepo {
  name: string
  commits: number
  uncommitted: number
}

export interface ProjectBacklog {
  name: string
  pending: number
  completed: number
  high: boolean
}

export interface CachedMomentum {
  weekId: string
  generatedAt: string | null
  reportPath: string | null
  previousWeekId: string
  matchesPreviousWeek: boolean
  metrics: MomentumMetrics
}

export interface MomentumStats {
  ok: boolean
  error: string | null
  weekId: string
  previousWeekId: string
  generatedAt: string
  highThreshold: number
  live: (MomentumMetrics & { repos: MomentumRepo[] }) | null
  projects: ProjectBacklog[]
  cached: CachedMomentum | null
  sources: {
    repos: { script: string; args: string[]; ok: boolean; error: string | null }
    tasks: { script: string; args: string[]; ok: boolean; error: string | null }
    cache: { path: string | null; ok: boolean; error: string | null }
  }
}

export interface CollectMomentumOptions {
  staksmithPath: string
  now?: Date
  skillDir?: string
  run?: ShellRunner
  readText?: (filePath: string) => Promise<string>
  pathExists?: (filePath: string) => Promise<boolean>
  home?: string
}

export function isoWeekId(date: Date): string {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const day = local.getDay() || 7
  const thursday = new Date(local)
  thursday.setDate(local.getDate() + 4 - day)
  const year = thursday.getFullYear()
  const jan4 = new Date(year, 0, 4)
  const jan4Day = jan4.getDay() || 7
  const week1Monday = new Date(jan4)
  week1Monday.setDate(jan4.getDate() - (jan4Day - 1))
  const diffDays = Math.round((thursday.getTime() - week1Monday.getTime()) / 86_400_000)
  const week = Math.floor((diffDays - 3) / 7) + 1
  return `${year}-W${String(week).padStart(2, '0')}`
}

export function previousIsoWeekId(date: Date): string {
  const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 7)
  return isoWeekId(shifted)
}

export function runBashScript(scriptPath: string, args: string[], cwd: string): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [scriptPath, ...args], {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, SCRIPT_TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: timedOut ? `timed out after ${SCRIPT_TIMEOUT_MS}ms` : Buffer.concat(stderr).toString('utf8'),
        exitCode: timedOut ? 1 : (code ?? 1),
      })
    })
  })
}

export async function collectMomentumStats(options: CollectMomentumOptions): Promise<MomentumStats> {
  const now = options.now ?? new Date()
  const weekId = isoWeekId(now)
  const previousWeekId = previousIsoWeekId(now)
  const skillDir =
    options.skillDir ??
    (process.env.MOMENTUM_SKILL_PATH
      ? expandHome(process.env.MOMENTUM_SKILL_PATH, options.home)
      : path.join(options.staksmithPath, 'skills', 'weekly-momentum-report'))
  const run = options.run ?? runBashScript
  const readText = options.readText ?? ((filePath) => fs.readFile(filePath, 'utf8'))
  const pathExists = options.pathExists ?? exists
  const generatedAt = now.toISOString()

  const reposScript = path.join(skillDir, 'scripts', 'scan-repos.sh')
  const tasksScript = path.join(skillDir, 'scripts', 'scan-vault-tasks.sh')
  const reposArgs = ['--from-notes', weekId]
  const tasksArgs = ['--week', weekId]

  const cachedRead = await readCachedReport(skillDir, previousWeekId, readText, options.home)
  const [repos, tasks] = await Promise.all([
    runScan(run, pathExists, reposScript, reposArgs, skillDir),
    runScan(run, pathExists, tasksScript, tasksArgs, skillDir),
  ])

  const liveRepos = repos.ok ? reposFromScan(repos.data) : null
  const projects = tasks.ok ? projectsFromScan(tasks.data) : []
  const live =
    liveRepos && tasks.ok
      ? {
          totalCommits: sum(liveRepos, (repo) => repo.commits),
          activeRepos: liveRepos.filter((repo) => repo.commits > 0).length,
          tasksCompleted: sum(projects, (project) => project.completed),
          tasksPending: sum(projects, (project) => project.pending),
          repos: liveRepos.filter((repo) => repo.commits > 0),
        }
      : null

  const errors = [repos.error, tasks.error].filter((error): error is string => Boolean(error))
  return {
    ok: live !== null,
    error: errors.length > 0 ? errors.join('; ') : null,
    weekId,
    previousWeekId,
    generatedAt,
    highThreshold: HIGH_TODO_THRESHOLD,
    live,
    projects,
    cached: cachedRead.cached,
    sources: {
      repos: { script: 'scripts/scan-repos.sh', args: reposArgs, ok: repos.ok, error: repos.error },
      tasks: { script: 'scripts/scan-vault-tasks.sh', args: tasksArgs, ok: tasks.ok, error: tasks.error },
      cache: cachedRead.source,
    },
  }
}

async function readCachedReport(
  skillDir: string,
  previousWeekId: string,
  readText: (filePath: string) => Promise<string>,
  home?: string,
): Promise<{ cached: CachedMomentum | null; source: MomentumStats['sources']['cache'] }> {
  let cachePath: string | null = null
  try {
    const config = JSON.parse(await readText(path.join(skillDir, 'config.json'))) as { cache_path?: unknown }
    if (typeof config.cache_path !== 'string' || config.cache_path.length === 0) {
      return { cached: null, source: { path: null, ok: false, error: 'config.json has no cache_path' } }
    }
    cachePath = path.join(expandHome(config.cache_path, home), 'last-report.json')
  } catch (error) {
    return {
      cached: null,
      source: { path: null, ok: false, error: error instanceof Error ? error.message : String(error) },
    }
  }

  try {
    const parsed = JSON.parse(await readText(cachePath)) as {
      week_id?: unknown
      generated_at?: unknown
      report_path?: unknown
      metrics?: {
        total_commits?: unknown
        active_repos?: unknown
        tasks_completed?: unknown
        tasks_pending?: unknown
      }
    }
    if (typeof parsed.week_id !== 'string' || !parsed.metrics) {
      return { cached: null, source: { path: cachePath, ok: false, error: 'last-report.json is missing week_id or metrics' } }
    }
    const weekId = parsed.week_id
    return {
      cached: {
        weekId,
        generatedAt: typeof parsed.generated_at === 'string' ? parsed.generated_at : null,
        reportPath: typeof parsed.report_path === 'string' ? parsed.report_path : null,
        previousWeekId,
        matchesPreviousWeek: weekId === previousWeekId,
        metrics: {
          totalCommits: numberOrZero(parsed.metrics.total_commits),
          activeRepos: numberOrZero(parsed.metrics.active_repos),
          tasksCompleted: numberOrZero(parsed.metrics.tasks_completed),
          tasksPending: numberOrZero(parsed.metrics.tasks_pending),
        },
      },
      source: { path: cachePath, ok: true, error: null },
    }
  } catch (error) {
    return {
      cached: null,
      source: { path: cachePath, ok: false, error: error instanceof Error ? error.message : String(error) },
    }
  }
}

async function runScan(
  run: ShellRunner,
  pathExists: (filePath: string) => Promise<boolean>,
  scriptPath: string,
  args: string[],
  cwd: string,
): Promise<{ ok: boolean; error: string | null; data: unknown }> {
  if (!(await pathExists(scriptPath))) {
    return { ok: false, error: `Script not found: ${scriptPath}`, data: null }
  }
  try {
    const result = await run(scriptPath, args, cwd)
    if (result.exitCode !== 0) {
      return { ok: false, error: clip(result.stderr) || `exit ${result.exitCode}`, data: null }
    }
    return { ok: true, error: null, data: extractJson(result.stdout) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), data: null }
  }
}

function reposFromScan(data: unknown): MomentumRepo[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const record = item as { name?: unknown; commit_count?: unknown; uncommitted_changes?: unknown }
    if (typeof record.name !== 'string') return []
    return [{ name: record.name, commits: numberOrZero(record.commit_count), uncommitted: numberOrZero(record.uncommitted_changes) }]
  })
}

function projectsFromScan(data: unknown): ProjectBacklog[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return []
  return Object.entries(data as Record<string, unknown>)
    .flatMap(([name, value]) => {
      if (!value || typeof value !== 'object') return []
      const record = value as { pending_count?: unknown; completed_count?: unknown }
      const pending = numberOrZero(record.pending_count)
      const completed = numberOrZero(record.completed_count)
      if (pending === 0 && completed === 0) return []
      return [{ name, pending, completed, high: pending > HIGH_TODO_THRESHOLD }]
    })
    .sort((a, b) => Number(b.high) - Number(a.high) || b.pending - a.pending || a.name.localeCompare(b.name))
}

function extractJson(stdout: string): unknown {
  const trimmed = stdout.trim()
  if (!trimmed) throw new Error('empty stdout')
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = Math.min(...['{', '['].map((token) => {
      const index = trimmed.indexOf(token)
      return index === -1 ? Number.POSITIVE_INFINITY : index
    }))
    const endObject = trimmed.lastIndexOf('}')
    const endArray = trimmed.lastIndexOf(']')
    const end = Math.max(endObject, endArray)
    if (Number.isFinite(start) && end > start) return JSON.parse(trimmed.slice(start, end + 1))
    throw new Error('stdout was not JSON')
  }
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function sum<T>(items: T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0)
}

function expandHome(filePath: string, home = os.homedir()): string {
  if (filePath === '~') return home
  if (filePath.startsWith('~/')) return path.join(home, filePath.slice(2))
  return filePath
}

function clip(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= STDERR_LIMIT) return trimmed
  return `${trimmed.slice(0, STDERR_LIMIT)}…`
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}
