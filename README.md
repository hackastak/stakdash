# stakdash

Local **cockpit** for the [Staksmith](https://github.com/hackastak/staksmith) harness and the Obsidian second brain — one uniform interface to drive skills/commands/agents and see live stats for both the harness and the vault.

- **Local-first:** runs on `127.0.0.1:7373` and uses your existing Claude subscription (no API credits).
- **Own repo, depends on installed Staksmith:** the server wraps Staksmith's scripts (`status.js`, `harness-audit.js`, `catalog.js`, the state store) and shells out to headless `claude -p`.
- **Scope:** Staksmith repo + vault only. See the PRD for the full spec.

> **Spec:** `~/Developer/staksmith/docs/prd/harness-interface-dashboard.md`
> **Build plan + backlog:** `~/Developer/My_Notes/1. Projects/Stakdash/`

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

## Structure

```
stakdash/
  client/      # React + TypeScript + Vite + Tailwind SPA
  server/      # Express + TypeScript API (stats, /api/run, feedback)
```

## Status

**Phase 1, in progress.** The harness panel renders live catalog counts, the 7-category audit stoplight, recent skill runs, active sessions, and install/governance health from `GET /api/stats/harness`. Hooks are counted from `hooks/hooks.json` because `catalog.js` does not emit them. The second-brain panel is still raw JSON. Refresh control and the parity check remain.

---

Localhost-only; it acts as you. Don't expose it off the machine.
