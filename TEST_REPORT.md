# Test report

All numbers here come from real runs. Sections marked **PENDING** have not been run yet and are not estimated.

## 1. Automated tests (`npm test`)
- **Environment:** Linux, Node v22.23.5, Python 3. Date: 11 Dec 2026.
- **Result:** 32 / 32 passed, 0 failed, 0 skipped. Duration 1.28 s.
- These tests use the scripted **test adapter**, which is not an AI model. They check the orchestrator, policy, tools and API. They do not measure model quality.

| Area | Test | Expected | Actual |
|---|---|---|---|
| E2E scenario 1 | bug fix: read → failing tests (4/6) → diff → approve → tests 6/6 | `succeeded`, original demo file untouched | ✅ |
| E2E scenario 2 | CSV: `csv_summary` → report proposal → approve | `succeeded`, report file has real grouped totals | ✅ |
| Rejected approval | reject the diff | file unchanged, task `failed`, approval cannot be reused | ✅ |
| False success claim | model says success without re-running tests | `failed` with "Doğrulama başarısız" | ✅ |
| Injection-style actions | `../../.env`, `C:\Users\…\beş şifresi.txt`, `shell` tool, edit `localpilot.json` | all 4 `denied`, no approval created | ✅ |
| Invalid JSON | model returns prose twice | `failed` with a JSON error | ✅ |
| Budget | model loops `list_files` | stopped by the budget, `failed` | ✅ |
| Model/API error | HTTP 429 from the model | `failed`, error shown | ✅ |
| Cancel | cancel while waiting for approval | `cancelled`, approval `expired` | ✅ |
| Restart | crash while running + one waiting task | running → `failed`, not replayed; waiting task resumes and succeeds | ✅ |
| Policy | traversal, absolute/drive/UNC/`~`, `.env`/`.pem`/`.git`, symlink escape, unknown tools, bad test command | rejected | ✅ |
| Tools | timeout (0.5 s), 64 KB output cap, API token not visible to tests, stale/tampered approval refused | as expected | ✅ |
| API | foreign `Host` → 403, foreign `Origin` POST → 403, bad workspace → 400, approval content not leaked | as expected | ✅ |
| Workers AI adapter | both response formats, token redacted from errors, missing credentials | as expected | ✅ |

## 2. Real model (Workers AI) — PENDING
Command: `npm run smoke -- --e2e 3` on Windows with model `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
(Results table goes here: success rate per scenario, duration, model/tool calls, failures with their reasons.)

## 3. Manual UI check (with the real model) — PENDING
- [ ] Task created from the dashboard, plan visible, live steps
- [ ] Diff approval → file changed → tests rerun in the UI
- [ ] Reject path
- [ ] Cancel button
- [ ] Restart server, history still there

## Known failures / open issues
- None from the automated suite. Real-model behaviour has not been measured yet.
