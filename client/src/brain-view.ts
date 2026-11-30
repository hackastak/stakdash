export const PARA_BUCKETS = [
  { key: 'inbox', label: 'Inbox' },
  { key: 'projects', label: 'Projects' },
  { key: 'areas', label: 'Areas' },
  { key: 'resources', label: 'Resources' },
  { key: 'archive', label: 'Archive' },
] as const

export interface ParaSlice {
  key: string
  label: string
  count: number
  percent: number
}

export interface ProjectRow {
  name: string
  pending: number
  completed: number
  high: boolean
}

export interface ActivityDay {
  date: string
  label: string
  created: number
  modified: number
  total: number
  height: number
}

export interface BrainPanelModel {
  generatedAt: string | null
  error: string | null
  ok: boolean
  total: number | null
  para: ParaSlice[]
  residual: ParaSlice
  inboxCount: number | null
  projects: ProjectRow[]
  highThreshold: number
  highCount: number
  orphans: { count: number; deadEnds: number; isolated: number; unresolved: number } | null
  activity: {
    since: string
    created: number
    modified: number
    touched: number
    days: ActivityDay[]
  } | null
  momentum: {
    weekId: string
    previousWeekId: string
    liveError: string | null
    live: {
      commits: number
      activeRepos: number
      tasksCompleted: number
      tasksPending: number
      repos: Array<{ name: string; commits: number }>
    } | null
    cached: {
      weekId: string
      generatedAt: string | null
      commits: number
      activeRepos: number
      tasksCompleted: number
      tasksPending: number
      matchesPreviousWeek: boolean
      note: string
    } | null
    cacheError: string | null
  } | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function percent(count: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((count / total) * 1000) / 10
}

export function projectBrainPanel(payload: unknown): BrainPanelModel {
  const root = asRecord(payload)
  const buckets = asRecord(root?.buckets)
  const total = asNumber(root?.total)
  const notes = asNumber(buckets?.notes) ?? 0
  const weekly = asNumber(buckets?.weekly) ?? 0
  const other = asNumber(buckets?.other) ?? 0
  const residualCount = notes + weekly + other
  const denominator = total ?? 0
  const para = PARA_BUCKETS.map((bucket) => {
    const count = asNumber(buckets?.[bucket.key]) ?? 0
    return { ...bucket, count, percent: percent(count, denominator) }
  })
  const orphans = asRecord(root?.orphans)
  const activity = asRecord(root?.activity)
  const days = Array.isArray(activity?.byDay) ? activity.byDay : []
  const activityDays = days.flatMap((day) => {
    const record = asRecord(day)
    if (!record || typeof record.date !== 'string') return []
    const created = asNumber(record.created) ?? 0
    const modified = asNumber(record.modified) ?? 0
    return [{ date: record.date, label: record.date.slice(5), created, modified, total: created + modified, height: 0 }]
  })
  const peak = Math.max(1, ...activityDays.map((day) => day.total))
  const scaledDays = activityDays.map((day) => ({ ...day, height: Math.round((day.total / peak) * 100) }))
  const momentum = projectMomentum(root?.momentum)

  return {
    generatedAt: typeof root?.generatedAt === 'string' ? root.generatedAt : null,
    error: typeof root?.error === 'string' ? root.error : null,
    ok: root?.ok === true,
    total,
    para,
    residual: {
      key: 'residual',
      label: 'Notes, weekly, other',
      count: residualCount,
      percent: percent(residualCount, denominator),
    },
    inboxCount: asNumber(root?.inboxBacklog),
    projects: momentum?.projects ?? [],
    highThreshold: momentum?.highThreshold ?? 10,
    highCount: (momentum?.projects ?? []).filter((project) => project.high).length,
    orphans: orphans
      ? {
          count: asNumber(orphans.count) ?? 0,
          deadEnds: asNumber(orphans.deadEnds) ?? 0,
          isolated: asNumber(orphans.isolated) ?? 0,
          unresolved: asNumber(orphans.unresolved) ?? 0,
        }
      : null,
    activity:
      activity && typeof activity.since === 'string'
        ? {
            since: activity.since,
            created: asNumber(activity.created) ?? 0,
            modified: asNumber(activity.modified) ?? 0,
            touched: asNumber(activity.touched) ?? 0,
            days: scaledDays,
          }
        : null,
    momentum: momentum?.panel ?? null,
  }
}

function projectMomentum(value: unknown): { projects: ProjectRow[]; highThreshold: number; panel: BrainPanelModel['momentum'] } | null {
  const root = asRecord(value)
  if (!root) return null
  const projects = Array.isArray(root.projects)
    ? root.projects.flatMap((item) => {
        const record = asRecord(item)
        if (!record || typeof record.name !== 'string') return []
        return [
          {
            name: record.name,
            pending: asNumber(record.pending) ?? 0,
            completed: asNumber(record.completed) ?? 0,
            high: record.high === true,
          },
        ]
      })
    : []
  const live = asRecord(root.live)
  const cached = asRecord(root.cached)
  const cachedMetrics = asRecord(cached?.metrics)
  const previousWeekId = typeof root.previousWeekId === 'string' ? root.previousWeekId : ''
  const matches = cached?.matchesPreviousWeek === true
  const cachedWeek = typeof cached?.weekId === 'string' ? cached.weekId : ''
  const sources = asRecord(root.sources)
  const cacheSource = asRecord(sources?.cache)
  return {
    projects,
    highThreshold: asNumber(root.highThreshold) ?? 10,
    panel: {
      weekId: typeof root.weekId === 'string' ? root.weekId : 'unknown',
      previousWeekId,
      liveError: root.ok === true ? null : typeof root.error === 'string' ? root.error : 'Live scan failed',
      live: live
        ? {
            commits: asNumber(live.totalCommits) ?? 0,
            activeRepos: asNumber(live.activeRepos) ?? 0,
            tasksCompleted: asNumber(live.tasksCompleted) ?? 0,
            tasksPending: asNumber(live.tasksPending) ?? 0,
            repos: Array.isArray(live.repos)
              ? live.repos.flatMap((repo) => {
                  const record = asRecord(repo)
                  if (!record || typeof record.name !== 'string') return []
                  return [{ name: record.name, commits: asNumber(record.commits) ?? 0 }]
                })
              : [],
          }
        : null,
      cached: cached
        ? {
            weekId: cachedWeek,
            generatedAt: typeof cached.generatedAt === 'string' ? cached.generatedAt : null,
            commits: asNumber(cachedMetrics?.totalCommits) ?? 0,
            activeRepos: asNumber(cachedMetrics?.activeRepos) ?? 0,
            tasksCompleted: asNumber(cachedMetrics?.tasksCompleted) ?? 0,
            tasksPending: asNumber(cachedMetrics?.tasksPending) ?? 0,
            matchesPreviousWeek: matches,
            note: matches
              ? `Cached report for the previous week (${cachedWeek}).`
              : `Last cached report is ${cachedWeek || 'unknown'}, not the previous week (${previousWeekId || 'unknown'}).`,
          }
        : null,
      cacheError: cached ? null : typeof cacheSource?.error === 'string' ? cacheSource.error : 'No cached report',
    },
  }
}
