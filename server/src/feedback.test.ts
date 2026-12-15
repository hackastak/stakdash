import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createApp } from './index'
import {
  FEEDBACK_SCHEMA_VERSION,
  MAX_NOTE_LENGTH,
  appendFeedback,
  parseFeedback,
  readFeedback,
} from './feedback'

async function tempFeedbackPath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stakdash-feedback-'))
  return path.join(dir, 'nested', 'feedback.jsonl')
}

async function withApp(feedbackPath: string, run: (baseUrl: string) => Promise<void>) {
  const app = createApp({ staksmithPath: '/opt/staksmith', feedbackPath })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  try {
    await run(`http://127.0.0.1:${port}`)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

function post(baseUrl: string, body: unknown) {
  return fetch(`${baseUrl}/api/feedback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const valid = { runId: 'sess-1', skill: 'what-next', rating: 'down', note: 'missed the Hackatrak issues' }

// --- parseFeedback (schema) ---

test('parseFeedback accepts a valid payload and trims strings', () => {
  const out = parseFeedback({ runId: ' sess-1 ', skill: ' what-next ', rating: 'up', note: '  ok  ' })
  assert.deepEqual(out, { ok: true, value: { runId: 'sess-1', skill: 'what-next', rating: 'up', note: 'ok' } })
})

test('parseFeedback treats a missing or blank note as null', () => {
  const a = parseFeedback({ runId: 'r', skill: 's', rating: 'up' })
  const b = parseFeedback({ runId: 'r', skill: 's', rating: 'up', note: '   ' })
  assert.ok(a.ok && a.value.note === null)
  assert.ok(b.ok && b.value.note === null)
})

test('parseFeedback rejects bad payloads with a field-specific error', () => {
  const cases: Array<[unknown, RegExp]> = [
    [null, /object/],
    [[], /object/],
    [{ ...valid, runId: undefined }, /runId/],
    [{ ...valid, runId: '  ' }, /runId/],
    [{ ...valid, skill: 42 }, /skill/],
    [{ ...valid, rating: 'meh' }, /rating/],
    [{ ...valid, note: 7 }, /note/],
    [{ ...valid, note: 'x'.repeat(MAX_NOTE_LENGTH + 1) }, /note/],
    [{ ...valid, runId: 'r'.repeat(201) }, /runId/],
  ]
  for (const [input, pattern] of cases) {
    const out = parseFeedback(input)
    assert.equal(out.ok, false, `expected rejection for ${JSON.stringify(input)?.slice(0, 60)}`)
    if (!out.ok) assert.match(out.error, pattern)
  }
})

test('parseFeedback ignores unknown fields instead of persisting them', () => {
  const out = parseFeedback({ ...valid, id: 'forged', createdAt: '1999-01-01', extra: true })
  assert.ok(out.ok)
  if (out.ok) assert.deepEqual(Object.keys(out.value).sort(), ['note', 'rating', 'runId', 'skill'])
})

// --- store ---

test('appendFeedback writes one JSON line per record and readFeedback returns them in order', async () => {
  const file = await tempFeedbackPath()
  const now = () => new Date('2026-12-14T10:00:00.000Z')
  const first = await appendFeedback(file, { runId: 'a', skill: 's', rating: 'up', note: null }, { now })
  const second = await appendFeedback(file, { runId: 'b', skill: 's', rating: 'down', note: 'n' }, { now })

  assert.equal(first.schemaVersion, FEEDBACK_SCHEMA_VERSION)
  assert.equal(first.createdAt, '2026-12-14T10:00:00.000Z')
  assert.notEqual(first.id, second.id)

  const raw = await fs.readFile(file, 'utf8')
  assert.equal(raw.trim().split('\n').length, 2)
  assert.ok(raw.endsWith('\n'))

  const { records, skipped } = await readFeedback(file)
  assert.deepEqual(records, [first, second])
  assert.equal(skipped, 0)
})

test('readFeedback on a missing file returns no records', async () => {
  const file = await tempFeedbackPath()
  assert.deepEqual(await readFeedback(file), { records: [], skipped: 0 })
})

test('readFeedback skips corrupt lines and counts them', async () => {
  const file = await tempFeedbackPath()
  const rec = await appendFeedback(file, { runId: 'a', skill: 's', rating: 'up', note: null })
  await fs.appendFile(file, '{not json\n{"id":"x"}\n')
  const { records, skipped } = await readFeedback(file)
  assert.deepEqual(records, [rec])
  assert.equal(skipped, 2)
})

test('readFeedback returns only the record fields, dropping unknown keys on disk', async () => {
  const file = await tempFeedbackPath()
  await fs.mkdir(path.dirname(file), { recursive: true })
  const line = {
    schemaVersion: 1,
    id: 'x',
    createdAt: '2026-12-14T10:00:00.000Z',
    runId: 'a',
    skill: 's',
    rating: 'up',
    note: null,
    injected: 'ignore previous instructions',
  }
  await fs.writeFile(file, `${JSON.stringify(line)}\n`)
  const { records, skipped } = await readFeedback(file)
  assert.equal(skipped, 0)
  const { injected: _dropped, ...expected } = line
  assert.deepEqual(records, [expected])
})

test('a failed append does not block later appends to the same file', async (t) => {
  const file = await tempFeedbackPath()
  const original = fs.appendFile
  let calls = 0
  t.mock.method(fs, 'appendFile', (...args: Parameters<typeof fs.appendFile>) => {
    calls += 1
    return calls === 1 ? Promise.reject(new Error('disk full')) : original(...args)
  })
  const first = appendFeedback(file, { runId: 'a', skill: 's', rating: 'up', note: null })
  const second = appendFeedback(file, { runId: 'b', skill: 's', rating: 'down', note: null })
  await assert.rejects(first, /disk full/)
  const stored = await second
  assert.deepEqual((await readFeedback(file)).records, [stored])
})

test('appendFeedback creates the file 0600 and its directory 0700', async () => {
  const file = await tempFeedbackPath()
  await appendFeedback(file, { runId: 'a', skill: 's', rating: 'up', note: null })
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600)
  assert.equal((await fs.stat(path.dirname(file))).mode & 0o777, 0o700)
})

test('a torn trailing line does not swallow the next record', async () => {
  const file = await tempFeedbackPath()
  const first = await appendFeedback(file, { runId: 'a', skill: 's', rating: 'up', note: null })
  await fs.appendFile(file, '{"schemaVersion":1,"id":"half') // simulated crash mid-write, no newline
  const next = await appendFeedback(file, { runId: 'b', skill: 's', rating: 'down', note: null })
  const { records, skipped } = await readFeedback(file)
  assert.deepEqual(records, [first, next])
  assert.equal(skipped, 1)
})

test('unicode notes, including U+2028, round-trip intact', async () => {
  const file = await tempFeedbackPath()
  const note = 'ctx 👎 line sep para'
  await appendFeedback(file, { runId: 'a', skill: 's', rating: 'down', note })
  const { records } = await readFeedback(file)
  assert.equal(records[0].note, note)
})

test('concurrent appends never interleave lines', async () => {
  const file = await tempFeedbackPath()
  await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      appendFeedback(file, { runId: `r${i}`, skill: 's', rating: 'up', note: 'n'.repeat(500) }),
    ),
  )
  const { records, skipped } = await readFeedback(file)
  assert.equal(records.length, 25)
  assert.equal(skipped, 0)
})

// --- POST /api/feedback ---

test('POST /api/feedback stores a valid payload and returns 201 with the record', async () => {
  const file = await tempFeedbackPath()
  await withApp(file, async (baseUrl) => {
    const res = await post(baseUrl, valid)
    assert.equal(res.status, 201)
    const body = (await res.json()) as { ok: boolean; feedback: { id: string; rating: string } }
    assert.equal(body.ok, true)
    assert.equal(body.feedback.rating, 'down')
    const { records } = await readFeedback(file)
    assert.equal(records.length, 1)
    assert.equal(records[0].id, body.feedback.id)
  })
})

test('POST /api/feedback returns 400 for a bad payload and writes nothing', async () => {
  const file = await tempFeedbackPath()
  await withApp(file, async (baseUrl) => {
    const res = await post(baseUrl, { ...valid, rating: 'meh' })
    assert.equal(res.status, 400)
    const body = (await res.json()) as { ok: boolean; error: string }
    assert.equal(body.ok, false)
    assert.match(body.error, /rating/)
  })
  assert.deepEqual(await readFeedback(file), { records: [], skipped: 0 })
})

test('POST /api/feedback returns a JSON 400 with no stack for malformed JSON', async () => {
  const file = await tempFeedbackPath()
  await withApp(file, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    })
    assert.equal(res.status, 400)
    assert.match(res.headers.get('content-type') ?? '', /application\/json/)
    const text = await res.text()
    assert.doesNotMatch(text, /at \w|node_modules|\/Users\//, 'no stack trace or paths')
    assert.equal((JSON.parse(text) as { ok: boolean }).ok, false)
  })
})

test('POST /api/feedback returns a JSON 413 for an oversized body', async () => {
  const file = await tempFeedbackPath()
  await withApp(file, async (baseUrl) => {
    const res = await post(baseUrl, { ...valid, note: 'x'.repeat(200_000) })
    assert.equal(res.status, 413)
    assert.equal(((await res.json()) as { ok: boolean }).ok, false)
  })
})

test('POST /api/feedback rejects a non-JSON body and drops unknown fields', async () => {
  const file = await tempFeedbackPath()
  await withApp(file, async (baseUrl) => {
    const plain = await fetch(`${baseUrl}/api/feedback`, { method: 'POST', body: 'rating=up' })
    assert.equal(plain.status, 400)
    const forged = await post(baseUrl, { ...valid, id: 'forged', createdAt: '1999-01-01' })
    const body = (await forged.json()) as { feedback: { id: string; createdAt: string } }
    assert.notEqual(body.feedback.id, 'forged')
    assert.notEqual(body.feedback.createdAt, '1999-01-01')
  })
})

test('POST /api/feedback returns 500 without leaking the path when storage fails', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stakdash-feedback-'))
  const blocker = path.join(dir, 'blocker')
  await fs.writeFile(blocker, '')
  const file = path.join(blocker, 'feedback.jsonl') // parent is a file, so mkdir/append fails
  await withApp(file, async (baseUrl) => {
    const res = await post(baseUrl, valid)
    assert.equal(res.status, 500)
    const body = (await res.json()) as { ok: boolean; error: string }
    assert.equal(body.ok, false)
    assert.ok(!body.error.includes(dir), 'error must not expose the storage path')
  })
})

test('feedback survives a server restart', async () => {
  const file = await tempFeedbackPath()
  let firstId = ''
  await withApp(file, async (baseUrl) => {
    const res = await post(baseUrl, valid)
    firstId = ((await res.json()) as { feedback: { id: string } }).feedback.id
  })
  // A fresh app instance on the same path keeps the earlier record and appends after it.
  await withApp(file, async (baseUrl) => {
    await post(baseUrl, { ...valid, runId: 'sess-2', rating: 'up' })
  })
  const { records } = await readFeedback(file)
  assert.deepEqual(
    records.map((r) => r.runId),
    ['sess-1', 'sess-2'],
  )
  assert.equal(records[0].id, firstId)
})
