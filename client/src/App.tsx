import { HarnessPanel } from './HarnessPanel'
import { useStats } from './useStats'

function Panel({ title, path }: { title: string; path: string }) {
  const { data, error, loading, reload } = useStats(path)
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button
          onClick={() => void reload()}
          disabled={loading}
          className="rounded-md border border-slate-300 px-3 py-1 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>
      {error && <p className="text-sm text-red-600 dark:text-red-400">Error: {error}</p>}
      {data && (
        <pre className="overflow-auto rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-900 dark:text-slate-300">
          {JSON.stringify(data, null, 2)}
        </pre>
      )}
      {!data && !error && !loading && <p className="text-sm text-slate-500">No data.</p>}
    </section>
  )
}

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-700">
        <div className="mx-auto max-w-5xl px-4 py-4">
          <h1 className="text-xl font-bold">stakdash</h1>
          <p className="text-sm text-slate-500">Harness &amp; second-brain cockpit</p>
        </div>
      </header>
      <main className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-6">
        <HarnessPanel />
        <Panel title="Second brain" path="/api/stats/brain" />
      </main>
    </div>
  )
}
