import { spawn } from 'node:child_process'
import { permissionArgs } from './write-policy'

/**
 * Normalized events streamed to the console over SSE. This is the stable
 * contract the client renders; it deliberately hides the raw claude stream-json
 * (SessionStart hook noise, rate-limit frames) and the misleading
 * `total_cost_usd` (a list-price estimate — runs use subscription auth, so it is
 * not real spend and must not be shown as money).
 */
export type NormalizedEvent =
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

export interface RunOptions {
  prompt: string
  cwd: string
  signal?: AbortSignal
}

/** Runs headless `claude -p`, pushing normalized events as they arrive. */
export type ClaudeRunner = (
  options: RunOptions,
  onEvent: (event: NormalizedEvent) => void,
) => Promise<void>

const MAX_PROMPT_LENGTH = 100_000

export function validatePrompt(value: unknown): { ok: true; prompt: string } | { ok: false; error: string } {
  if (typeof value !== 'string') {
    return { ok: false, error: 'prompt is required and must be a string' }
  }
  const prompt = value.trim()
  if (prompt.length === 0) {
    return { ok: false, error: 'prompt must not be empty' }
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return { ok: false, error: `prompt exceeds ${MAX_PROMPT_LENGTH} characters` }
  }
  return { ok: true, prompt }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}

function assistantText(message: unknown): string {
  const content = asRecord(message)?.content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      const record = asRecord(block)
      return record?.type === 'text' ? asString(record.text) ?? '' : ''
    })
    .join('')
}

/**
 * Map one raw stream-json event to a NormalizedEvent, or null to drop it.
 * Dropped: SessionStart hook events, rate-limit frames, anything unrecognized.
 */
export function normalizeEvent(raw: unknown): NormalizedEvent | null {
  const event = asRecord(raw)
  if (!event) return null

  switch (event.type) {
    case 'system':
      if (event.subtype === 'init') {
        return { kind: 'init', sessionId: asString(event.session_id), model: asString(event.model) }
      }
      return null
    case 'assistant': {
      const text = assistantText(event.message)
      return text.length > 0 ? { kind: 'text', text } : null
    }
    case 'result':
      return {
        kind: 'result',
        ok: event.is_error !== true,
        isError: event.is_error === true,
        result: asString(event.result),
        sessionId: asString(event.session_id),
        durationMs: asNumber(event.duration_ms),
        numTurns: asNumber(event.num_turns),
      }
    default:
      return null
  }
}

const CLAUDE_BIN = process.env.CLAUDE_BIN ?? 'claude'
const STREAM_ARGS = ['--output-format', 'stream-json', '--verbose']

/** Full argv for a headless run: prompt, stream flags, and the write policy. */
export function claudeArgs(prompt: string): string[] {
  return ['-p', prompt, ...STREAM_ARGS, ...permissionArgs()]
}

/**
 * Real runner: spawns `claude` with `claudeArgs(prompt)` in the given cwd, splits the NDJSON stream line by line, and forwards each
 * normalized event. No shell is used, so the prompt cannot inject commands.
 */
export const runClaudeProcess: ClaudeRunner = (options, onEvent) =>
  new Promise<void>((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(CLAUDE_BIN, claudeArgs(options.prompt), {
        cwd: options.cwd,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        signal: options.signal,
      })
    } catch (error) {
      onEvent({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
      resolve()
      return
    }

    let buffer = ''
    let sawResult = false
    const stderr: string[] = []

    const handleLine = (line: string) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        return // partial or non-JSON line; skip
      }
      const normalized = normalizeEvent(parsed)
      if (!normalized) return
      if (normalized.kind === 'result') sawResult = true
      onEvent(normalized)
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) handleLine(line)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk.toString('utf8'))
    })

    child.on('error', (error) => {
      onEvent({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
      resolve()
    })

    child.on('close', (code) => {
      if (buffer.trim()) handleLine(buffer)
      if (!sawResult && code !== 0) {
        const detail = stderr.join('').trim()
        onEvent({ kind: 'error', message: detail || `claude exited with code ${code ?? 'unknown'}` })
      }
      resolve()
    })
  })
