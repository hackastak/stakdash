import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { createApp, type AppDeps } from './index'
import { claudeArgs, normalizeEvent, type ClaudeRunner, type NormalizedEvent } from './run-skill'
import { permissionArgs } from './write-policy'

// --- normalizeEvent: pure mapping from raw stream-json to the SSE contract ---

test('normalizeEvent keeps the init event with session id and model', () => {
  const out = normalizeEvent({
    type: 'system',
    subtype: 'init',
    session_id: 'abc-123',
    model: 'claude-opus-4-8',
  })
  assert.deepEqual(out, { kind: 'init', sessionId: 'abc-123', model: 'claude-opus-4-8' })
})

test('normalizeEvent drops SessionStart hook noise', () => {
  assert.equal(normalizeEvent({ type: 'system', subtype: 'hook_started' }), null)
  assert.equal(
    normalizeEvent({ type: 'system', subtype: 'hook_response', output: 'Previous session summary...' }),
    null,
  )
})

test('normalizeEvent extracts assistant text blocks', () => {
  const out = normalizeEvent({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Hello' }, { type: 'tool_use', name: 'x' }] },
  })
  assert.deepEqual(out, { kind: 'text', text: 'Hello' })
})

test('normalizeEvent ignores assistant messages with no text', () => {
  assert.equal(normalizeEvent({ type: 'assistant', message: { content: [{ type: 'tool_use' }] } }), null)
})

test('normalizeEvent maps the final result and omits misleading cost', () => {
  const out = normalizeEvent({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'OK',
    session_id: 'abc-123',
    num_turns: 1,
    duration_ms: 1034,
    total_cost_usd: 0.25, // list-price estimate on subscription — must NOT be surfaced
  })
  assert.deepEqual(out, {
    kind: 'result',
    ok: true,
    isError: false,
    result: 'OK',
    sessionId: 'abc-123',
    durationMs: 1034,
    numTurns: 1,
  })
  assert.ok(!('cost' in (out as object)) && !('total_cost_usd' in (out as object)))
})

test('normalizeEvent drops rate-limit and unknown events', () => {
  assert.equal(normalizeEvent({ type: 'rate_limit_event', rate_limit_info: {} }), null)
  assert.equal(normalizeEvent({ type: 'mystery' }), null)
  assert.equal(normalizeEvent('not an object'), null)
})

// --- POST /api/run: SSE streaming over an injected runner ---

function scriptedRunner(events: NormalizedEvent[]): ClaudeRunner {
  return async (_options, onEvent) => {
    for (const event of events) onEvent(event)
  }
}

async function withServer(
  run: (baseUrl: string) => Promise<void>,
  extra: Partial<AppDeps> = {},
) {
  const app = createApp({ staksmithPath: '/opt/staksmith', ...extra })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address() as AddressInfo
  try {
    await run(`http://127.0.0.1:${address.port}`)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

function parseSse(body: string): NormalizedEvent[] {
  return body
    .split('\n\n')
    .map((frame) => frame.replace(/^data: /, '').trim())
    .filter((frame) => frame.length > 0)
    .map((frame) => JSON.parse(frame) as NormalizedEvent)
}

test('POST /api/run streams normalized events as SSE', async () => {
  let seenPrompt = ''
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: '/staksmith:status' }),
      })
      assert.equal(res.status, 200)
      assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
      const events = parseSse(await res.text())
      assert.deepEqual(events, [
        { kind: 'init', sessionId: 's1', model: 'claude-opus-4-8' },
        { kind: 'text', text: 'done' },
        { kind: 'result', ok: true, isError: false, result: 'done', sessionId: 's1', durationMs: 10, numTurns: 1 },
      ])
    },
    {
      runClaude: async (options, onEvent) => {
        seenPrompt = options.prompt
        onEvent({ kind: 'init', sessionId: 's1', model: 'claude-opus-4-8' })
        onEvent({ kind: 'text', text: 'done' })
        onEvent({
          kind: 'result',
          ok: true,
          isError: false,
          result: 'done',
          sessionId: 's1',
          durationMs: 10,
          numTurns: 1,
        })
      },
    },
  )
  assert.equal(seenPrompt, '/staksmith:status')
})

test('POST /api/run rejects a missing or empty prompt with 400', async () => {
  await withServer(
    async (baseUrl) => {
      for (const body of ['{}', JSON.stringify({ prompt: '   ' }), JSON.stringify({ prompt: 42 })]) {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        })
        assert.equal(res.status, 400)
        const json = (await res.json()) as { ok: boolean; error: string }
        assert.equal(json.ok, false)
        assert.match(json.error, /prompt/i)
      }
    },
    { runClaude: scriptedRunner([]) },
  )
})

test('POST /api/run refuses a bulk action without confirmation and never starts the run', async () => {
  let ran = false
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: '/staksmith:inbox-organize' }),
      })
      assert.equal(res.status, 409)
      const json = (await res.json()) as { ok: boolean; error: string; requiresConfirm: boolean }
      assert.equal(json.ok, false)
      assert.equal(json.requiresConfirm, true)
      assert.match(json.error, /confirm/i)
    },
    {
      runClaude: async () => {
        ran = true
      },
    },
  )
  assert.equal(ran, false)
})

test('POST /api/run treats only a literal true as confirmation', async () => {
  await withServer(
    async (baseUrl) => {
      for (const confirmed of ['true', 1, 'yes', null]) {
        const res = await fetch(`${baseUrl}/api/run`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: '/staksmith:inbox-organize', confirmed }),
        })
        assert.equal(res.status, 409, String(confirmed))
        await res.text()
      }
    },
    { runClaude: scriptedRunner([]) },
  )
})

test('POST /api/run runs a confirmed bulk action', async () => {
  let seenPrompt = ''
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: '/staksmith:inbox-organize', confirmed: true }),
      })
      assert.equal(res.status, 200)
      assert.deepEqual(parseSse(await res.text()), [{ kind: 'text', text: 'moved' }])
    },
    {
      runClaude: async (options, onEvent) => {
        seenPrompt = options.prompt
        onEvent({ kind: 'text', text: 'moved' })
      },
    },
  )
  assert.equal(seenPrompt, '/staksmith:inbox-organize')
})

test('claudeArgs passes the prompt, stream flags, and the write policy', () => {
  const args = claudeArgs('/staksmith:status')
  assert.deepEqual(args.slice(0, 2), ['-p', '/staksmith:status'])
  assert.ok(args.includes('stream-json'))
  for (const arg of permissionArgs()) assert.ok(args.includes(arg), `missing ${arg}`)
})

test('POST /api/run emits an error event when the runner fails', async () => {
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi' }),
      })
      assert.equal(res.status, 200)
      const events = parseSse(await res.text())
      assert.deepEqual(events, [{ kind: 'error', message: 'claude binary not found' }])
    },
    {
      runClaude: async () => {
        throw new Error('claude binary not found')
      },
    },
  )
})
