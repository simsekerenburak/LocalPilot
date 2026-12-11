# AI, third-party and data disclosure

## AI tools used to build LocalPilot
- **Claude (Anthropic), Claude Opus via the Claude app** wrote most of the source code, tests and documentation in a pair-programming session. Commits carry a `Co-Authored-By: Claude` trailer. I (Burak) made the decisions on scope, stack, model, security rules and demo design, and I reviewed and ran the result.
- Earlier, pre-event BEŞ work (in `legacy/`) was also developed with AI assistance.

## AI model used by LocalPilot at runtime
- **Cloudflare Workers AI**, default model `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (configurable with `LP_MODEL`), called over the Workers AI REST API with my own account and free-tier quota.
- The `scripted` adapter in `src/model.js` is **not AI**. It replays fixed responses for the automated tests, and the server refuses to start with it.

## Third-party code and services
- Node.js standard library only (`node:http`, `node:sqlite`, `node:test`, `node:child_process`, `fetch`). There are no npm packages.
- Python standard library `unittest` (demo workspace tests).
- Playwright was used only during development to screenshot the UI. It is not part of the project.

## Data
- `demo-workspaces/pycalc`: synthetic code, written for the demo with one deliberate bug.
- `demo-workspaces/sales-csv/data/sales.csv`: synthetic data generated with a fixed random seed. Not real sales data.
- No personal data is used or shipped.
