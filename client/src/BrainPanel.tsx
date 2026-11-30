import { projectBrainPanel, type ParaSlice } from './brain-view'
import { useStats } from './useStats'

const PARA_COLOR: Record<string, string> = {
  inbox: 'bg-amber-400',
  projects: 'bg-sky-500',
  areas: 'bg-emerald-500',
  resources: 'bg-violet-500',
  archive: 'bg-slate-400',
  residual: 'bg-slate-300 dark:bg-slate-600',
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  )
}

function ParaLegend({ slices }: { slices: ParaSlice[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
      {slices.map((slice) => (
        <li key={slice.key} className="flex items-center gap-1.5">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${PARA_COLOR[slice.key]}`} aria-hidden="true" />
          <span>
            {slice.label} {slice.count}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function BrainPanel() {
  const { data, error, loading, reload } = useStats('/api/stats/brain')
  const model = data ? projectBrainPanel(data) : null
  const problem = error ?? model?.error ?? null
  const slices = model ? [...model.para, model.residual] : []

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Second brain</h2>
          <p className="text-xs text-slate-500">
            {model?.generatedAt ? `Updated ${model.generatedAt}` : 'Notes, PARA, orphans, and this week’s momentum'}
          </p>
        </div>
        <button
          onClick={() => void reload()}
          disabled={loading}
          className="rounded-md border border-slate-300 px-3 py-1 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      {problem && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{problem}</p>}
      {!model && !problem && <p className="text-sm text-slate-500">{loading ? 'Loading vault stats…' : 'No data.'}</p>}

      {model && (
        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-sm font-semibold">Notes</h3>
              <p className="text-xs text-slate-500">{model.total ?? '—'} total</p>
            </div>
            <div
              className="flex h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-900"
              role="img"
              aria-label={slices.map((slice) => `${slice.label} ${slice.count}`).join(', ')}
            >
              {slices.map((slice) =>
                slice.count > 0 ? (
                  <div
                    key={slice.key}
                    className={PARA_COLOR[slice.key]}
                    style={{ width: `${slice.percent}%` }}
                    title={`${slice.label}: ${slice.count}`}
                  />
                ) : null,
              )}
            </div>
            <ParaLegend slices={slices} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <h3 className="mb-2 text-sm font-semibold">Inbox</h3>
              <Metric label="Notes in 0. Inbox" value={model.inboxCount ?? '—'} />
              <p className="mt-2 text-xs text-slate-500">Note count is not flagged. High is per project, below.</p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <h3 className="mb-2 text-sm font-semibold">Orphans</h3>
              {model.orphans ? (
                <>
                  <Metric label="No incoming link" value={model.orphans.count} />
                  <p className="mt-2 text-xs text-slate-500">
                    Dead-ends {model.orphans.deadEnds} · Isolated {model.orphans.isolated} · Unresolved {model.orphans.unresolved}
                  </p>
                </>
              ) : (
                <p className="text-sm text-slate-500">Orphan scan unavailable.</p>
              )}
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <h3 className="mb-2 text-sm font-semibold">Last 7 days</h3>
              {model.activity ? (
                <>
                  <p className="text-xs text-slate-500">
                    Since {model.activity.since}: {model.activity.created} created · {model.activity.modified} modified ·{' '}
                    {model.activity.touched} touched
                  </p>
                  <div className="mt-3 flex h-16 items-end gap-1" aria-hidden="true">
                    {model.activity.days.map((day) => (
                      <div key={day.date} className="flex h-full flex-1 flex-col justify-end" title={`${day.date}: ${day.created} created, ${day.modified} modified`}>
                        <div className="rounded-sm bg-sky-500" style={{ height: `${Math.max(day.total > 0 ? 8 : 0, day.height)}%` }} />
                      </div>
                    ))}
                  </div>
                  <ul className="mt-1 flex gap-1 text-[10px] text-slate-500">
                    {model.activity.days.map((day) => (
                      <li key={day.date} className="flex-1 truncate text-center" title={`${day.date}: ${day.created} created, ${day.modified} modified`}>
                        {day.label}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-sm text-slate-500">Activity unavailable.</p>
              )}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-semibold">Project backlog</h3>
              <p className="text-xs text-slate-500">
                High when a project has more than {model.highThreshold} open todos
                {model.highCount > 0 ? ` · ${model.highCount} high` : ''}
              </p>
            </div>
            {model.projects.length === 0 ? (
              <p className="text-sm text-slate-500">No project todos in this week’s task scan.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {model.projects.map((project) => (
                  <li key={project.name} className="flex items-baseline justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
                    <span className="font-medium">{project.name}</span>
                    <span className="text-xs text-slate-500">
                      <span className={project.high ? 'font-semibold text-red-600 dark:text-red-400' : ''}>
                        {project.pending} open{project.high ? ' · high' : ''}
                      </span>
                      {project.completed > 0 ? ` · ${project.completed} done this week` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold">Weekly momentum</h3>
            {!model.momentum && <p className="text-sm text-slate-500">Momentum scan was not included.</p>}
            {model.momentum && (
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">This week · live · {model.momentum.weekId}</p>
                  {model.momentum.live ? (
                    <>
                      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                        <div>
                          <dt className="text-xs text-slate-500">Commits</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.live.commits}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-slate-500">Active repos</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.live.activeRepos}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-slate-500">Tasks completed</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.live.tasksCompleted}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-slate-500">Tasks pending</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.live.tasksPending}</dd>
                        </div>
                      </dl>
                      <p className="mt-2 text-xs text-slate-500">
                        {model.momentum.live.repos.length === 0
                          ? 'No commits recorded this week.'
                          : model.momentum.live.repos.map((repo) => `${repo.name} ${repo.commits}`).join(' · ')}
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-red-600 dark:text-red-400">{model.momentum.liveError}</p>
                  )}
                </div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Cached report</p>
                  {model.momentum.cached ? (
                    <>
                      <p className="mt-1 text-xs text-slate-500">
                        {model.momentum.cached.weekId}
                        {model.momentum.cached.generatedAt ? ` · ${model.momentum.cached.generatedAt}` : ''}
                      </p>
                      <p className={`mt-1 text-xs ${model.momentum.cached.matchesPreviousWeek ? 'text-slate-500' : 'text-amber-700 dark:text-amber-300'}`}>
                        {model.momentum.cached.note}
                      </p>
                      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                        <div>
                          <dt className="text-xs text-slate-500">Commits</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.cached.commits}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-slate-500">Active repos</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.cached.activeRepos}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-slate-500">Tasks completed</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.cached.tasksCompleted}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-slate-500">Tasks pending</dt>
                          <dd className="font-semibold tabular-nums">{model.momentum.cached.tasksPending}</dd>
                        </div>
                      </dl>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-slate-500">{model.momentum.cacheError}</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
