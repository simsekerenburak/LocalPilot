# Demo video script (target 2–3 min, English voice-over or captions)

The rules set no video length. Record with the **real model** only (the sidebar chip must show `workersai:…` in green).

| Time | Screen | Say |
|---|---|---|
| 0:00–0:15 | Dashboard | "Chat AIs answer, but real tasks on my computer need planning, safe tool use and proof. LocalPilot is a local agent that does the task, asks before it changes anything, and checks the result." |
| 0:15–0:35 | New task on `pycalc` (example button) → Start | "I give it a task in plain language. It runs on a sandboxed copy of an allowed workspace." |
| 0:35–0:55 | Task chat: plan table, live steps, first failing test run | "It makes a structured plan with risk and success conditions, then reads files and runs the real tests: 4 of 6 pass." |
| 0:55–1:20 | Approval card with diff | "It found the bug in median and proposes a diff. Nothing changes until I approve this exact diff. If the file changes meanwhile, the approval is void." |
| 1:20–1:40 | Approve → tests rerun 6/6 → report, status succeeded | "After approval it reruns the tests. Success is decided by real test output in code, not by the model's claim." |
| 1:40–2:05 | Second task on `sales-csv` → report diff → approve | "Same loop for data: numbers come from a deterministic CSV tool and end up in a report." |
| 2:05–2:30 | Settings page + `npm test` terminal showing 32/32 | "Security: localhost only, no shell, no delete or network tools, path/symlink/secret guards, budgets, and a test suite with negative security cases." |
| 2:30–2:45 | History page | "Everything is persisted and auditable. Built on my BEŞ assistant's PC agent; new work is listed in CONTRIBUTIONS.md." |

Optional shot: the Reject button → task ends `failed` and the file is unchanged.
Before recording: delete `data/`, restart the server, light or dark theme, zoom the browser to 110%.
