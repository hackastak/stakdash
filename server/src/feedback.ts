import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Per-run feedback from the command console (👍/👎 + optional "missing context").
 *
 * Storage is append-only JSONL: one self-describing record per line, so the
 * harness (continuous-learning, skill-auto-extractor, or a plain `jq`) can read
 * it without going through stakdash. Bump FEEDBACK_SCHEMA_VERSION on any
 * breaking change to the record shape.
 */
export const FEEDBACK_SCHEMA_VERSION = 1
export const MAX_ID_LENGTH = 200
export const MAX_NOTE_LENGTH = 4000

export type FeedbackRating = 'up' | 'down'

export interface FeedbackInput {
  runId: string
  skill: string
  rating: FeedbackRating
  note: string | null
}

export interface FeedbackRecord extends FeedbackInput {
  schemaVersion: number
  id: string
  createdAt: string
}

export type ParseResult = { ok: true; value: FeedbackInput } | { ok: false; error: string }

const RATINGS: readonly FeedbackRating[] = ['up', 'down']

function requiredString(value: unknown, field: string): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, error: `${field} is required and must be a non-empty string` }
  }
  const trimmed = value.trim()
  if (trimmed.length > MAX_ID_LENGTH) {
    return { ok: false, error: `${field} exceeds ${MAX_ID_LENGTH} characters` }
  }
  return { ok: true, value: trimmed }
}

function optionalNote(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: 'note must be a string' }
  const trimmed = value.trim()
  if (trimmed.length > MAX_NOTE_LENGTH) {
    return { ok: false, error: `note exceeds ${MAX_NOTE_LENGTH} characters` }
  }
  return { ok: true, value: trimmed.length === 0 ? null : trimmed }
}

/** Validate an untrusted payload. Unknown fields are dropped, never persisted. */
export function parseFeedback(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'feedback must be a JSON object' }
  }
  const body = raw as Record<string, unknown>

  const runId = requiredString(body.runId, 'runId')
  if (!runId.ok) return runId
  const skill = requiredString(body.skill, 'skill')
  if (!skill.ok) return skill
  if (!RATINGS.includes(body.rating as FeedbackRating)) {
    return { ok: false, error: `rating must be one of: ${RATINGS.join(', ')}` }
  }
  const note = optionalNote(body.note)
  if (!note.ok) return note

  return {
    ok: true,
    value: { runId: runId.value, skill: skill.value, rating: body.rating as FeedbackRating, note: note.value },
  }
}

/** Rebuild a stored line as a FeedbackRecord, or null if invalid. Unknown keys are dropped. */
function toRecord(value: unknown): FeedbackRecord | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.createdAt !== 'string' || typeof r.schemaVersion !== 'number') {
    return null
  }
  const input = parseFeedback(r)
  if (!input.ok) return null
  return { schemaVersion: r.schemaVersion, id: r.id, createdAt: r.createdAt, ...input.value }
}

/**
 * True when the file exists, is non-empty, and its last byte is not '\n': a
 * torn line left by a crash mid-write. Appending after it unguarded would glue
 * the next good record onto the fragment and lose both.
 */
async function endsWithoutNewline(filePath: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined
  try {
    handle = await fs.open(filePath, 'r')
    const { size } = await handle.stat()
    if (size === 0) return false
    const { buffer } = await handle.read(Buffer.alloc(1), 0, 1, size - 1)
    return buffer[0] !== 0x0a
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  } finally {
    await handle?.close()
  }
}

// Serialize appends per file so concurrent requests can never interleave lines.
const writeQueues = new Map<string, Promise<unknown>>()

export interface AppendOptions {
  now?: () => Date
}

export async function appendFeedback(
  filePath: string,
  input: FeedbackInput,
  options: AppendOptions = {},
): Promise<FeedbackRecord> {
  const record: FeedbackRecord = {
    schemaVersion: FEEDBACK_SCHEMA_VERSION,
    id: randomUUID(),
    createdAt: (options.now ?? (() => new Date()))().toISOString(),
    ...input,
  }
  const line = `${JSON.stringify(record)}\n`

  const previous = writeQueues.get(filePath) ?? Promise.resolve()
  const write = previous
    .catch(() => undefined)
    .then(async () => {
      await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
      const prefix = (await endsWithoutNewline(filePath)) ? '\n' : ''
      await fs.appendFile(filePath, prefix + line, { encoding: 'utf8', mode: 0o600 })
    })
  writeQueues.set(filePath, write)
  try {
    await write
  } finally {
    if (writeQueues.get(filePath) === write) writeQueues.delete(filePath)
  }
  return record
}

/** Read every valid record in file order. Corrupt lines are skipped and counted. */
export async function readFeedback(filePath: string): Promise<{ records: FeedbackRecord[]; skipped: number }> {
  let raw: string
  try {
    raw = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], skipped: 0 }
    throw error
  }

  const lines = raw.split('\n').filter((line) => line.trim().length > 0)
  const records: FeedbackRecord[] = []
  let skipped = 0
  for (const line of lines) {
    try {
      const parsed: unknown = JSON.parse(line)
      const record = toRecord(parsed)
      if (record) records.push(record)
      else skipped += 1
    } catch {
      skipped += 1
    }
  }
  return { records, skipped }
}
