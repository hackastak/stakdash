import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import express, { type Express, type NextFunction, type Request, type Response } from 'express'
import { collectBrainStats, type BrainStats } from './brain-stats'
import { collectHarnessStats, type HarnessStats } from './harness-stats'
import { collectMomentumStats, type MomentumStats } from './momentum-stats'
import { runClaudeProcess, validatePrompt, type ClaudeRunner } from './run-skill'
import { requiresConfirm } from './write-policy'
import { collectCatalog as collectCatalogItems, type CatalogResult } from './catalog'
import { appendFeedback, parseFeedback } from './feedback'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const HOST = process.env.HOST ?? '127.0.0.1'
export const PORT = Number(process.env.PORT ?? 7373)

export function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p
}

export const VAULT_PATH = expandHome(process.env.VAULT_PATH ?? '~/Developer/My_Notes')
export const STAKSMITH_PATH = expandHome(process.env.STAKSMITH_PATH ?? '~/Developer/staksmith')
export const FEEDBACK_PATH = expandHome(process.env.FEEDBACK_PATH ?? '~/.claude/stakdash/feedback.jsonl')

export interface AppDeps {
  host?: string
  port?: number
  vaultPath?: string
  staksmithPath?: string
  collectHarnessStats?: (staksmithPath: string) => Promise<HarnessStats>
  collectBrainStats?: (vaultPath: string) => Promise<BrainStats>
  collectMomentum?: (staksmithPath: string) => Promise<MomentumStats>
  runClaude?: ClaudeRunner
  runCwd?: string
  collectCatalog?: (staksmithPath: string) => Promise<CatalogResult>
  feedbackPath?: string
}

export function createApp(deps: AppDeps = {}): Express {
  const host = deps.host ?? HOST
  const port = deps.port ?? PORT
  const vaultPath = deps.vaultPath ?? VAULT_PATH
  const staksmithPath = deps.staksmithPath ?? STAKSMITH_PATH
  const collect = deps.collectHarnessStats ?? collectHarnessStats
  const collectBrain = deps.collectBrainStats ?? collectBrainStats
  const collectMomentum =
    deps.collectMomentum ?? ((root: string) => collectMomentumStats({ staksmithPath: root }))
  const runClaude = deps.runClaude ?? runClaudeProcess
  const runCwd = deps.runCwd ?? staksmithPath
  const collectCatalog = deps.collectCatalog ?? ((root: string) => collectCatalogItems(root))
  const feedbackPath = deps.feedbackPath ?? FEEDBACK_PATH

  const app = express()
  app.use(express.json())

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'stakdash', host, port })
  })

  app.get('/api/stats/harness', async (_req, res) => {
    try {
      const stats = await collect(staksmithPath)
      if (!stats.ok && stats.sources === null) {
        res.status(503).json(stats)
        return
      }
      res.json(stats)
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })

  app.get('/api/stats/brain', async (_req, res) => {
    try {
      const [stats, momentum] = await Promise.all([collectBrain(vaultPath), collectMomentum(staksmithPath)])
      const body = { ...stats, momentum }
      if (!stats.ok && stats.total === null) {
        res.status(503).json(body)
        return
      }
      res.json(body)
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })

  app.get('/api/catalog', async (_req, res) => {
    try {
      const catalog = await collectCatalog(staksmithPath)
      res.status(catalog.ok ? 200 : 503).json(catalog)
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : String(error), items: [] })
    }
  })

  app.post('/api/feedback', async (req, res) => {
    const parsed = parseFeedback(req.body)
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: parsed.error })
      return
    }
    try {
      const feedback = await appendFeedback(feedbackPath, parsed.value)
      res.status(201).json({ ok: true, feedback })
    } catch (error) {
      console.error('feedback: failed to store record', error)
      res.status(500).json({ ok: false, error: 'Could not save feedback. Check the server log.' })
    }
  })

  app.post('/api/run', async (req, res) => {
    const body = req.body as { prompt?: unknown; confirmed?: unknown } | undefined
    const check = validatePrompt(body?.prompt)
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.error })
      return
    }
    if (requiresConfirm(check.prompt) && body?.confirmed !== true) {
      res.status(409).json({
        ok: false,
        requiresConfirm: true,
        error: 'This is a bulk action that moves, deletes, or rewrites many files. Confirm to run it.',
      })
      return
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    })

    const send = (event: unknown) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`)
    }

    const controller = new AbortController()
    req.on('close', () => controller.abort())

    try {
      await runClaude({ prompt: check.prompt, cwd: runCwd, signal: controller.signal }, send)
    } catch (error) {
      send({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      res.end()
    }
  })

  // Body-parser failures (malformed JSON, oversized body) would otherwise hit
  // Express's default HTML error page, which includes a stack trace with paths.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err)
      return
    }
    const type = (err as { type?: unknown } | null)?.type
    if (type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, error: 'Request body must be valid JSON' })
      return
    }
    if (type === 'entity.too.large') {
      res.status(413).json({ ok: false, error: 'Request body is too large' })
      return
    }
    console.error('unhandled request error', err)
    res.status(500).json({ ok: false, error: 'Internal server error' })
  })

  const clientDist = path.resolve(__dirname, '../../client/dist')
  app.use(express.static(clientDist))
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'), (err) => {
      if (err) {
        res
          .status(200)
          .send('stakdash server is running. Build the client with `npm run build`, or use `npm run dev`.')
      }
    })
  })

  return app
}

const isEntry = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntry) {
  const app = createApp()
  app.listen(PORT, HOST, () => {
    console.log(`stakdash → http://${HOST}:${PORT}`)
    console.log(`  vault:     ${VAULT_PATH}`)
    console.log(`  staksmith: ${STAKSMITH_PATH}`)
    console.log(`  feedback:  ${FEEDBACK_PATH}`)
  })
}
