# PRD — Harness Interface & Stats Dashboard

| | |
|---|---|
| **Status** | Approved — ready for implementation |
| **Owner** | Hackastak |
| **Created** | 2026-11-17 |
| **Updated** | 2026-11-30 |
| **Type** | Product Requirements Document |
| **Home repo** | **`stakdash`** — its own repo (decided 2026-11-20); this PRD now lives here (relocated from the Staksmith repo on 2026-11-30) |
| **Companion build plan** | `~/Developer/My_Notes/1. Projects/Stakdash/Harness_Interface_Action_Plan.md` (phasing, architecture detail) |
| **Origin** | `~/Developer/My_Notes/0. Inbox/Harness_Engineering_Video_Notes.md` (Layer 4 = interface) |

---

## Decisions (resolved 2026-11-18)

All opening questions are answered and folded into the body below. Recorded here as the audit trail:

- **D1 — Scope:** dashboard covers the **Staksmith repo + the vault only**. Other projects are tracked in the vault via Hackatrak, so they're out of scope here. (§1, §9)
- **D2 — Stack:** **React + TypeScript + Vite + Tailwind** from the start, to avoid a rewrite when the console/feedback/hover-to-edit features land. (§7 NFR7, §10)
- **D3 — Location:** lives in **its own repo, `stakdash`** (decided 2026-11-20), which depends on Staksmith being installed and consumes its scripts/plugin. A public distributable plugin is the wrong host for a private, localhost, single-user web app; the tight coupling to Staksmith's scripts is handled by treating their `--json` output as a versioned contract. (§10)
- **D4 — Console breadth:** expose the **full catalog** of skills/commands/agents — the operator is always in control. No curated-subset gating. (US3, FR3, §9)
- **D5 — Write authority:** **writes to the Staksmith repo and the vault are allowed** (git is the safety net). No queue-then-apply gating. Accountability comes from the **decision-log hook** — a *Staksmith* harness feature (decided 2026-11-20), not a stakdash deliverable, whose per-session log **co-locates in the repo whose work the session targeted**, like an ADR. The dashboard's runs participate in it (see US6 / FR8); the hook's spec lives with Staksmith. (§7 NFR5, §12)
- **D6 — Freshness:** **on-load + manual refresh** for v1. No live polling. (FR9, NFR3)
- **D7 — Port:** **`7373`** on `127.0.0.1`. (NFR1, §10)
- **D8 — Success bar:** §4 metrics confirmed as-is.

### Confirmed defaults (2026-11-18)
- **Decision-log hook** (D5, updated 2026-11-20): a **Staksmith** harness feature (not a stakdash deliverable). Per-session Markdown file written **into the repo whose work the session targeted** (co-located, ADR-style — Staksmith work → the Staksmith repo, vault work → the vault, stakdash dev → stakdash, any other repo → that repo) at `docs/audit/sessions/<YYYY-MM-DD>--<session-id>.md`. Front-matter: session id, start/end datetime, commit hash(es). Body: **Decisions** + **Questions answered** — *only these two*. **Dropped:** the tool-call/action transcript (not needed, and a decisions summary avoids dumping raw context) and files changed (git + the commit hash cover it). Public co-location is intended — for a public repo these read like public ADRs. Wired via the existing session-start/session-end hooks. (US6, FR8)
- **Confirm only for destructive/bulk actions** (e.g. deleting/overwriting many files, `git reset --hard`); **routine edits run without a prompt** (D5). (AC3.4)
- **Launch command:** `npm run dashboard` from the **`stakdash`** repo root starts the API and serves the built SPA. (FR7)

---

## 1. Problem & Background

I have a large, capable harness — the Staksmith plugin (127 skills, 22 agents, commands, hooks, a SQLite state store) plus a 1,075-note PARA vault ("second brain"). But I interact with all of it through scattered CLI invocations, and I have **no single place to see the state of either system**. There's no pane of glass over the harness or the vault.

The harness-engineering framing (see origin note) names four layers: foundation, domain, build, and **interface**. The interface is the most-neglected and arguably most-important layer — "who cares if you have an amazing toolset if it's hard to use." My harness is strong on layers 1–3 and effectively missing layer 4 and its feedback loop. This PRD defines that missing layer.

**Scope of this system (D1):** the dashboard observes and drives exactly two things — the **Staksmith repo** and the **vault**. Work across my other dev projects is tracked separately in the vault (Hackatrak) and is out of scope.

### Why now
The toolset has reached a size where *discovery and situational awareness* are the bottleneck, not capability. A dashboard turns an invisible, CLI-only system into something I can see, drive uniformly, and improve over time.

---

## 2. Goals & Non-Goals

### Goals
- **G1** — One uniform entry point to run harness skills/commands/agents, replacing memorized CLI incantations.
- **G2** — At-a-glance **harness stats** (catalog size, recent skill runs, session activity, audit scorecard, install health).
- **G3** — At-a-glance **second-brain stats** (note counts, PARA balance, inbox backlog, orphans, recent activity).
- **G4** — Runs on my Mac using my **Claude subscription login** (no API credits) with **direct vault read/write** on the same filesystem.
- **G5** — A **feedback + decision-audit mechanism** so weak/missing results improve the harness and every session's decisions are auditable later.

### Non-Goals (v1)
- **NG1** — Not multi-user; built for exactly one user (me).
- **NG2** — Not a hosted/public service; localhost-only, not exposed off the machine.
- **NG3** — Not an always-on appliance; the Mac-must-be-awake limit is accepted (always-on is a deferred option — see action plan "Later: always-on").
- **NG4** — Not a replacement for Obsidian or Claude Code; it augments them.
- **NG5** — Not a general monitoring/observability platform.
- **NG6** — No reinvention of stats that existing scripts already produce.
- **NG7** — Not scoped beyond the Staksmith repo + vault in v1 (per D1).
- **NG8** — Not the cross-project observability/telemetry backend. That's a separate initiative ("Harness Observability & Evaluation — v1" in `[[Backlog]]`): OTel/OpenInference spans → self-hosted Phoenix on the home lab, across all repos, for cost/failure analysis and eval-and-prune. This cockpit may *surface* that telemetry later (see §6 FR1 note), but does not replace or implement it.

---

## 3. Users

Single user: **me (Hackastak)** — the harness author and vault owner, comfortable with the CLI, Claude Code, and the repo internals. The design optimizes for *my* exact workflow, which is the stated advantage of a personal harness over a general product. Because I'm always the operator and in control, the console exposes the full capability surface (D4) rather than a locked-down subset.

---

## 4. Success Criteria

v1 is successful when:
- **S1** — Every number on the dashboard matches what the underlying CLI/script reports (verifiable parity).
- **S2** — I can bring the cockpit up with a **single command** and reach it in the browser.
- **S3** — I use the dashboard instead of raw CLI for checking harness/vault state and for at least one recurring action (e.g. inbox triage).
- **S4** — I can submit feedback on a result and have it captured somewhere the harness can act on later.
- **S5** — Standing it up did **not** require rebuilding stats logic that already exists (reuse confirmed).
- **S6** — Every session's decisions/questions/actions land in an auditable per-session log (per D5).

---

## 5. User Stories & Acceptance Criteria

### US1 — See harness health at a glance
*As the harness owner, I want a stats panel so I can see catalog size, recent skill runs, session activity, and the audit scorecard without running commands.*
- **AC1.1** — Panel shows live counts of skills / commands / agents / hooks sourced from the catalog, not hardcoded.
- **AC1.2** — The 7 audit categories render as a stoplight row matching `harness-audit.js --format json`.
- **AC1.3** — Recent skill runs and recent/active sessions display with last-touched times.
- **AC1.4** — Install health / pending governance events are visible.

### US2 — See second-brain health at a glance
*As the vault owner, I want a stats panel for note counts, PARA balance, inbox backlog, orphans, and recent activity.*
- **AC2.1** — Total notes + per-PARA-bucket breakdown render as a bar.
- **AC2.2** — Inbox backlog count is shown and flagged when it's high.
- **AC2.3** — Orphan/unlinked-note count is shown (from `backlinks` logic).
- **AC2.4** — Notes created/modified in the last 7 days render as an activity indicator.

### US3 — Run any harness action uniformly
*As the operator, I want to pick and run any skill/command/agent from one console and see the output.*
- **AC3.1** — The action picker lists the **full catalog** of skills, commands, and agents (from `catalog.js`), searchable.
- **AC3.2** — Output streams back to the UI in near-real-time.
- **AC3.3** — The run uses my subscription auth (no API-credit prompt/charge).
- **AC3.4** — Routine edits run without a prompt; only clearly destructive/bulk actions (mass delete/overwrite, hard resets) show a confirm (per D5 default).

### US4 — Trigger a recurring action from a stat
*As the operator, when a stat indicates work (e.g. inbox backlog), I want to act on it from the tile.*
- **AC4.1** — The inbox tile exposes a "triage" action that invokes the `inbox` skill.
- **AC4.2** — The action's result and any file moves are reported back in the UI.

### US5 — Give feedback on a result
*As the operator, I want to mark a result good/bad and note missing context so the harness improves.*
- **AC5.1** — Each result has a 👍/👎 + free-text "missing context" control.
- **AC5.2** — Feedback is persisted where the harness can later consume it (log, `continuous-learning`, or `[[Backlog]]`).
- **AC5.3** — A "thin answer → add context" path routes a source into the right PARA bucket (reuse `inbox-organize`).

### US6 — Audit what happened this session
*As the owner, I want every session's decisions and answered questions logged — in the repo whose work the session targeted — so reviewers (and future me) can audit them later, like an ADR. Delivered by a **Staksmith** harness hook; the dashboard's runs participate in it.*
- **AC6.1** — A per-session log file is created/updated for each session, in the **target repo's** `docs/audit/sessions/` (co-located; the hook is harness-wide, the dashboard's runs are one source).
- **AC6.2** — It records session id, start/end datetime, and relevant commit hash(es).
- **AC6.3** — It captures decisions made and questions answered. (The action/tool-call transcript and files changed are *not* captured — the commit hash links back to the diff, and a decisions summary avoids dumping raw context into the log.)
- **AC6.4** — Logging is automatic (hook-driven), not a manual step.

---

## 6. Functional Requirements

- **FR1** — Backend exposes `GET /api/stats/harness` wrapping `status.js --json`, `harness-audit.js --format json`, and `catalog.js`. *(Shared seam with the Observability backlog item: this panel answers "which skills/agents/commands get used" from the state store; it's the integration point where cross-project Phoenix telemetry could later plug in as a richer source.)*
- **FR2** — Backend exposes `GET /api/stats/brain` scanning the vault for PARA counts, inbox size, recent activity, and orphans.
- **FR3** — Backend exposes `POST /api/run` that shells out to headless `claude -p` (stream output) with the Staksmith plugin loaded; the action set is the full catalog (D4). Working directory is the Staksmith repo or the vault depending on the action.
- **FR4** — Backend exposes a feedback endpoint that persists feedback payloads durably.
- **FR5** — SPA renders two stat panels (harness, second-brain) plus a command console and a feedback widget.
- **FR6** — Destructive/bulk actions are gated behind an explicit UI confirmation; routine writes are not (D5).
- **FR7** — A single launch command (`npm run dashboard`) from the `stakdash` repo root starts the server and serves the SPA.
- **FR8** — The dashboard's runs participate in **Staksmith's decision-log hook** (a harness feature, not a stakdash deliverable), which writes a per-session Markdown record (id, datetime, commit hash, decisions, questions answered) into **the repo whose work the session targeted** (`docs/audit/sessions/`, co-located). The action/tool-call transcript and files changed are out of scope — the commit hash is the link back to the diff.
- **FR9** — Stats refresh on page load and via a manual refresh control; no background polling in v1.

---

## 7. Non-Functional Requirements

- **NFR1 — Security:** bind to `127.0.0.1:7373` only; never reachable off the machine. It executes as me, so no auth layer is added, but it must not listen on a public interface.
- **NFR2 — Auth:** relies on the Mac's existing Claude subscription session; degrades gracefully with a clear message if `claude` is not logged in.
- **NFR3 — Performance:** stats panels load in a few seconds on a 1,075-note vault; long-running `claude` actions stream incrementally rather than blocking. Refresh is on-demand (D6).
- **NFR4 — Reliability:** a failing/timing-out script or `claude` error surfaces as a UI error, never a silent hang or a crash of the whole dashboard.
- **NFR5 — Data safety via git:** writes to the repo/vault are permitted because both are git-backed (D5); the audit log (FR8) provides accountability. Destructive/bulk operations still confirm first.
- **NFR6 — Reuse:** stats derive from existing scripts/skills; no duplicated stats logic.
- **NFR7 — Lean but component-ready:** React + TypeScript + Vite + Tailwind; keep other dependencies minimal and justified. One SPA + one small server.
- **NFR8 — Configurable:** vault path, repo path, and port are configuration, not hardcoded, so the "Later: always-on" mirror stays feasible.

---

## 8. UX / Screens & Flows

**Single-page dashboard**, three regions:
1. **Harness panel** — catalog counts, audit stoplight row, recent skill runs, recent sessions, install/governance health.
2. **Second-brain panel** — note total + PARA bar, inbox backlog tile (with triage action), orphans tile, 7-day activity, weekly-momentum summary.
3. **Command console** — searchable full-catalog action picker + streamed output + per-result feedback widget.

**Key flows:**
- *Glance:* open dashboard → both panels populate → scan state → manual refresh when wanted.
- *Act-from-stat:* inbox tile shows backlog → click triage → `inbox` skill runs → results stream → files moved reported.
- *Run + feedback:* pick any action in console → output streams → 👍/👎 + note → feedback persisted → session audit log updated.
- *Write-guard:* destructive/bulk action → confirm dialog → on approve, execute and report.

*(Wireframe-level detail deferred; the action plan has the component/architecture diagram. Stretch: hover-to-edit the UI, per the origin note — a reason React is chosen now.)*

---

## 9. Scope & Phasing

Build detail and task checklists live in the companion action plan. Summary:
- **Phase 1** — Read-only stats dashboard (harness + brain panels). Ships first; no write risk. Establishes the React/Vite/Tailwind + Node skeleton.
- **Phase 2** — Uniform command console over the **full catalog** (`POST /api/run`, streamed). (The decision-log hook is a parallel **Staksmith** feature the dashboard relies on, tracked separately in the Staksmith backlog.)
- **Phase 3** — Feedback loop + iteration affordances.
- **Deferred** — Proxmox read-only always-on stats mirror (only if the always-on need becomes real).

---

## 10. Architecture (summary)

Local **React + TypeScript + Vite + Tailwind** SPA served by a thin **Node** backend on `127.0.0.1:7373`. Ships as **its own repo, `stakdash`** (not inside Staksmith) and depends on Staksmith being installed — it consumes `status.js`/`harness-audit.js`/`catalog.js`/the state store and shells out to headless `claude -p` with the plugin loaded. It reads session JSONL under `~/.claude/projects/**` and scans the vault filesystem directly. The decision-log write path is **not** stakdash's — it belongs to Staksmith's harness hook, which writes co-located into whichever repo the session targeted.

```
stakdash/                 # its own repo (depends on installed Staksmith)
  client/      # React + Vite + Tailwind SPA
  server/      # Node API (stats + /api/run + feedback)
  README.md
# root: npm run dashboard  → builds/serves client + starts server on 127.0.0.1:7373
```

Full diagram and rationale in the action plan.

---

## 11. Dependencies, Assumptions, Constraints

- **Dependencies:** Node runtime; Claude Code CLI logged in with my subscription; the Staksmith plugin installed; existing scripts (`status.js`, `harness-audit.js`, `catalog.js`, state store, session hooks); vault on the local filesystem; React/Vite/Tailwind toolchain.
- **Assumptions:** the existing scripts' JSON output is stable enough to build UI on; subscription headless `claude -p` runs on the Mac without per-call auth friction.
- **Constraints:** localhost-only; single-user; its own repo (`stakdash`) depending on installed Staksmith; scope = Staksmith repo + vault (D1); **no agent-created git commits (I commit)**; destructive/bulk writes confirm first.

---

## 12. Risks

- **R1** — Existing script output formats change and break the UI. *Mitigation:* treat them as an internal API; add a thin adapter layer.
- **R2** — Headless `claude -p` behaves differently from interactive (tooling, plugin loading). *Mitigation:* validate early in Phase 2 with one real skill run.
- **R3** — A write goes wrong mid-Obsidian-edit or in the repo. *Mitigation:* git is the safety net (D5); the audit log records what ran; destructive/bulk actions confirm first.
- **R4** — Full-catalog console invites scope creep / accidental heavy actions. *Mitigation:* phase gates; destructive-action confirms; the audit log makes every run reviewable.
- **R5** — Choosing React up front adds setup overhead for a v1. *Mitigation:* accepted deliberately (D2) to avoid a later rewrite; keep dependencies minimal (NFR7).

---

## References
- Home repo: **`stakdash`** (its own repo; depends on installed Staksmith)
- Vault project: `~/Developer/My_Notes/1. Projects/Stakdash/` — build plan + this project's backlog
- Decision-log hook: a **Staksmith** harness feature — see the "Decision-Log Hook" item in `~/Developer/My_Notes/1. Projects/Staksmith/Backlog.md`
- Companion build plan: `~/Developer/My_Notes/1. Projects/Stakdash/Harness_Interface_Action_Plan.md`
- Origin notes: `~/Developer/My_Notes/0. Inbox/Harness_Engineering_Video_Notes.md`
- Related (not this): "Harness Observability & Evaluation — v1" in `~/Developer/My_Notes/1. Projects/Staksmith/Backlog.md` — the cross-project telemetry/eval backend (Phoenix on the home lab); see NG8 + FR1 for the shared seam
- Reused scripts: `scripts/status.js`, `scripts/harness-audit.js`, `scripts/ci/catalog.js`, `scripts/lib/state-store/`, session hooks (`scripts/hooks/session-start.js`, `session-end.js`)
