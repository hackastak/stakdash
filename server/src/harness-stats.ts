import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export interface ScriptResult {
  stdout: string
  stderr: string
  exitCode: number
}

export type ScriptRunner = (scriptPath: string, args: string[], cwd: string) => Promise<ScriptResult>

export interface SourceReport {
  script: string
  args: string[]
  exitCode: number | null
  ok: boolean
  error: string | null
  warning: string | null
}

export interface HarnessSummary {
  catalog: {
    skills: number | null
    commands: number | null
    agents: number | null
    hooks: number | null
    hooksSource: 'catalog' | 'hooks.json' | null
  }
  audit: {
    scope: string | null
    overallScore: number | null
    maxScore: number | null
    categories: Array<{
      name: string
      score: number | null
      earned: number | null
      max: number | null
    }>
  } | null
  skillRuns: unknown
  activeSessions: unknown
  installHealth: unknown
  governance: unknown
}

export interface HarnessStats {
  ok: boolean
  staksmithPath: string
  generatedAt: string
  error: string | null
  status: unknown
  audit: unknown
  catalog: unknown
  summary: HarnessSummary | null
  sources: {
    status: SourceReport
    audit: SourceReport
    catalog: SourceReport
  } | null
}

interface ScriptSpec {
  key: 'status' | 'audit' | 'catalog'
  relativePath: string
  args: string[]
}

const SCRIPTS: ScriptSpec[] = [
  { key: 'status', relativePath: 'scripts/status.js', args: ['--json'] },
  { key: 'audit', relativePath: 'scripts/harness-audit.js', args: ['--format', 'json'] },
  { key: 'catalog', relativePath: 'scripts/ci/catalog.js', args: ['--json'] },
]

const STDERR_LIMIT = 500

export function runNodeScript(scriptPath: string, args: string[], cwd: string): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        exitCode: code ?? 1,
      })
    })
  })
}

function parseJsonStdout(stdout: string): unknown {
  const trimmed = stdout.trim()
  if (!trimmed) {
    throw new Error('empty stdout')
  }
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1))
    }
    throw new Error('stdout was not JSON')
  }
}

function clip(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= STDERR_LIMIT) return trimmed
  return `${trimmed.slice(0, STDERR_LIMIT)}…`
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function readCount(catalog: unknown, key: 'skills' | 'commands' | 'agents' | 'hooks'): number | null {
  const root = asRecord(catalog)
  const section = asRecord(root?.catalog)
  const entry = asRecord(section?.[key])
  return typeof entry?.count === 'number' ? entry.count : null
}

function hookCommandsIn(value: unknown): number {
  if (!Array.isArray(value)) return 0
  return value.reduce((sum, entry) => {
    const hooks = asRecord(entry)?.hooks
    return sum + (Array.isArray(hooks) ? hooks.length : 0)
  }, 0)
}

/** Count command entries in hooks.json. catalog.js does not emit a hooks count. */
export function countHookCommands(data: unknown): number | null {
  const root = asRecord(data)
  if (!root) return null
  const hooks = root.hooks && typeof root.hooks === 'object' ? root.hooks : data
  if (Array.isArray(hooks)) return hookCommandsIn(hooks)
  const record = asRecord(hooks)
  if (!record) return null
  let total = 0
  for (const matchers of Object.values(record)) total += hookCommandsIn(matchers)
  return total
}

function readHooksCount(
  staksmithPath: string,
  catalog: unknown,
  pathExists: (target: string) => boolean,
  readFile: (target: string) => string,
): { hooks: number | null; hooksSource: 'catalog' | 'hooks.json' | null } {
  const fromCatalog = readCount(catalog, 'hooks')
  if (fromCatalog !== null) return { hooks: fromCatalog, hooksSource: 'catalog' }

  const hooksPath = path.join(staksmithPath, 'hooks', 'hooks.json')
  if (!pathExists(hooksPath)) return { hooks: null, hooksSource: null }
  try {
    return { hooks: countHookCommands(JSON.parse(readFile(hooksPath))), hooksSource: 'hooks.json' }
  } catch {
    return { hooks: null, hooksSource: null }
  }
}

function summarize(
  status: unknown,
  audit: unknown,
  catalog: unknown,
  hooks: { hooks: number | null; hooksSource: 'catalog' | 'hooks.json' | null },
): HarnessSummary {
  const statusRecord = asRecord(status)
  const auditRecord = asRecord(audit)
  const categories = asRecord(auditRecord?.categories)
  const categoryNames = categories ? Object.keys(categories) : []

  return {
    catalog: {
      skills: readCount(catalog, 'skills'),
      commands: readCount(catalog, 'commands'),
      agents: readCount(catalog, 'agents'),
      hooks: hooks.hooks,
      hooksSource: hooks.hooksSource,
    },
    audit: auditRecord
      ? {
          scope: typeof auditRecord.scope === 'string' ? auditRecord.scope : null,
          overallScore: typeof auditRecord.overall_score === 'number' ? auditRecord.overall_score : null,
          maxScore: typeof auditRecord.max_score === 'number' ? auditRecord.max_score : null,
          categories: categoryNames.map((name) => {
            const category = asRecord(categories?.[name])
            return {
              name,
              score: typeof category?.score === 'number' ? category.score : null,
              earned: typeof category?.earned === 'number' ? category.earned : null,
              max: typeof category?.max === 'number' ? category.max : null,
            }
          }),
        }
      : null,
    skillRuns: statusRecord?.skillRuns ?? null,
    activeSessions: statusRecord?.activeSessions ?? null,
    installHealth: statusRecord?.installHealth ?? null,
    governance: statusRecord?.governance ?? null,
  }
}

function failedSource(spec: ScriptSpec, error: string): SourceReport {
  return {
    script: spec.relativePath,
    args: spec.args,
    exitCode: null,
    ok: false,
    error,
    warning: null,
  }
}

async function runOne(
  spec: ScriptSpec,
  staksmithPath: string,
  run: ScriptRunner,
  pathExists: (target: string) => boolean,
): Promise<{ report: SourceReport; payload: unknown }> {
  const scriptPath = path.join(staksmithPath, spec.relativePath)
  if (!pathExists(scriptPath)) {
    return {
      report: failedSource(spec, `Script not found: ${scriptPath}`),
      payload: null,
    }
  }

  try {
    const result = await run(scriptPath, spec.args, staksmithPath)
    const warning =
      result.exitCode === 0
        ? null
        : clip(result.stderr) || `script exited ${result.exitCode}`
    try {
      const payload = parseJsonStdout(result.stdout)
      return {
        report: {
          script: spec.relativePath,
          args: spec.args,
          exitCode: result.exitCode,
          ok: true,
          error: null,
          warning: result.exitCode === 0 ? null : `exit ${result.exitCode}${warning ? `: ${warning}` : ''}`,
        },
        payload,
      }
    } catch (error) {
      const parseMessage = error instanceof Error ? error.message : String(error)
      const detail = clip(result.stderr) || clip(result.stdout) || parseMessage
      return {
        report: {
          script: spec.relativePath,
          args: spec.args,
          exitCode: result.exitCode,
          ok: false,
          error: detail,
          warning: null,
        },
        payload: null,
      }
    }
  } catch (error) {
    return {
      report: failedSource(spec, error instanceof Error ? error.message : String(error)),
      payload: null,
    }
  }
}

export async function collectHarnessStats(
  staksmithPath: string,
  options: {
    run?: ScriptRunner
    pathExists?: (target: string) => boolean
    readFile?: (target: string) => string
  } = {},
): Promise<HarnessStats> {
  const run = options.run ?? runNodeScript
  const pathExists = options.pathExists ?? ((target: string) => fs.existsSync(target))
  const readFile = options.readFile ?? ((target: string) => fs.readFileSync(target, 'utf8'))
  const generatedAt = new Date().toISOString()

  if (!pathExists(staksmithPath)) {
    return {
      ok: false,
      staksmithPath,
      generatedAt,
      error: `Staksmith checkout not found: ${staksmithPath}`,
      status: null,
      audit: null,
      catalog: null,
      summary: null,
      sources: null,
    }
  }

  const results = await Promise.all(SCRIPTS.map((spec) => runOne(spec, staksmithPath, run, pathExists)))
  const byKey = Object.fromEntries(SCRIPTS.map((spec, index) => [spec.key, results[index]])) as Record<
    ScriptSpec['key'],
    { report: SourceReport; payload: unknown }
  >

  const status = byKey.status.payload
  const audit = byKey.audit.payload
  const catalog = byKey.catalog.payload
  const sources = {
    status: byKey.status.report,
    audit: byKey.audit.report,
    catalog: byKey.catalog.report,
  }

  return {
    ok: sources.status.ok && sources.audit.ok && sources.catalog.ok,
    staksmithPath,
    generatedAt,
    error: null,
    status,
    audit,
    catalog,
    summary: summarize(status, audit, catalog, readHooksCount(staksmithPath, catalog, pathExists, readFile)),
    sources,
  }
}
