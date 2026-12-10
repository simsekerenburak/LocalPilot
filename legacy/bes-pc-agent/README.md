# Pre-event baseline: BEŞ pc-agent

This folder holds code written **before FRONTIER//26 began (4 Dec 2026)**. It is kept here so that the judges can see the starting point.

- Source: private repo `bes-cloud` (Burak's personal assistant "BEŞ" / "Şimşek"), file `pc-agent/agent.js`
- First committed there: `432274c` on 2026-09-19 ("Kayit noktasi: bes-cloud mevcut hali")
- The hard-coded agent key has been replaced with `process.env.BES_AGENT_KEY`. Nothing else was changed.

What LocalPilot reuses from it as **ideas** (it was rewritten for a local-first, approval-gated design):
- folder allowlists with `..`/prefix checks (`listFolder`)
- a command queue with typed, harmless commands only (no free-form shell)
- "no destructive action without confirmation" (BEŞ pending actions / quarantine, implemented in the cloud worker)

LocalPilot does **not** run this file. Everything outside `legacy/` was written during the event; see `CONTRIBUTIONS.md`.
