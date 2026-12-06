// Mirrors the server's /api/catalog and /api/run contracts across the HTTP
// boundary (the client cannot import from the server workspace).

export type CatalogItemType = 'command' | 'skill' | 'agent'

export interface CatalogItem {
  type: CatalogItemType
  name: string
  invocation: string
}

export type ConsoleEvent =
  | { kind: 'init'; sessionId: string | null; model: string | null }
  | { kind: 'text'; text: string }
  | {
      kind: 'result'
      ok: boolean
      isError: boolean
      result: string | null
      sessionId: string | null
      durationMs: number | null
      numTurns: number | null
    }
  | { kind: 'error'; message: string }

/** Case-insensitive substring match on name, invocation, and type. */
export function filterCatalog(items: CatalogItem[], query: string): CatalogItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(q) ||
      item.invocation.toLowerCase().includes(q) ||
      item.type.includes(q),
  )
}

export interface SseParse {
  events: ConsoleEvent[]
  rest: string
}

/**
 * Pull complete `data: {...}\n\n` frames out of a growing buffer. Returns the
 * parsed events and the trailing partial frame to carry into the next read.
 */
export function parseSseBuffer(buffer: string): SseParse {
  const parts = buffer.split('\n\n')
  const rest = parts.pop() ?? ''
  const events: ConsoleEvent[] = []
  for (const part of parts) {
    const line = part.replace(/^data: /, '').trim()
    if (!line) continue
    try {
      events.push(JSON.parse(line) as ConsoleEvent)
    } catch {
      // skip a malformed frame rather than throwing mid-stream
    }
  }
  return { events, rest }
}

/** Collapse streamed text chunks + a final result into what the output pane shows. */
export function renderOutput(events: ConsoleEvent[]): string {
  const text = events
    .filter((e): e is Extract<ConsoleEvent, { kind: 'text' }> => e.kind === 'text')
    .map((e) => e.text)
    .join('')
  if (text) return text
  const result = events.find((e): e is Extract<ConsoleEvent, { kind: 'result' }> => e.kind === 'result')
  return result?.result ?? ''
}
