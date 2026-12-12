# Contributions: before vs. during FRONTIER//26

FRONTIER//26 started on **4 December 2026**. The rules allow starting from an earlier project as long as the new work is clearly identified.

## Before the event (pre-existing)
These come from my private personal-assistant project **BEŞ / "Şimşek"** (repo `bes-cloud`, Cloudflare Worker + Node.js PC agent). It was built between September and December 2026.

| Item | Where | Evidence |
|---|---|---|
| PC agent with folder allowlist, `..`/prefix checks, typed command queue | `legacy/bes-pc-agent/agent.js` (copied unchanged except the hard-coded key, now an env var) | `bes-cloud` commit `432274c`, 2026-09-19 |
| Ideas carried over: confirmation before destructive actions, soft-delete/quarantine, deterministic handling of risky intents | BEŞ cloud worker (not included here) | `bes-cloud` history, last commit 2026-09-22 |
| Prior experience with Cloudflare Workers AI models | BEŞ cloud worker | same |

LocalPilot does not execute any of the legacy code.

## During the event (10–12 December 2026)
Everything outside `legacy/`. See `git log`: every commit after `659637d` was made during the event.

- Agent orchestrator: structured planning, tool loop, resumable approvals, code-level verification, report generation (`src/agent.js`)
- Policy engine: path/symlink/secret/protected-file rules, tool risk classes, fixed test command, budgets (`src/policy.js`)
- Tools incl. sandboxed copies, CSV statistics, test runner with timeout/output cap/env scrubbing, diff + hash-bound approvals (`src/tools.js`, `src/diff.js`)
- SQLite persistence and restart recovery (`src/db.js`)
- Workers AI REST adapter (`src/model.js`)
- Local HTTP API with SSE and localhost/Origin guard (`src/server.js`)
- Web UI: dashboard, per-task chat, approvals, history, settings (`public/`)
- Public demo mode with per-visitor isolation, and a Cloudflare Worker model proxy (`deploy/model-proxy`)
- Parallel tasks, context compaction with a token/cost meter, live plan progress, backup model (`src/context.js`, `src/agent.js`, `src/model.js`)
- Synthetic demo workspaces, automated tests, measurement script, documentation

## Team
Solo: Burak Eren Şimşek (@simsekerenburak). I designed and decided everything, and Claude wrote most of the code together with me (see `AI_DISCLOSURE.md`).
