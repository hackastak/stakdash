import assert from 'node:assert/strict'
import test from 'node:test'
import { filterCatalog, parseSseBuffer, renderOutput, type CatalogItem } from './console-view.ts'

const ITEMS: CatalogItem[] = [
  { type: 'command', name: 'code-review', invocation: '/staksmith:code-review' },
  { type: 'skill', name: 'what-next', invocation: '/staksmith:what-next' },
  { type: 'agent', name: 'architect', invocation: 'Use the staksmith:architect subagent to: ' },
]

test('filterCatalog returns all items for an empty query', () => {
  assert.equal(filterCatalog(ITEMS, '   ').length, 3)
})

test('filterCatalog matches name, invocation, and type', () => {
  assert.deepEqual(
    filterCatalog(ITEMS, 'next').map((i) => i.name),
    ['what-next'],
  )
  assert.deepEqual(
    filterCatalog(ITEMS, 'agent').map((i) => i.name),
    ['architect'],
  )
  assert.deepEqual(
    filterCatalog(ITEMS, 'STAKSMITH:CODE').map((i) => i.name),
    ['code-review'],
  )
})

test('parseSseBuffer extracts complete frames and keeps the partial tail', () => {
  const buffer =
    'data: {"kind":"init","sessionId":"s1","model":"m"}\n\n' +
    'data: {"kind":"text","text":"hi"}\n\n' +
    'data: {"kind":"result"' // incomplete
  const { events, rest } = parseSseBuffer(buffer)
  assert.equal(events.length, 2)
  assert.equal(events[0]?.kind, 'init')
  assert.equal(rest, 'data: {"kind":"result"')
})

test('parseSseBuffer skips a malformed frame without throwing', () => {
  const { events } = parseSseBuffer('data: not-json\n\ndata: {"kind":"text","text":"ok"}\n\n')
  assert.deepEqual(events, [{ kind: 'text', text: 'ok' }])
})

test('renderOutput prefers streamed text, falling back to the result', () => {
  assert.equal(
    renderOutput([
      { kind: 'text', text: 'he' },
      { kind: 'text', text: 'llo' },
    ]),
    'hello',
  )
  assert.equal(
    renderOutput([
      {
        kind: 'result',
        ok: true,
        isError: false,
        result: 'done',
        sessionId: 's1',
        durationMs: 1,
        numTurns: 1,
      },
    ]),
    'done',
  )
  assert.equal(renderOutput([{ kind: 'init', sessionId: null, model: null }]), '')
})
