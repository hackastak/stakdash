export const AUDIT_CATEGORIES = [
  'Tool Coverage',
  'Context Efficiency',
  'Quality Gates',
  'Memory Persistence',
  'Eval Coverage',
  'Security Guardrails',
  'Cost Efficiency',
] as const

export type Stoplight = 'green' | 'amber' | 'red' | 'unknown'

export interface CatalogTile {
  label: string
  value: number | null
  source: string
}

export interface AuditLight {
  name: string
  score: number | null
  earned: number | null
  max: number | null
  tone: Stoplight
  label: string
}

export interface SkillRunRow {
  id: string
  skill: string
  outcome: string
  tone: 'success' | 'failure' | 'unknown'
  when: string
  detail: string | null
}

export interface SessionRow {
  id: string
  context: string
  state: string
  repo: string
  when: string
}

export interface HarnessPanelModel {
  generatedAt: string | null
  error: string | null
  ok: boolean
  warnings: string[]
  catalog: CatalogTile[]
  audit: {
    scope: string | null
    overall: string
    lights: AuditLight[]
  } | null
  skillRuns: {
    windowLabel: string
    successRate: string
    failureRate: string
    recent: SkillRunRow[]
  }
  sessions: {
    activeCount: number | null
    items: SessionRow[]
  }
  install: {
    status: string
    tone: Stoplight
    summary: string
    items: Array<{ id: string; status: string; root: string }>
  }
  governance: {
    pendingCount: number | null
    tone: Stoplight
    events: Array<{ id: string; type: string; when: string }>
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return null
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function stoplightForScore(score: number | null): Stoplight {
  if (score === null) return 'unknown'
  if (score >= 8) return 'green'
  if (score >= 5) return 'amber'
  return 'red'
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(date)} UTC`
}

function rate(value: unknown): string {
  return typeof value === 'number' ? `${value}%` : 'n/a'
}

function outcomeTone(outcome: string): SkillRunRow['tone'] {
  const normalized = outcome.toLowerCase()
  if (['success', 'succeeded', 'passed'].includes(normalized)) return 'success'
  if (['failure', 'failed', 'error'].includes(normalized)) return 'failure'
  return 'unknown'
}

export function sessionContext(repoRoot: string | null, staksmithPath: string | null): string {
  if (!repoRoot) return 'Unknown repo'
  const repo = repoRoot.replace(/\/$/, '')
  const smith = staksmithPath?.replace(/\/$/, '')
  if (smith && (repo === smith || repo.startsWith(`${smith}/`))) return 'Staksmith'
  const name = repo.split('/').filter(Boolean).at(-1)
  return name ?? repo
}

function catalogTiles(summary: Record<string, unknown> | null, catalogOk: boolean): CatalogTile[] {
  const catalog = asRecord(summary?.catalog)
  const hooksSource = catalog?.hooksSource === 'catalog' ? 'catalog.js' : 'hooks/hooks.json'
  const source = catalogOk ? 'catalog.js' : 'catalog.js unavailable'
  return [
    { label: 'Skills', value: num(catalog?.skills), source },
    { label: 'Commands', value: num(catalog?.commands), source },
    { label: 'Agents', value: num(catalog?.agents), source },
    { label: 'Hooks', value: num(catalog?.hooks), source: num(catalog?.hooks) === null ? 'not in catalog' : hooksSource },
  ]
}

function auditLights(summary: Record<string, unknown> | null): HarnessPanelModel['audit'] {
  const audit = asRecord(summary?.audit)
  if (!audit) return null
  const categories = asArray(audit.categories)
  const byName = new Map(
    categories.map((entry) => {
      const record = asRecord(entry)
      return [text(record?.name) ?? '', record] as const
    }),
  )
  const names: string[] = [...AUDIT_CATEGORIES]
  for (const name of byName.keys()) {
    if (name && !names.includes(name)) names.push(name)
  }
  return {
    scope: text(audit.scope),
    overall:
      num(audit.overallScore) !== null && num(audit.maxScore) !== null
        ? `${audit.overallScore}/${audit.maxScore}`
        : '—',
    lights: names.map((name) => {
      const category = byName.get(name) ?? null
      const score = num(category?.score)
      const earned = num(category?.earned)
      const max = num(category?.max)
      return {
        name,
        score,
        earned,
        max,
        tone: stoplightForScore(score),
        label: score === null ? '—' : `${score}/10`,
      }
    }),
  }
}

function skillRuns(summary: Record<string, unknown> | null): HarnessPanelModel['skillRuns'] {
  const section = asRecord(summary?.skillRuns)
  const stats = asRecord(section?.summary)
  const windowSize = num(section?.windowSize)
  const rows = asArray(section?.recent)
  const visible = windowSize === null ? rows : rows.slice(0, windowSize)
  const recent = visible.map((entry) => {
    const row = asRecord(entry)
    const outcome = text(row?.outcome) ?? 'unknown'
    const skill = text(row?.skillId) ?? 'unknown skill'
    const version = text(row?.skillVersion)
    return {
      id: text(row?.id) ?? skill,
      skill: version ? `${skill}@${version}` : skill,
      outcome,
      tone: outcomeTone(outcome),
      when: formatTimestamp(text(row?.createdAt)),
      detail: text(row?.failureReason) ?? text(row?.taskDescription),
    }
  })
  return {
    windowLabel: windowSize === null ? 'Recent skill runs' : `Skill runs (last ${windowSize})`,
    successRate: rate(stats?.successRate),
    failureRate: rate(stats?.failureRate),
    recent,
  }
}

function sessions(summary: Record<string, unknown> | null, staksmithPath: string | null): HarnessPanelModel['sessions'] {
  const section = asRecord(summary?.activeSessions)
  return {
    activeCount: num(section?.activeCount),
    items: asArray(section?.sessions).map((entry) => {
      const row = asRecord(entry)
      const repo = text(row?.repoRoot)
      return {
        id: text(row?.id) ?? 'session',
        context: sessionContext(repo, staksmithPath),
        state: text(row?.state) ?? 'unknown',
        repo: repo ?? 'unknown repo',
        when: formatTimestamp(text(row?.startedAt)),
      }
    }),
  }
}

function install(summary: Record<string, unknown> | null): HarnessPanelModel['install'] {
  const section = asRecord(summary?.installHealth)
  const status = text(section?.status) ?? 'unknown'
  const tone: Stoplight = status === 'healthy' ? 'green' : status === 'warning' ? 'amber' : status === 'missing' ? 'red' : 'unknown'
  const total = num(section?.totalCount)
  const healthy = num(section?.healthyCount)
  const warning = num(section?.warningCount)
  return {
    status,
    tone,
    summary:
      total === null ? 'Install health unavailable' : `${healthy ?? 0} healthy · ${warning ?? 0} warning · ${total} recorded`,
    items: asArray(section?.installations).map((entry) => {
      const row = asRecord(entry)
      return {
        id: text(row?.targetId) ?? 'target',
        status: text(row?.status) ?? 'unknown',
        root: text(row?.targetRoot) ?? 'unknown root',
      }
    }),
  }
}

function governance(summary: Record<string, unknown> | null): HarnessPanelModel['governance'] {
  const section = asRecord(summary?.governance)
  const pendingCount = num(section?.pendingCount)
  return {
    pendingCount,
    tone: pendingCount === null ? 'unknown' : pendingCount > 0 ? 'amber' : 'green',
    events: asArray(section?.events).map((entry) => {
      const row = asRecord(entry)
      return {
        id: text(row?.id) ?? 'event',
        type: text(row?.eventType) ?? 'event',
        when: formatTimestamp(text(row?.createdAt)),
      }
    }),
  }
}

export function projectHarnessPanel(payload: unknown): HarnessPanelModel {
  const root = asRecord(payload)
  const summary = asRecord(root?.summary)
  const sources = asRecord(root?.sources)
  const warnings: string[] = []
  for (const key of ['status', 'audit', 'catalog'] as const) {
    const source = asRecord(sources?.[key])
    const problem = text(source?.error) ?? text(source?.warning)
    if (problem) warnings.push(`${key}: ${problem}`)
  }
  const catalogSource = asRecord(sources?.catalog)
  return {
    generatedAt: formatTimestamp(text(root?.generatedAt)),
    error: text(root?.error),
    ok: root?.ok === true,
    warnings,
    catalog: catalogTiles(summary, catalogSource?.ok !== false),
    audit: auditLights(summary),
    skillRuns: skillRuns(summary),
    sessions: sessions(summary, text(root?.staksmithPath)),
    install: install(summary),
    governance: governance(summary),
  }
}
