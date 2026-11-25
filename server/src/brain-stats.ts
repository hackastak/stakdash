import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Vault scan for GET /api/stats/brain.
 *
 * Orphan rules follow the backlinks skill (Phase 1 / Phase 3), not a second definition:
 * - notes are `*.md` outside dot-directories and `_templates`
 * - `*.excalidraw.md` counts as a note, but is skipped for orphan rescue
 * - a wikilink is `[[target]]`, alias and heading stripped; markdown links are ignored
 * - orphan: no *other* note links to it (incoming). A self-link does not count.
 * - dead-end: zero outgoing wikilinks. Isolated: both.
 * - a bare `[[Name]]` resolves to the only note with that stem, or the one in the
 *   same folder when several share the stem. Other same-named notes stay unlinked.
 * - unresolved: unique wikilink targets that match no file (attachments included)
 */

export interface BrainBuckets {
  inbox: number
  projects: number
  areas: number
  resources: number
  archive: number
  notes: number
  weekly: number
  other: number
}

export interface BrainActivityDay {
  date: string
  created: number
  modified: number
}

export interface BrainStats {
  ok: boolean
  vaultPath: string
  generatedAt: string
  error: string | null
  total: number | null
  buckets: BrainBuckets | null
  inboxBacklog: number | null
  orphans: {
    count: number
    deadEnds: number
    isolated: number
    unresolved: number
  } | null
  activity: {
    windowDays: 7
    since: string
    created: number
    modified: number
    touched: number
    byDay: BrainActivityDay[]
  } | null
}

const WINDOW_DAYS = 7
const SKIP_DIRS = new Set(['_templates'])
const BUCKET_DIRS: Record<Exclude<keyof BrainBuckets, 'other'>, string> = {
  inbox: '0. Inbox',
  projects: '1. Projects',
  areas: '2. Areas',
  resources: '3. Resources',
  archive: '4. Archive',
  notes: '5. Notes',
  weekly: '_Weekly',
}

interface VaultFile {
  rel: string
  stem: string
  base: string
  isNote: boolean
  graphEligible: boolean
  bucket: keyof BrainBuckets
  mtimeMs: number
  createdMs: number
  outgoing: string[]
}

export async function collectBrainStats(
  vaultPath: string,
  options: { now?: Date } = {},
): Promise<BrainStats> {
  const now = options.now ?? new Date()
  const generatedAt = now.toISOString()
  const empty = emptyStats(vaultPath, generatedAt)

  let stat
  try {
    stat = await fs.stat(vaultPath)
  } catch {
    return { ...empty, ok: false, error: `Vault not found: ${vaultPath}` }
  }
  if (!stat.isDirectory()) {
    return { ...empty, ok: false, error: `Vault is not a directory: ${vaultPath}` }
  }

  const files = await scanVault(vaultPath)
  const notes = files.filter((file) => file.isNote)
  const buckets = emptyBuckets()
  for (const note of notes) {
    buckets[note.bucket] += 1
  }

  const { incoming, unresolved } = linkGraph(files)
  let orphanCount = 0
  let deadEnds = 0
  let isolated = 0
  for (const note of notes) {
    if (!note.graphEligible) continue
    const orphan = !incoming.has(note.rel)
    const deadEnd = note.outgoing.length === 0
    if (orphan) orphanCount += 1
    if (deadEnd) deadEnds += 1
    if (orphan && deadEnd) isolated += 1
  }

  return {
    ok: true,
    vaultPath,
    generatedAt,
    error: null,
    total: notes.length,
    buckets,
    inboxBacklog: buckets.inbox,
    orphans: {
      count: orphanCount,
      deadEnds,
      isolated,
      unresolved,
    },
    activity: activityFor(notes, now),
  }
}

function emptyStats(vaultPath: string, generatedAt: string): BrainStats {
  return {
    ok: false,
    vaultPath,
    generatedAt,
    error: null,
    total: null,
    buckets: null,
    inboxBacklog: null,
    orphans: null,
    activity: null,
  }
}

function emptyBuckets(): BrainBuckets {
  return {
    inbox: 0,
    projects: 0,
    areas: 0,
    resources: 0,
    archive: 0,
    notes: 0,
    weekly: 0,
    other: 0,
  }
}

async function scanVault(vaultPath: string): Promise<VaultFile[]> {
  const rels: string[] = []
  await walk(vaultPath, '', rels)
  const files: VaultFile[] = []
  for (let i = 0; i < rels.length; i += 32) {
    const chunk = rels.slice(i, i + 32)
    const scanned = await Promise.all(chunk.map((rel) => readVaultFile(vaultPath, rel)))
    files.push(...scanned)
  }
  return files
}

async function walk(dir: string, relPrefix: string, acc: string[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await walk(abs, rel, acc)
    } else if (entry.isFile()) {
      acc.push(rel)
    }
  }
}

async function readVaultFile(vaultPath: string, rel: string): Promise<VaultFile> {
  const abs = path.join(vaultPath, rel)
  const name = path.posix.basename(rel)
  const isNote = name.endsWith('.md')
  const stem = isNote ? name.slice(0, -3) : name
  const info = await fs.stat(abs)
  const text = isNote ? await fs.readFile(abs, 'utf8') : ''
  const createdFromNote = isNote ? frontmatterCreated(text) : null
  return {
    rel,
    stem,
    base: name,
    isNote,
    graphEligible: isNote && !name.endsWith('.excalidraw.md'),
    bucket: bucketFor(rel),
    mtimeMs: info.mtimeMs,
    createdMs: createdFromNote ?? info.birthtimeMs,
    outgoing: isNote ? wikilinkTargets(text) : [],
  }
}

function bucketFor(rel: string): keyof BrainBuckets {
  const top = rel.split('/')[0]
  for (const [key, dir] of Object.entries(BUCKET_DIRS) as Array<[Exclude<keyof BrainBuckets, 'other'>, string]>) {
    if (top === dir) return key
  }
  return 'other'
}

function frontmatterCreated(text: string): number | null {
  if (!text.startsWith('---')) return null
  const end = text.indexOf('\n---', 3)
  const head = (end === -1 ? text : text.slice(0, end)).slice(0, 4000)
  const match = head.match(/^created:\s*['"]?(\d{4}-\d{2}-\d{2})/im)
  if (!match) return null
  const [year, month, day] = match[1].split('-').map(Number)
  const parsed = new Date(year, month - 1, day)
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime()
}

function wikilinkTargets(text: string): string[] {
  const targets: string[] = []
  for (const match of text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    let inner = match[1]
    const alias = inner.indexOf('|')
    if (alias >= 0) inner = inner.slice(0, alias)
    const heading = inner.indexOf('#')
    if (heading >= 0) inner = inner.slice(0, heading)
    inner = inner.trim().replace(/\\/g, '/')
    if (inner) targets.push(inner)
  }
  return targets
}

function linkGraph(files: VaultFile[]): { incoming: Set<string>; unresolved: number } {
  const byPath = new Map<string, VaultFile>()
  const byStem = new Map<string, VaultFile[]>()
  const byBase = new Map<string, VaultFile[]>()

  for (const file of files) {
    byPath.set(file.rel.toLowerCase(), file)
    if (file.isNote) {
      const stemPath = file.rel.slice(0, -3).toLowerCase()
      byPath.set(stemPath, file)
      pushMulti(byStem, file.stem.toLowerCase(), file)
    }
    pushMulti(byBase, file.base.toLowerCase(), file)
  }

  const incoming = new Set<string>()
  const missing = new Set<string>()
  for (const file of files) {
    if (!file.isNote) continue
    for (const target of file.outgoing) {
      const resolved = resolveTarget(target, file, byPath, byStem, byBase)
      if (!resolved) {
        missing.add(target.toLowerCase())
        continue
      }
      if (resolved.isNote && resolved.rel !== file.rel) incoming.add(resolved.rel)
    }
  }
  return { incoming, unresolved: missing.size }
}

function pushMulti(map: Map<string, VaultFile[]>, key: string, file: VaultFile) {
  const existing = map.get(key)
  if (existing) existing.push(file)
  else map.set(key, [file])
}

function resolveTarget(
  target: string,
  from: VaultFile,
  byPath: Map<string, VaultFile>,
  byStem: Map<string, VaultFile[]>,
  byBase: Map<string, VaultFile[]>,
): VaultFile | null {
  const normalized = target.replace(/\.md$/i, '').toLowerCase()
  if (normalized.includes('/')) {
    return byPath.get(normalized) ?? byPath.get(target.toLowerCase()) ?? null
  }
  const stems = byStem.get(normalized) ?? []
  if (stems.length === 1) return stems[0]
  if (stems.length > 1) {
    const fromDir = path.posix.dirname(from.rel)
    return stems.find((note) => path.posix.dirname(note.rel) === fromDir) ?? null
  }
  const bases = byBase.get(target.toLowerCase()) ?? []
  if (bases.length === 1) return bases[0]
  return null
}

function activityFor(notes: VaultFile[], now: Date): NonNullable<BrainStats['activity']> {
  const keys = dayKeys(now, WINDOW_DAYS)
  const index = new Map(keys.map((date, i) => [date, i]))
  const byDay = keys.map((date) => ({ date, created: 0, modified: 0 }))
  let created = 0
  let modified = 0
  let touched = 0

  for (const note of notes) {
    const createdKey = index.get(localDateKey(new Date(note.createdMs)))
    const modifiedKey = index.get(localDateKey(new Date(note.mtimeMs)))
    if (createdKey !== undefined) {
      byDay[createdKey].created += 1
      created += 1
    }
    if (modifiedKey !== undefined) {
      byDay[modifiedKey].modified += 1
      modified += 1
    }
    if (createdKey !== undefined || modifiedKey !== undefined) touched += 1
  }

  return {
    windowDays: WINDOW_DAYS,
    since: keys[0],
    created,
    modified,
    touched,
    byDay,
  }
}

function dayKeys(now: Date, days: number): string[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const keys: string[] = []
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(start)
    day.setDate(start.getDate() - offset)
    keys.push(localDateKey(day))
  }
  return keys
}

function localDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
