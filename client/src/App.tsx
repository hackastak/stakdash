import { BrainPanel } from './BrainPanel'
import { CommandConsole } from './CommandConsole'
import { HarnessPanel } from './HarnessPanel'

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
        <CommandConsole />
        <HarnessPanel />
        <BrainPanel />
      </main>
    </div>
  )
}
