import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectBrainStats } from './brain-stats'

const NOW = new Date(2026, 10, 24, 12, 0, 0)

async function writeNote(root: string, rel: string, body: string, mtime: Date) {
  const abs = path.join(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, body)
  await fs.utimes(abs, mtime, mtime)
}

async function fixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'stakdash-brain-'))
  const recent = new Date(2026, 10, 23, 9, 0, 0)
  const stale = new Date(2026, 10, 1, 9, 0, 0)

  await writeNote(root, '0. Inbox/New.md', '---\ncreated: 2026-11-23\n---\nSee [[Project]] and [[Missing]].\n', recent)
  await writeNote(root, '1. Projects/Project.md', '---\ncreated: 2026-10-01\n---\nHub for [[Area]].\n', stale)
  await writeNote(root, '1. Projects/Alone.md', '---\ncreated: 2026-10-01\n---\nNo links, not even [[Alone]].\n', stale)
  await writeNote(
    root,
    '1. Projects/Self.md',
    '---\ncreated: 2026-11-24\n---\nOnly [[Self]].\n',
    new Date(2026, 10, 24, 9, 0, 0),
  )
  await writeNote(root, '2. Areas/Area.md', '---\ncreated: 2026-10-01\n---\nPoints at [[1. Projects/Project]].\n', stale)
  await writeNote(root, '3. Resources/Res.md', '---\ncreated: 2026-10-01\n---\nResource.\n', stale)
  await writeNote(root, '4. Archive/Old.md', '---\ncreated: 2026-10-01\n---\nArchived [[ghost]].\n', stale)
  await writeNote(root, '5. Notes/Note.md', '---\ncreated: 2026-10-01\n---\nLoose note.\n', recent)
  await writeNote(root, '_Weekly/2026/W.md', '---\ncreated: 2026-11-22\n---\nWeek.\n', recent)
  await writeNote(root, 'root.md', '---\ncreated: 2026-10-01\n---\nRoot note.\n', stale)
  await writeNote(root, '_templates/T.md', '[[Project]]\n', recent)
  await writeNote(root, '.obsidian/hidden.md', '[[Project]]\n', recent)
  await writeNote(root, 'sketch.excalidraw.md', '---\ncreated: 2026-10-01\n---\n[[Project]]\n', recent)
  await fs.mkdir(path.join(root, '0. Inbox'), { recursive: true })
  await fs.writeFile(path.join(root, '0. Inbox/clip.png'), 'png')

  return root
}

test('collectBrainStats reports PARA counts, inbox, activity, and backlinks-style orphans', async () => {
  const root = await fixture()
  try {
    const stats = await collectBrainStats(root, { now: NOW })

    assert.equal(stats.ok, true)
    assert.equal(stats.error, null)
    assert.equal(stats.vaultPath, root)
    assert.equal(stats.total, 11)
    assert.deepEqual(stats.buckets, {
      inbox: 1,
      projects: 3,
      areas: 1,
      resources: 1,
      archive: 1,
      notes: 1,
      weekly: 1,
      other: 2,
    })
    assert.equal(stats.inboxBacklog, 1)
    assert.equal(stats.orphans?.count, 8)
    assert.equal(stats.orphans?.deadEnds, 4)
    assert.equal(stats.orphans?.isolated, 4)
    assert.equal(stats.orphans?.unresolved, 2)
    assert.equal(stats.activity?.windowDays, 7)
    assert.equal(stats.activity?.since, '2026-11-18')
    assert.equal(stats.activity?.created, 3)
    assert.equal(stats.activity?.modified, 5)
    assert.equal(stats.activity?.touched, 5)
    assert.equal(stats.activity?.byDay.length, 7)
    assert.equal(stats.activity?.byDay[0]?.date, '2026-11-18')
    assert.equal(stats.activity?.byDay[6]?.date, '2026-11-24')
    assert.equal(stats.activity?.byDay[4]?.created, 1)
    assert.equal(stats.activity?.byDay[5]?.created, 1)
    assert.equal(stats.activity?.byDay[5]?.modified, 4)
    assert.equal(stats.activity?.byDay[6]?.created, 1)
    assert.equal(stats.activity?.byDay[6]?.modified, 1)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('a bare wikilink does not rescue an ambiguous basename in another folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'stakdash-brain-'))
  try {
    const stale = new Date(2026, 10, 1, 9, 0, 0)
    await writeNote(root, '1. Projects/Index.md', '[[Shared]]\n', stale)
    await writeNote(root, '1. Projects/Shared.md', 'In folder.\n', stale)
    await writeNote(root, '3. Resources/Shared.md', 'Other folder.\n', stale)

    const stats = await collectBrainStats(root, { now: NOW })
    assert.equal(stats.orphans?.count, 2)
    assert.equal(stats.orphans?.unresolved, 0)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('collectBrainStats fails closed when the vault is missing', async () => {
  const missing = path.join(os.tmpdir(), 'stakdash-brain-missing', 'nope')
  const stats = await collectBrainStats(missing, { now: NOW })
  assert.equal(stats.ok, false)
  assert.match(stats.error ?? '', /not found/)
  assert.equal(stats.total, null)
  assert.equal(stats.buckets, null)
  assert.equal(stats.orphans, null)
  assert.equal(stats.activity, null)
})
