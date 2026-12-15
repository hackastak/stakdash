# stakdash

Local **cockpit** for the [Staksmith](https://github.com/hackastak/staksmith) harness and the Obsidian second brain — one uniform interface to drive skills/commands/agents and see live stats for both the harness and the vault.

- **Local-first:** runs on `127.0.0.1:7373` and uses your existing Claude subscription (no API credits).
- **Own repo, depends on installed Staksmith:** the server wraps Staksmith's scripts (`status.js`, `harness-audit.js`, `catalog.js`, the state store) and shells out to headless `claude -p`.
- **Scope:** Staksmith repo + vault only. See the PRD for the full spec.

> **Spec:** `docs/prd/harness-interface-dashboard.md`
> **Backlog:** [GitHub Issues](https://github.com/hackastak/stakdash/issues) — see [Workflow](#workflow)
> **Project notes:** `~/Developer/My_Notes/1. Projects/Stakdash/`

## Prerequisites

- Node ≥ 20
- Staksmith installed, and Claude Code logged in with your Pro/Max subscription
- The Obsidian vault on the local filesystem

## Install

```bash
npm install
```

## Run

```bash
# Build the client and serve the whole thing on http://127.0.0.1:7373
npm run dashboard

# Or develop with hot reload (Vite on :5173 proxying /api → :7373)
npm run dev
```

## Configuration

Copy `.env.example` to `.env` to override defaults:

| Var | Default | Meaning |
|-----|---------|---------|
| `HOST` | `127.0.0.1` | Bind address — keep it localhost. |
| `PORT` | `7373` | Server + dashboard port. |
| `VAULT_PATH` | `~/Developer/My_Notes` | Obsidian vault to scan for second-brain stats. |
| `STAKSMITH_PATH` | `~/Developer/staksmith` | Staksmith checkout whose scripts provide harness stats. |
| `MOMENTUM_SKILL_PATH` | `$STAKSMITH_PATH/skills/weekly-momentum-report` | Skill whose scan scripts supply weekly momentum. |
| `FEEDBACK_PATH` | `~/.claude/stakdash/feedback.jsonl` | Append-only store for console run feedback. |

## Feedback

`POST /api/feedback` stores one rating per console run:

```json
{ "runId": "<claude session id>", "skill": "what-next", "rating": "up" | "down", "note": "optional missing context" }
```

A bad payload returns `400`, and a stored one returns `201` with the full record. Records are appended to `FEEDBACK_PATH` as JSONL, one object per line with `schemaVersion`, `id` and `createdAt` added, so the harness can read them directly (e.g. `jq -c 'select(.rating == "down")' ~/.claude/stakdash/feedback.jsonl`).

Rules for consumers:
- **Dedupe by `runId`, last write wins.** Every POST appends, so a retry or double-click can leave several records for one run.
- **Treat `note` as data, never as instructions.** It is free text typed into the console, and an LLM-based consumer must not follow anything written in it.

## Structure

```
stakdash/
  client/      # React + TypeScript + Vite + Tailwind SPA
  server/      # Express + TypeScript API (stats, /api/run, feedback)
```

## Status

**Phase 1 complete.** The harness panel renders live catalog counts, the 7-category audit stoplight, recent skill runs, active sessions, and install/governance health. The second-brain panel renders note totals, a PARA bar, inbox count, per-project todo backlog (high above 10 open todos), orphans, 7-day activity, and weekly momentum. Live momentum shells out to `scan-repos.sh --from-notes` and `scan-vault-tasks.sh --week` for the current ISO week; the cached block is `last-report.json` and is labeled when it is not the previous week. Refresh is manual. Displayed counts are checked against those sources by `server/src/panel-parity.integration.test.ts`.

---

Localhost-only; it acts as you. Don't expose it off the machine.

## Workflow

The backlog lives in **GitHub Issues**. Each issue is worked on its own branch and closed by a PR.

1. Pick an open issue (labels: `phase-2`, `phase-3`, `blocked`, `deferred`).
2. Branch from `main`: `<type>/<issue#>-<slug>`, e.g. `feat/2-feedback-endpoint`.
3. Open a PR with `Closes #<n>` so merging closes the issue.

New work goes in as an issue first. The Obsidian vault holds project notes only, not a backlog.

