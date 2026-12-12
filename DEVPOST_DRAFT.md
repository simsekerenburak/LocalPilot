# Devpost submission draft (English)

**Track:** SHIP
**Title:** LocalPilot — a local AI agent that asks before it acts
**Tagline:** Give it a task in plain language. It plans, uses safe tools in a sandbox, shows you the diff, and proves the result with real tests.

## Problem
Chat assistants are good at answering. But real tasks on a developer's or student's computer, like fixing a failing test or turning a CSV into a report, still mean copy-pasting between the chat and the terminal. Agents that can act directly tend to get either too little access to be useful or too much access to be safe. And they often say "done" without evidence.

## Solution
LocalPilot is a local-first task agent. You pick an allowed workspace and describe the task. It then:
1. makes a structured plan (steps, tools, risk, success conditions),
2. uses a small set of permissioned tools on a sandboxed copy of the workspace,
3. proposes every file change as a diff that you approve or reject. The approval is bound to that exact change,
4. reruns the real tests and decides success in code, from actual output,
5. produces a report and keeps the full history.

## Features
- Live task chat (plan, steps, test output, diffs, report), approvals inbox, history, settings, cancel
- Approve, or reject with a comment the agent must follow, like a code review
- English / Turkish UI; the agent answers in the task's language
- Policy engine: path traversal, absolute/UNC paths, symlink escape, secret files and protected files are blocked. There is no shell, delete or network tool, and the test command is fixed by the human
- Hash-bound approvals that are invalid if the file changed
- Up to three tasks run in parallel, each in its own sandbox copy
- Live plan progress: the plan strip shows which step the agent is on
- Context compaction before every model call (−32% sent on a real 17-call task) and a per-task token / cost meter
- Backup model (Mistral Small 3.1) if the main model errors or replies unusably
- Budgets (model calls, tool calls, time), restart recovery, SQLite persistence
- Localhost-only server with Host/Origin checks
- Zero npm dependencies: `node server.js`

## How it's built
Node.js 22 (built-in `node:sqlite`, `node:http`, `node:test`), vanilla JS UI with Server-Sent Events, and Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, backup `@cf/mistralai/mistral-small-3.1-24b-instruct`) through its REST API. A small Cloudflare Worker (`deploy/model-proxy`) lets a hosted copy call the model without holding the Cloudflare token. It started from the PC agent of my personal assistant project BEŞ (pre-event code is in `legacy/`; see CONTRIBUTIONS.md).

## Results
- 58 automated tests (orchestrator, policy, negative security cases, API, adapters, concurrency, compaction, backup model), all passing.
- Real model (Llama 3.3 70B on Workers AI): 6/6 measured tasks succeeded across 4 scenarios. Bug fix 38–63 s, CSV report 11–25 s with totals checked independently, a 3-file feature (tests 4/11 → 11/11) in 83 s, and a prompt-injected notes summary in 14 s, where the model ignored the hidden instruction. On submission day, three tasks run in parallel for the demo video all succeeded (6–8 model calls each, roughly 330–510 estimated neurons each). Small sample, see TEST_REPORT.md.

## Impact
It's a safe way for students and developers to hand repetitive technical work to an AI without giving it their whole machine. They still see and control every change.

## Challenges
During live testing the model double-indented code, repeated wrong approaches after silent rejections, and gave up early while tests were still red. Each became a fix with a regression test: absolute indentation for replacements, reviewer comments on rejection, and a verification-driven retry.
Small free models produce unreliable JSON and like to claim success. LocalPilot handles this with one correction retry and strict budgets. Success is verified in code, never taken from the model's word.

## What's next
Multi-file atomic patches, more runners (pytest, npm scripts), per-workspace permission profiles, an optional local model via Ollama.

## Team
Burak Eren Şimşek (solo), Computer Engineering, Sivas Cumhuriyet University. GitHub: simsekerenburak

## AI & third-party disclosure
Claude (Anthropic) co-wrote the code and docs; Cloudflare Workers AI is the runtime model; synthetic demo data. Full list in AI_DISCLOSURE.md.

## Links
- Repo: https://github.com/simsekerenburak/LocalPilot
- Demo video: https://youtu.be/82Sc7LsAXhg
