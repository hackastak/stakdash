import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { projectBrainPanel } from '../../client/src/brain-view'
import { projectHarnessPanel } from '../../client/src/harness-view'
import { collectBrainStats } from './brain-stats'
import { collectHarnessStats } from './harness-stats'
import { collectMomentumStats } from './momentum-stats'
import { STAKSMITH_PATH, VAULT_PATH } from './index'

const execFileAsync = promisify(execFile)
const HIGH_TODO_THRESHOLD = 10

test('harness panel numbers match status.js, harness-audit.js, catalog.js, and hooks.json', async () => {
  const [stats, status, audit, catalog, hooks] = await Promise.all([
    collectHarnessStats(STAKSMITH_PATH),
    cliJson('scripts/status.js', ['--json']),
    cliJson('scripts/harness-audit.js', ['--format', 'json']),
    cliJson('scripts/ci/catalog.js', ['--json'], { allowNonZero: true }),
    countHookCommands(STAKSMITH_PATH),
  ])

  assert.equal(stats.sources?.status.ok, true, stats.sources?.status.error ?? 'status.js failed')
  assert.equal(stats.sources?.audit.ok, true, stats.sources?.audit.error ?? 'harness-audit.js failed')
  assert.notEqual(stats.sources?.catalog.ok, false, stats.sources?.catalog.error ?? 'catalog.js produced no JSON')

  const panel = projectHarnessPanel(stats)
  const catalogRecord = asRecord(catalog)
  const catalogSection = asRecord(catalogRecord?.catalog)
  const statusRecord = asRecord(status)
  const auditRecord = asRecord(audit)

  assert.equal(tile(panel, 'Skills'), countOf(catalogSection, 'skills'))
  assert.equal(tile(panel, 'Commands'), countOf(catalogSection, 'commands'))
  assert.equal(tile(panel, 'Agents'), countOf(catalogSection, 'agents'))
  const catalogHooks = countOf(catalogSection, 'hooks')
  assert.equal(tile(panel, 'Hooks'), catalogHooks ?? hooks)
  assert.equal(panel.catalog.find((entry) => entry.label === 'Hooks')?.source, catalogHooks === null ? 'hooks/hooks.json' : 'catalog.js')

  assert.equal(panel.audit?.overall, `${auditRecord?.overall_score}/${auditRecord?.max_score}`)
  const categories = asRecord(auditRecord?.categories)
  assert.ok(categories, 'harness-audit.js did not return categories')
  for (const [name, value] of Object.entries(categories)) {
    const category = asRecord(value)
    const light = panel.audit?.lights.find((entry) => entry.name === name) as
      | { name: string; score: number | null; earned: number | null; max: number | null; label: string }
      | undefined
    assert.ok(light, `panel dropped audit category ${name}`)
    assert.equal(light.score, category?.score, name)
    assert.equal(light.earned, category?.earned, name)
    assert.equal(light.max, category?.max, name)
    assert.equal(light.label, `${category?.score}/10`, name)
  }

  const skillRuns = asRecord(statusRecord?.skillRuns)
  const skillSummary = asRecord(skillRuns?.summary)
  const windowSize = skillRuns?.windowSize
  const recent = Array.isArray(skillRuns?.recent) ? skillRuns.recent : []
  const visible = typeof windowSize === 'number' ? recent.slice(0, windowSize) : recent
  assert.equal(panel.skillRuns.windowLabel, `Skill runs (last ${windowSize})`)
  assert.equal(panel.skillRuns.successRate, rate(skillSummary?.successRate))
  assert.equal(panel.skillRuns.failureRate, rate(skillSummary?.failureRate))
  assert.equal(panel.skillRuns.recent.length, visible.length)
  assert.deepEqual(
    panel.skillRuns.recent.map((row) => [row.skill, row.outcome]),
    visible.map((entry) => {
      const row = asRecord(entry)
      const skill = text(row?.skillId) ?? 'unknown skill'
      const version = text(row?.skillVersion)
      return [version ? `${skill}@${version}` : skill, text(row?.outcome) ?? 'unknown']
    }),
  )

  const sessions = asRecord(statusRecord?.activeSessions)
  const sessionRows = Array.isArray(sessions?.sessions) ? sessions.sessions : []
  assert.equal(panel.sessions.activeCount, sessions?.activeCount)
  assert.equal(panel.sessions.items.length, sessionRows.length)
  assert.deepEqual(
    panel.sessions.items.map((row) => row.id),
    sessionRows.map((entry) => text(asRecord(entry)?.id) ?? 'session'),
  )

  const install = asRecord(statusRecord?.installHealth)
  const installations = Array.isArray(install?.installations) ? install.installations : []
  assert.equal(
    panel.install.summary,
    `${install?.healthyCount ?? 0} healthy · ${install?.warningCount ?? 0} warning · ${install?.totalCount} recorded`,
  )
  assert.equal(panel.install.items.length, installations.length)
  assert.deepEqual(
    panel.install.items.map((row) => [row.id, row.status]),
    installations.map((entry) => {
      const row = asRecord(entry)
      return [text(row?.targetId) ?? 'target', text(row?.status) ?? 'unknown']
    }),
  )

  const governance = asRecord(statusRecord?.governance)
  const events = Array.isArray(governance?.events) ? governance.events : []
  assert.equal(panel.governance.pendingCount, governance?.pendingCount)
  assert.equal(panel.governance.events.length, events.length)
  assert.deepEqual(
    panel.governance.events.map((row) => row.id),
    events.map((entry) => text(asRecord(entry)?.id) ?? 'event'),
  )
})

test('second-brain panel numbers match an independent vault recount and the momentum scripts', { timeout: 180_000 }, async () => {
  const now = new Date()
  const [weekId, previousWeekId] = await Promise.all([isoWeekFromDate(now), isoWeekFromDate(shiftDays(now, -7))])
  const skillDir = momentumSkillDir(STAKSMITH_PATH)
  const brainPromise = collectBrainStats(VAULT_PATH, { now })
  const [recount, reposScan, tasksScan, cachedFile] = await Promise.all([
    recountVault(VAULT_PATH, now),
    bashJson(path.join(skillDir, 'scripts', 'scan-repos.sh'), ['--from-notes', weekId], skillDir),
    bashJson(path.join(skillDir, 'scripts', 'scan-vault-tasks.sh'), ['--week', weekId], skillDir),
    readLastReport(skillDir),
  ])
  const [brain, momentum] = await Promise.all([brainPromise, collectMomentumStats({ staksmithPath: STAKSMITH_PATH, now })])

  assert.equal(brain.ok, true, brain.error ?? 'vault scan failed')
  const panel = projectBrainPanel({ ...brain, momentum })

  assert.equal(panel.total, recount.total)
  assert.equal(panel.inboxCount, recount.buckets.inbox)
  for (const key of ['inbox', 'projects', 'areas', 'resources', 'archive'] as const) {
    assert.equal(panel.para.find((slice) => slice.key === key)?.count, recount.buckets[key], key)
  }
  assert.equal(panel.residual.count, recount.buckets.notes + recount.buckets.weekly + recount.buckets.other)
  assert.equal(panel.orphans?.count, recount.orphans.count)
  assert.equal(panel.orphans?.deadEnds, recount.orphans.deadEnds)
  assert.equal(panel.orphans?.isolated, recount.orphans.isolated)
  assert.equal(panel.orphans?.unresolved, recount.orphans.unresolved)
  assert.equal(panel.activity?.created, recount.activity.created)
  assert.equal(panel.activity?.modified, recount.activity.modified)
  assert.equal(panel.activity?.touched, recount.activity.touched)
  assert.deepEqual(
    panel.activity?.days.map((day) => [day.date, day.created, day.modified]),
    recount.activity.byDay.map((day) => [day.date, day.created, day.modified]),
  )

  assert.equal(panel.momentum?.weekId, weekId)
  assert.equal(panel.momentum?.previousWeekId, previousWeekId)
  assert.equal(momentum.ok, true, momentum.error ?? 'live momentum scan failed')

  const repos = Array.isArray(reposScan) ? reposScan : []
  const repoRows = repos.flatMap((entry) => {
    const row = asRecord(entry)
    return typeof row?.name === 'string' ? [{ name: row.name, commits: numberOrZero(row.commit_count) }] : []
  })
  assert.equal(panel.momentum?.live?.commits, repoRows.reduce((sum, row) => sum + row.commits, 0))
  assert.equal(panel.momentum?.live?.activeRepos, repoRows.filter((row) => row.commits > 0).length)
  assert.deepEqual(
    [...(panel.momentum?.live?.repos ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    repoRows.filter((row) => row.commits > 0).sort((a, b) => a.name.localeCompare(b.name)),
  )

  const taskRows = Object.entries(asRecord(tasksScan) ?? {}).flatMap(([name, value]) => {
    const row = asRecord(value)
    if (!row) return []
    const pending = numberOrZero(row.pending_count)
    const completed = numberOrZero(row.completed_count)
    return pending === 0 && completed === 0 ? [] : [{ name, pending, completed }]
  })
  assert.equal(panel.momentum?.live?.tasksPending, taskRows.reduce((sum, row) => sum + row.pending, 0))
  assert.equal(panel.momentum?.live?.tasksCompleted, taskRows.reduce((sum, row) => sum + row.completed, 0))
  assert.equal(panel.highThreshold, HIGH_TODO_THRESHOLD)
  assert.equal(panel.projects.length, taskRows.length)
  for (const expected of taskRows) {
    const shown = panel.projects.find((row) => row.name === expected.name)
    assert.ok(shown, `panel dropped project ${expected.name}`)
    assert.equal(shown.pending, expected.pending, expected.name)
    assert.equal(shown.completed, expected.completed, expected.name)
    assert.equal(shown.high, expected.pending > HIGH_TODO_THRESHOLD, expected.name)
  }
  assert.equal(panel.highCount, taskRows.filter((row) => row.pending > HIGH_TODO_THRESHOLD).length)

  if (!cachedFile) {
    assert.equal(panel.momentum?.cached, null)
    assert.notEqual(panel.momentum?.cacheError, null)
    return
  }
  const metrics = asRecord(cachedFile.metrics)
  assert.equal(panel.momentum?.cached?.weekId, cachedFile.week_id)
  assert.equal(panel.momentum?.cached?.commits, numberOrZero(metrics?.total_commits))
  assert.equal(panel.momentum?.cached?.activeRepos, numberOrZero(metrics?.active_repos))
  assert.equal(panel.momentum?.cached?.tasksCompleted, numberOrZero(metrics?.tasks_completed))
  assert.equal(panel.momentum?.cached?.tasksPending, numberOrZero(metrics?.tasks_pending))
  const matches = cachedFile.week_id === previousWeekId
  assert.equal(panel.momentum?.cached?.matchesPreviousWeek, matches)
  assert.match(panel.momentum?.cached?.note ?? '', new RegExp(cachedFile.week_id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  if (!matches) assert.match(panel.momentum?.cached?.note ?? '', /not the previous week/)
})

async function cliJson(script: string, args: string[], options: { allowNonZero?: boolean } = {}): Promise<unknown> {
  try {
    const { stdout } = await execFileAsync(process.execPath, [script, ...args], {
      cwd: STAKSMITH_PATH,
      maxBuffer: 20 * 1024 * 1024,
    })
    return JSON.parse(stdout)
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout
    if (options.allowNonZero && stdout) return JSON.parse(stdout)
    throw error
  }
}

async function bashJson(scriptPath: string, args: string[], cwd: string): Promise<unknown> {
  const { stdout } = await execFileAsync('bash', [scriptPath, ...args], {
    cwd,
    maxBuffer: 20 * 1024 * 1024,
    timeout: 120_000,
  })
  return extractJson(stdout)
}

async function isoWeekFromDate(date: Date): Promise<string> {
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const args = process.platform === 'darwin'
    ? ['-j', '-f', '%Y-%m-%d', stamp, '+%G-W%V']
    : ['-d', stamp, '+%G-W%V']
  const { stdout } = await execFileAsync('date', args)
  return stdout.trim()
}

function shiftDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

function momentumSkillDir(staksmithPath: string): string {
  return process.env.MOMENTUM_SKILL_PATH
    ? expandHome(process.env.MOMENTUM_SKILL_PATH)
    : path.join(staksmithPath, 'skills', 'weekly-momentum-report')
}

async function readLastReport(skillDir: string): Promise<{ week_id: string; metrics: unknown } | null> {
  const config = JSON.parse(await fs.readFile(path.join(skillDir, 'config.json'), 'utf8')) as { cache_path?: string }
  if (!config.cache_path) return null
  const cachePath = path.join(expandHome(config.cache_path), 'last-report.json')
  try {
    const parsed = JSON.parse(await fs.readFile(cachePath, 'utf8')) as { week_id?: unknown; metrics?: unknown }
    if (typeof parsed.week_id !== 'string' || !parsed.metrics) return null
    return { week_id: parsed.week_id, metrics: parsed.metrics }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return null
    throw error
  }
}

async function countHookCommands(staksmithPath: string): Promise<number> {
  const raw = JSON.parse(await fs.readFile(path.join(staksmithPath, 'hooks', 'hooks.json'), 'utf8')) as { hooks?: unknown }
  const hooks = raw.hooks && typeof raw.hooks === 'object' ? raw.hooks : raw
  const matchers = Array.isArray(hooks) ? [hooks] : Object.values(hooks as Record<string, unknown>)
  return matchers.reduce<number>((sum, matcher) => {
    if (!Array.isArray(matcher)) return sum
    return sum + matcher.reduce<number>((inner, entry) => {
      const commands = asRecord(entry)?.hooks
      return inner + (Array.isArray(commands) ? commands.length : 0)
    }, 0)
  }, 0)
}

interface Recount {
  total: number
  buckets: Record<'inbox' | 'projects' | 'areas' | 'resources' | 'archive' | 'notes' | 'weekly' | 'other', number>
  orphans: { count: number; deadEnds: number; isolated: number; unresolved: number }
  activity: { created: number; modified: number; touched: number; byDay: Array<{ date: string; created: number; modified: number }> }
}

async function recountVault(vaultPath: string, now: Date): Promise<Recount> {
  const files = await walkVault(vaultPath)
  const buckets = { inbox: 0, projects: 0, areas: 0, resources: 0, archive: 0, notes: 0, weekly: 0, other: 0 }
  for (const file of files) {
    if (file.isNote) buckets[bucketFor(file.rel)] += 1
  }
  const graph = linkGraph(files)
  let orphanCount = 0
  let deadEnds = 0
  let isolated = 0
  for (const file of files) {
    if (!file.graphEligible) continue
    const orphan = !graph.incoming.has(file.rel)
    const deadEnd = file.outgoing.length === 0
    if (orphan) orphanCount += 1
    if (deadEnd) deadEnds += 1
    if (orphan && deadEnd) isolated += 1
  }
  return {
    total: files.filter((file) => file.isNote).length,
    buckets,
    orphans: { count: orphanCount, deadEnds, isolated, unresolved: graph.unresolved },
    activity: activityFor(files.filter((file) => file.isNote), now),
  }
}

interface VaultFile {
  rel: string
  stem: string
  base: string
  isNote: boolean
  graphEligible: boolean
  mtimeMs: number
  createdMs: number
  outgoing: string[]
}

async function walkVault(vaultPath: string): Promise<VaultFile[]> {
  const rels: string[] = []
  await walk(vaultPath, '', rels)
  const files: VaultFile[] = []
  for (let i = 0; i < rels.length; i += 32) {
    const chunk = await Promise.all(rels.slice(i, i + 32).map((rel) => readVaultFile(vaultPath, rel)))
    files.push(...chunk)
  }
  return files
}

async function walk(dir: string, relPrefix: string, acc: string[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === '_templates') continue
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel, acc)
    else if (entry.isFile()) acc.push(rel)
  }
}

async function readVaultFile(vaultPath: string, rel: string): Promise<VaultFile> {
  const abs = path.join(vaultPath, rel)
  const name = path.posix.basename(rel)
  const isNote = name.endsWith('.md')
  const info = await fs.stat(abs)
  const text = isNote ? await fs.readFile(abs, 'utf8') : ''
  return {
    rel,
    stem: isNote ? name.slice(0, -3) : name,
    base: name,
    isNote,
    graphEligible: isNote && !name.endsWith('.excalidraw.md'),
    mtimeMs: info.mtimeMs,
    createdMs: (isNote ? frontmatterCreated(text) : null) ?? info.birthtimeMs,
    outgoing: isNote ? wikilinkTargets(text) : [],
  }
}

function bucketFor(rel: string): Recount['buckets'] extends Record<infer K, number> ? K : never {
  const top = rel.split('/')[0]
  const dirs = {
    inbox: '0. Inbox',
    projects: '1. Projects',
    areas: '2. Areas',
    resources: '3. Resources',
    archive: '4. Archive',
    notes: '5. Notes',
    weekly: '_Weekly',
  } as const
  for (const [key, dir] of Object.entries(dirs) as Array<[keyof typeof dirs, string]>) {
    if (top === dir) return key
  }
  return 'other'
}

function frontmatterCreated(text: string): number | null {
  if (!text.startsWith('---')) return null
  const end = text.indexOf('\n---', 3)
  const head = (end === -1 ? text : text.slice(0, end)).slice(0, 4000)
  const match = head.match(/^created:\s*['"]?(\d{4}-\d{2}-\d{2})/im)
  if (!match) return null
  const [year, month, day] = match[1].split('-').map(Number)
  const parsed = new Date(year, month - 1, day)
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime()
}

function wikilinkTargets(text: string): string[] {
  const targets: string[] = []
  for (const match of text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    let inner = match[1]
    const alias = inner.indexOf('|')
    if (alias >= 0) inner = inner.slice(0, alias)
    const heading = inner.indexOf('#')
    if (heading >= 0) inner = inner.slice(0, heading)
    inner = inner.trim().replace(/\\/g, '/')
    if (inner) targets.push(inner)
  }
  return targets
}

function linkGraph(files: VaultFile[]): { incoming: Set<string>; unresolved: number } {
  const byPath = new Map<string, VaultFile>()
  const byStem = new Map<string, VaultFile[]>()
  const byBase = new Map<string, VaultFile[]>()
  for (const file of files) {
    byPath.set(file.rel.toLowerCase(), file)
    if (file.isNote) {
      byPath.set(file.rel.slice(0, -3).toLowerCase(), file)
      pushMulti(byStem, file.stem.toLowerCase(), file)
    }
    pushMulti(byBase, file.base.toLowerCase(), file)
  }
  const incoming = new Set<string>()
  const missing = new Set<string>()
  for (const file of files) {
    if (!file.isNote) continue
    for (const target of file.outgoing) {
      const resolved = resolveTarget(target, file, byPath, byStem, byBase)
      if (!resolved) {
        missing.add(target.toLowerCase())
        continue
      }
      if (resolved.isNote && resolved.rel !== file.rel) incoming.add(resolved.rel)
    }
  }
  return { incoming, unresolved: missing.size }
}

function resolveTarget(
  target: string,
  from: VaultFile,
  byPath: Map<string, VaultFile>,
  byStem: Map<string, VaultFile[]>,
  byBase: Map<string, VaultFile[]>,
): VaultFile | null {
  const normalized = target.replace(/\.md$/i, '').toLowerCase()
  if (normalized.includes('/')) return byPath.get(normalized) ?? byPath.get(target.toLowerCase()) ?? null
  const stems = byStem.get(normalized) ?? []
  if (stems.length === 1) return stems[0]
  if (stems.length > 1) {
    const fromDir = path.posix.dirname(from.rel)
    return stems.find((note) => path.posix.dirname(note.rel) === fromDir) ?? null
  }
  const bases = byBase.get(target.toLowerCase()) ?? []
  return bases.length === 1 ? bases[0] : null
}

function activityFor(notes: VaultFile[], now: Date): Recount['activity'] {
  const keys = dayKeys(now, 7)
  const index = new Map(keys.map((date, i) => [date, i]))
  const byDay = keys.map((date) => ({ date, created: 0, modified: 0 }))
  let created = 0
  let modified = 0
  let touched = 0
  for (const note of notes) {
    const createdKey = index.get(localDateKey(new Date(note.createdMs)))
    const modifiedKey = index.get(localDateKey(new Date(note.mtimeMs)))
    if (createdKey !== undefined) {
      byDay[createdKey].created += 1
      created += 1
    }
    if (modifiedKey !== undefined) {
      byDay[modifiedKey].modified += 1
      modified += 1
    }
    if (createdKey !== undefined || modifiedKey !== undefined) touched += 1
  }
  return { created, modified, touched, byDay }
}

function dayKeys(now: Date, days: number): string[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const keys: string[] = []
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(start)
    day.setDate(start.getDate() - offset)
    keys.push(localDateKey(day))
  }
  return keys
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function pushMulti(map: Map<string, VaultFile[]>, key: string, file: VaultFile): void {
  const existing = map.get(key)
  if (existing) existing.push(file)
  else map.set(key, [file])
}

function tile(panel: ReturnType<typeof projectHarnessPanel>, label: string): number | null {
  return panel.catalog.find((entry) => entry.label === label)?.value ?? null
}

function countOf(section: Record<string, unknown> | null, key: string): number | null {
  const entry = asRecord(section?.[key])
  return typeof entry?.count === 'number' ? entry.count : null
}

function rate(value: unknown): string {
  return typeof value === 'number' ? `${value}%` : 'n/a'
}

function extractJson(stdout: string): unknown {
  const trimmed = stdout.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = Math.min(...['{', '['].map((token) => {
      const index = trimmed.indexOf(token)
      return index === -1 ? Number.POSITIVE_INFINITY : index
    }))
    const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'))
    if (Number.isFinite(start) && end > start) return JSON.parse(trimmed.slice(start, end + 1))
    throw new Error('stdout was not JSON')
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function expandHome(filePath: string): string {
  if (filePath === '~') return os.homedir()
  if (filePath.startsWith('~/')) return path.join(os.homedir(), filePath.slice(2))
  return filePath
}
