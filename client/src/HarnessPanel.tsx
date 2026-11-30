import { projectHarnessPanel, type Stoplight } from './harness-view'
import { useStats } from './useStats'

const TONE: Record<Stoplight, string> = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-400',
  red: 'bg-red-500',
  unknown: 'bg-slate-300 dark:bg-slate-600',
}

const OUTCOME: Record<string, string> = {
  success: 'text-emerald-700 dark:text-emerald-300',
  failure: 'text-red-700 dark:text-red-300',
  unknown: 'text-slate-500',
}

function ToneDot({ tone, label }: { tone: Stoplight; label: string }) {
  return <span className={`mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${TONE[tone]}`} aria-hidden="true" title={label} />
}

export function HarnessPanel() {
  const { data, error, loading, reload } = useStats('/api/stats/harness')
  const model = data ? projectHarnessPanel(data) : null
  const problem = error ?? model?.error ?? null

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Harness</h2>
          <p className="text-xs text-slate-500">
            {model?.generatedAt ? `Updated ${model.generatedAt}` : 'Catalog, audit, sessions, and install health'}
            {model ? ` · ${model.ok ? 'sources ok' : 'a source needs attention'}` : ''}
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
      {model?.warnings.map((warning) => (
        <p key={warning} className="mb-2 text-sm text-amber-700 dark:text-amber-300">
          {warning}
        </p>
      ))}

      {!model && !problem && <p className="text-sm text-slate-500">{loading ? 'Loading harness stats…' : 'No data.'}</p>}

      {model && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {model.catalog.map((tile) => (
              <div key={tile.label} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
                <p className="text-xs uppercase tracking-wide text-slate-500">{tile.label}</p>
                <p className="text-2xl font-semibold tabular-nums">{tile.value ?? '—'}</p>
                <p className="truncate text-xs text-slate-400" title={tile.source}>
                  {tile.source}
                </p>
              </div>
            ))}
          </div>

          <div>
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-sm font-semibold">Audit scorecard</h3>
              <p className="text-xs text-slate-500">
                {model.audit ? `${model.audit.overall}${model.audit.scope ? ` · ${model.audit.scope}` : ''}` : 'unavailable'}
              </p>
            </div>
            {model.audit ? (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
                {model.audit.lights.map((light) => (
                  <li
                    key={light.name}
                    className="flex items-start gap-2 rounded-lg bg-slate-50 px-2 py-2 text-xs dark:bg-slate-900"
                    aria-label={`${light.name} ${light.label}, ${light.tone}`}
                  >
                    <ToneDot tone={light.tone} label={light.tone} />
                    <span>
                      <span className="block font-medium leading-snug">{light.name}</span>
                      <span className="text-slate-500">
                        {light.label}
                        {light.earned !== null && light.max !== null ? ` · ${light.earned}/${light.max}` : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">Audit JSON was not available.</p>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-1 text-sm font-semibold">{model.skillRuns.windowLabel}</h3>
              <p className="mb-2 text-xs text-slate-500">
                Success {model.skillRuns.successRate} · Failure {model.skillRuns.failureRate}
              </p>
              {model.skillRuns.recent.length === 0 ? (
                <p className="text-sm text-slate-500">No recent skill runs.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {model.skillRuns.recent.map((run) => (
                    <li key={run.id} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">{run.skill}</span>
                        <span className={OUTCOME[run.tone]}>{run.outcome}</span>
                      </div>
                      <p className="text-xs text-slate-500">{run.when}</p>
                      {run.detail && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{run.detail}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-1 text-sm font-semibold">Active sessions</h3>
              <p className="mb-2 text-xs text-slate-500">
                {model.sessions.activeCount === null ? 'Unavailable' : `${model.sessions.activeCount} active`} · started time from status.js
              </p>
              {model.sessions.items.length === 0 ? (
                <p className="text-sm text-slate-500">No active sessions.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {model.sessions.items.map((session) => (
                    <li key={session.id} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">{session.context}</span>
                        <span className="text-xs uppercase text-slate-500">{session.state}</span>
                      </div>
                      <p className="truncate text-xs text-slate-500" title={session.repo}>
                        {session.repo}
                      </p>
                      <p className="text-xs text-slate-500">Started {session.when}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold">
                <ToneDot tone={model.install.tone} label={model.install.status} />
                Install health
                <span className="font-normal text-slate-500">{model.install.status}</span>
              </h3>
              <p className="mb-2 text-xs text-slate-500">{model.install.summary}</p>
              {model.install.items.length === 0 ? (
                <p className="text-sm text-slate-500">No installations recorded.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {model.install.items.map((item) => (
                    <li key={item.id}>
                      <span className="font-medium">{item.id}</span>{' '}
                      <span className="text-slate-500">
                        {item.status} · {item.root}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold">
                <ToneDot tone={model.governance.tone} label={model.governance.pendingCount === null ? 'unknown' : `${model.governance.pendingCount} pending`} />
                Governance
                <span className="font-normal text-slate-500">
                  {model.governance.pendingCount === null ? 'unavailable' : `${model.governance.pendingCount} pending`}
                </span>
              </h3>
              {model.governance.events.length === 0 ? (
                <p className="text-sm text-slate-500">No pending governance events.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {model.governance.events.map((event) => (
                    <li key={event.id}>
                      <span className="font-medium">{event.type}</span> <span className="text-slate-500">{event.when}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
