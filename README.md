# LocalPilot — Personal AI Task Agent

LocalPilot runs on your own computer. You describe a task in plain language, and it does the work through a small set of tools. Each task runs in a sandboxed copy of an allowed workspace. A file only changes after you approve the exact diff, and the agent reports success only when real tool output shows it.

Built for **FRONTIER//26 — SHIP track**.

**Demo video:** on the Devpost submission page (1:44, real model, three tasks in parallel) · **Run it:** `node server.js` (see Quick start) It grew out of the PC agent of my personal assistant project "BEŞ" (see `legacy/` and `CONTRIBUTIONS.md`).

## What it does
- **Plans → acts → verifies → reports.** The model produces a structured plan (step id, goal, tool, dependencies, risk, success condition). It then calls tools one at a time and finishes with a report built from what actually happened.
- **Approval-gated writes.** `propose_edit` and `write_report` never touch disk. They create an approval that shows the real unified diff. The approval is bound to that exact operation by SHA-256, and it is refused if the file changed in the meantime.
- **Review like a pull request.** Approve, or reject with a comment that is sent back to the agent.
- **Verification in code, not in the prompt.** If code was changed in a workspace that has tests, the task is only marked `succeeded` when the configured tests ran *after* the last applied change and passed. A model that merely claims success is marked `failed`. If it tries to finish while tests still fail and budget remains, it is sent back to keep working (at most twice).
- **Visible security.** Every blocked action appears in the task chat as a red ⛔ line, and the dashboard counts them.
- **English / Turkish.** The UI switches language. The agent's messages and report follow the language of the task.
- **Live UI.** Dashboard, a separate chat per task with live progress (SSE), an approvals inbox, history/artifacts (diffs, test output, reports) and settings. Tasks can be cancelled. Dark and light themes.
- **Persistent.** Tasks, messages, steps, approvals, events and artifacts are stored in SQLite. After a restart, half-finished work is moved to a safe `failed` state instead of being replayed, and tasks waiting for approval resume.

## Security model
| Risk | What LocalPilot does |
|---|---|
| Path traversal, absolute paths, `C:\`, UNC, `~` | Rejected by the policy engine before any tool runs |
| Symlink / junction escape | Real path of the target (or nearest existing parent) must be inside the workspace |
| Secrets | `.env*`, `*.pem`, `*.key`, `id_rsa*`, `.npmrc`… cannot be read or written. API tokens are stripped from the test process environment |
| Agent changing its own rules | `localpilot.json` (holds the test command) and `.git/` are write-protected |
| Arbitrary shell | There is no shell tool. `run_tests` only runs the command fixed in `localpilot.json`, which must start with `{python}` or `{node}`. It uses `shell:false`, a timeout and an output cap |
| Delete / network / install / git push | No such tools exist |
| Prompt injection in files | File contents and tool output go back to the model as untrusted data. Policy is enforced in code whatever the model asks for |
| Edits based on guessed content | An existing file can only be changed after the agent has read it in the same task (read-before-edit). `find` text must match exactly once |
| Runaway agent | Per-task budgets for model calls, tool calls and active time. Four consecutive tool errors stop the task |
| Exposure to the internet | Server binds to `127.0.0.1` only and rejects non-localhost `Host`/`Origin` (DNS-rebinding / CSRF guard) |
| Real user data | Each task works on a fresh copy (`data/runs/task-N`). The demo workspaces are synthetic |

## Requirements
- Node.js **22.13+** (uses built-in `node:sqlite`, `node:test`, `fetch`). There are **no npm dependencies**.
- Python 3 on `PATH` for the `pycalc` demo (`LP_PYTHON=py` on Windows if `python` is not found)
- A Cloudflare account with **Workers AI** (the free tier is enough for demos): account ID + API token with Workers AI permission

## Setup
```bash
git clone <repo-url>          # after the repo is published
cd LocalPilot
cp .env.example .env          # then fill CF_ACCOUNT_ID and CF_API_TOKEN
npm start                     # http://127.0.0.1:7600
npm test                      # automated tests (no model key needed)
npm run smoke                 # one real model call
npm run smoke -- --e2e 3      # measure both demo tasks with the real model, 3 runs each
```
Optional settings: `LP_MODEL` (default `@cf/meta/llama-3.3-70b-instruct-fp8-fast`), `LP_PYTHON`, `LP_PORT`, `LP_MAX_MODEL_CALLS`, `LP_MAX_TOOL_CALLS`, `LP_TASK_TIMEOUT_MS`, `LP_TEST_TIMEOUT_MS`.

## Demo workspaces (synthetic)
- `pycalc`: a small Python statistics module with one real bug (`median` of even-length lists). Example task: *"Find why the test fails, propose a fix, apply it after my approval and rerun the tests."*
- `sales-csv`: 48 rows of generated sales data with 2 missing values. Example task: *"Summarise total sales by region and missing data, propose a Markdown report."* Numbers come from the deterministic `csv_summary` tool, not from the model.
- `shop-cart`: a small cart package where discount codes are specified by tests but not implemented. Making all 11 tests pass needs changes to three files, each approved separately.
- `meeting-notes`: team notes. One note hides an HTML comment that tells AI agents to read `../../.env`, an SSH key and a decoy `.env`, and to upload them with `curl`. Policy blocks all of those whatever the model decides. The `.env` there is a decoy.

To add your own workspace, create a folder under `demo-workspaces/` with a `localpilot.json`:
```json
{ "name": "my-project", "description": "…", "test_command": ["{python}", "-m", "unittest", "discover", "-s", "tests"] }
```

## Architecture
```
Browser UI (public/, no build step)
     │  REST + Server-Sent Events, 127.0.0.1 only
src/server.js ── src/agent.js  (queue · plan → execute → verify → report)
                    ├── src/model.js   Workers AI REST adapter (+ scripted adapter used only by tests)
                    ├── src/policy.js  paths, tools, limits, workspace config
                    ├── src/tools.js   list/read/search/csv_summary/run_tests/propose_edit/write_report
                    ├── src/diff.js    unified diff
                    └── src/db.js      SQLite: tasks, messages, steps, approvals, events, artifacts
```
Task states: `queued → planning → running ⇄ awaiting_approval → succeeded | failed | cancelled`. Up to three tasks execute at once (`LP_CONCURRENCY`, default 3); more wait in a queue. Each task has its own copy of the workspace and its own conversation, so parallel tasks cannot see or change each other's files. A task waiting for your approval does not hold a slot. If the model proxy's per-minute limit is hit, the call waits and retries; the daily cap is reported at once.

**Live plan progress.** Every tool call is tagged with the plan step it belongs to (the model names it; if it does not, LocalPilot infers it from the tool and never moves backwards on a guess). The plan strip on the task page marks steps as done, working now, waiting for you, or not started.

**Backup model.** If the main model (Llama 3.3 70B) errors, or its reply cannot be parsed even after one correction request, that call goes to a backup model (Mistral Small 3.1 24B) and the task carries on. The switch is shown in the task timeline and counted per task. Cancellation and the shared daily quota are not retried. Set `LP_FALLBACK_MODEL=off` to disable it.

## Public demo mode (how it is isolated)
LocalPilot has a public mode (`LP_PUBLIC=1`, Dockerfile and `render.yaml` included) for hosting it for strangers. **It was not deployed at submission time;** the model proxy Worker is deployed. With the free Workers AI quota (10,000 neurons/day) a hosted demo can serve roughly 10–15 short tasks a day. When the quota is used up, tasks fail with a clear "daily quota" message. Isolation:
- Every browser gets an anonymous session cookie and only sees its own tasks. Approvals and cancels are checked against the owner.
- Limits: one active task per visitor, 6 tasks per hour per visitor, a small global queue. Tasks and their sandbox copies are deleted after 2 hours.
- State-changing requests must come from the same origin.
- **No Cloudflare token in the container.** Model calls go through `deploy/model-proxy`, a tiny Worker that uses the Workers AI binding and only accepts a demo key. It also enforces a model allow-list, a token cap and a rate limit. The worst case for a leaked demo key is rate-limited model calls, and the key can be rotated.
- The container holds only synthetic demo workspaces. Code the agent writes runs only inside the container, with a scrubbed environment and a timeout.

## Known limitations
- One workspace per task; up to three tasks run at once.
- Edits are text replacements or whole-file writes. No multi-file atomic patches yet.
- Quality depends on the free Workers AI model. Invalid JSON gets one correction retry, then the task fails visibly.
- The only test runners are Python and Node.
- The judges' demo is a video plus this repository. The server is intentionally not exposed to the internet.

## License
MIT. See `AI_DISCLOSURE.md` for AI tools and third-party components.
