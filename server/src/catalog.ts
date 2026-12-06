import fs from 'node:fs'
import path from 'node:path'
import { runNodeScript, type ScriptRunner } from './harness-stats'

export type CatalogItemType = 'command' | 'skill' | 'agent'

export interface CatalogItem {
  type: CatalogItemType
  name: string
  /** What gets sent to `claude -p` when the item is picked (user-editable). */
  invocation: string
}

export interface CatalogResult {
  ok: boolean
  error: string | null
  items: CatalogItem[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function fileNames(section: unknown): string[] {
  const files = asRecord(section)?.files
  if (!Array.isArray(files)) return []
  return files.filter((f): f is string => typeof f === 'string')
}

/** `skills/code-review/SKILL.md` → `code-review`; `commands/x.md` → `x`. */
function nameFromFile(file: string): string | null {
  const parts = file.split('/')
  if (parts.length < 2) return null
  if (parts[parts.length - 1] === 'SKILL.md') return parts[parts.length - 2] ?? null
  return parts[parts.length - 1]?.replace(/\.md$/, '') ?? null
}

function invocationFor(type: CatalogItemType, name: string): string {
  return type === 'agent' ? `Use the staksmith:${name} subagent to: ` : `/staksmith:${name}`
}

/**
 * Turn catalog.js JSON into the picker's runnable items. Commands and skills
 * share a `/staksmith:<name>` invocation, so a skill that already has a matching
 * command is dropped as a duplicate. Agents get a prompt template instead of a
 * slash command. Sorted by name.
 */
export function deriveCatalogItems(raw: unknown): CatalogItem[] {
  const catalog = asRecord(asRecord(raw)?.catalog)
  if (!catalog) return []

  const byInvocation = new Map<string, CatalogItem>()
  // Order matters: commands first so a collapsed skill/command reads as a command.
  const order: CatalogItemType[] = ['command', 'skill', 'agent']
  const section: Record<CatalogItemType, string> = { command: 'commands', skill: 'skills', agent: 'agents' }

  for (const type of order) {
    for (const file of fileNames(catalog[section[type]])) {
      const name = nameFromFile(file)
      if (!name) continue
      const invocation = invocationFor(type, name)
      if (byInvocation.has(invocation)) continue
      byInvocation.set(invocation, { type, name, invocation })
    }
  }

  return [...byInvocation.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export async function collectCatalog(
  staksmithPath: string,
  options: { run?: ScriptRunner; pathExists?: (target: string) => boolean } = {},
): Promise<CatalogResult> {
  const run = options.run ?? runNodeScript
  const pathExists = options.pathExists ?? ((target: string) => fs.existsSync(target))

  const scriptPath = path.join(staksmithPath, 'scripts/ci/catalog.js')
  if (!pathExists(scriptPath)) {
    return { ok: false, error: `catalog.js not found: ${scriptPath}`, items: [] }
  }

  try {
    const res = await run(scriptPath, ['--json'], staksmithPath)
    const parsed = JSON.parse(res.stdout.trim())
    const items = deriveCatalogItems(parsed)
    if (items.length === 0) {
      return { ok: false, error: 'catalog.js returned no items', items: [] }
    }
    return { ok: true, error: null, items }
  } catch (error) {
    return { ok: false, error: `catalog.js unreadable: ${error instanceof Error ? error.message : String(error)}`, items: [] }
  }
}
