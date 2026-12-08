import { useEffect, useMemo, useRef, useState } from 'react'
import {
  classifyRunRejection,
  filterCatalog,
  parseSseBuffer,
  type CatalogItem,
  type CatalogItemType,
  type ConsoleEvent,
} from './console-view'

const TYPE_BADGE: Record<CatalogItemType, string> = {
  command: 'bg-sky-100 text-sky-700 dark:bg-sky-900 dark:text-sky-200',
  skill: 'bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-200',
  agent: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-200',
}

interface RunState {
  running: boolean
  output: string
  session: string | null
  status: string | null
  error: string | null
  /** Set when the server asks for a pre-run confirm on a bulk action. */
  confirm: string | null
}

const IDLE: RunState = { running: false, output: '', session: null, status: null, error: null, confirm: null }

export function CommandConsole() {
  const [items, setItems] = useState<CatalogItem[]>([])
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [prompt, setPrompt] = useState('')
  const [run, setRun] = useState<RunState>(IDLE)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await fetch('/api/catalog')
        const body = (await res.json()) as { ok: boolean; error: string | null; items: CatalogItem[] }
        if (!live) return
        if (!res.ok || !body.ok) throw new Error(body.error ?? `${res.status} ${res.statusText}`)
        setItems(body.items)
      } catch (e) {
        if (live) setCatalogError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      live = false
    }
  }, [])

  const filtered = useMemo(() => filterCatalog(items, query), [items, query])

  const apply = (event: ConsoleEvent, prev: RunState): RunState => {
    switch (event.kind) {
      case 'init':
        return { ...prev, session: event.sessionId }
      case 'text':
        return { ...prev, output: prev.output + event.text }
      case 'result':
        return {
          ...prev,
          status: event.isError ? 'error' : `done · ${event.numTurns ?? '?'} turn(s) · ${event.durationMs ?? '?'}ms`,
          output: prev.output || event.result || '',
        }
      case 'error':
        return { ...prev, error: event.message }
    }
  }

  const start = async (confirmed = false) => {
    const body = prompt.trim()
    if (!body || run.running) return
    const controller = new AbortController()
    abortRef.current = controller
    let state: RunState = { ...IDLE, running: true }
    setRun(state)
    try {
      const res = await fetch('/api/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(confirmed ? { prompt: body, confirmed: true } : { prompt: body }),
        signal: controller.signal,
      })
      if (!res.ok) {
        const rejection = classifyRunRejection(res.status, await res.json().catch(() => null))
        if (rejection.kind === 'confirm') {
          state = { ...state, confirm: rejection.message }
          return
        }
        throw new Error(rejection.message)
      }
      const reader = res.body?.getReader()
      if (!reader) throw new Error('No response stream')
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const { events, rest } = parseSseBuffer(buffer)
        buffer = rest
        for (const event of events) state = apply(event, state)
        setRun({ ...state })
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        state = { ...state, error: e instanceof Error ? e.message : String(e) }
      }
    } finally {
      state = { ...state, running: false }
      setRun({ ...state })
      abortRef.current = null
    }
  }

  const stop = () => abortRef.current?.abort()

  // A confirm applies to the exact prompt the server flagged; editing it voids the confirm.
  const changePrompt = (next: string) => {
    setPrompt(next)
    setRun((prev) => (prev.confirm ? { ...prev, confirm: null } : prev))
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      <header className="mb-4">
        <h2 className="text-lg font-semibold">Console</h2>
        <p className="text-xs text-slate-500">
          Run any skill, command, or agent via headless <code>claude -p</code> on your subscription
        </p>
      </header>

      {catalogError && <p className="mb-3 text-sm text-red-600 dark:text-red-400">Catalog: {catalogError}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${items.length || ''} catalog items…`}
            className="mb-2 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900"
          />
          <ul className="max-h-64 space-y-1 overflow-y-auto pr-1">
            {filtered.map((item) => (
              <li key={item.invocation}>
                <button
                  onClick={() => changePrompt(item.invocation)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${TYPE_BADGE[item.type]}`}>
                    {item.type}
                  </span>
                  <span className="truncate">{item.name}</span>
                </button>
              </li>
            ))}
            {filtered.length === 0 && <li className="px-2 py-1 text-sm text-slate-500">No matches.</li>}
          </ul>
        </div>

        <div className="flex flex-col">
          <textarea
            value={prompt}
            onChange={(e) => changePrompt(e.target.value)}
            placeholder="Pick an item or type a prompt…"
            rows={3}
            className="mb-2 w-full resize-y rounded-md border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-600 dark:bg-slate-900"
          />
          <div className="mb-2 flex items-center gap-2">
            <button
              onClick={() => void start()}
              disabled={run.running || prompt.trim().length === 0}
              className="rounded-md bg-slate-900 px-3 py-1 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
            >
              {run.running ? 'Running…' : 'Run'}
            </button>
            {run.running && (
              <button
                onClick={stop}
                className="rounded-md border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700"
              >
                Stop
              </button>
            )}
            {run.status && <span className="text-xs text-slate-500">{run.status}</span>}
            {run.session && <span className="truncate text-xs text-slate-400">session {run.session.slice(0, 8)}</span>}
          </div>
          {run.confirm && (
            <div
              role="alertdialog"
              aria-label="Confirm bulk action"
              className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
            >
              <span className="flex-1">{run.confirm}</span>
              <button
                onClick={() => void start(true)}
                className="rounded-md bg-amber-600 px-3 py-1 text-sm font-medium text-white hover:bg-amber-700"
              >
                Run anyway
              </button>
              <button
                onClick={() => setRun(IDLE)}
                className="rounded-md border border-amber-300 px-3 py-1 text-sm hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900"
              >
                Cancel
              </button>
            </div>
          )}
          {run.error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">{run.error}</p>}
          <pre className="min-h-[6rem] flex-1 overflow-auto rounded-md bg-slate-50 p-3 text-xs whitespace-pre-wrap dark:bg-slate-900">
            {run.output || (run.running ? '…' : 'Output appears here.')}
          </pre>
        </div>
      </div>
    </section>
  )
}
