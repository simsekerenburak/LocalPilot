// Measurement harness for the REAL model (Workers AI).
//   npm run smoke                -> one tiny model call (checks .env / token / model name)
//   npm run smoke -- --e2e 3                 -> runs every demo task 3 times and records real results
//   npm run smoke -- --e2e 1 --only shop-cart -> only the listed workspaces (comma-separated)
// In --e2e mode this script approves every proposal automatically so that runs can be
// repeated without a human. That is a measurement shortcut only; the app itself never
// auto-approves. Results go to data/smoke-results.json and are printed as a Markdown table.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/) : []) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
  if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const { createModel } = await import("../src/model.js");
const { openDb } = await import("../src/db.js");
const { Agent } = await import("../src/agent.js");

const model = createModel("workersai");
if (!model.configured) { console.error("CF_ACCOUNT_ID / CF_API_TOKEN eksik (.env)."); process.exit(1); }

const t0 = Date.now();
try {
  const r = await model.chat([{ role: "user", content: 'Reply with exactly this JSON: {"ok": true}' }]);
  console.log(`Model ${model.name} yanıt verdi (${Date.now() - t0} ms): ${r.content.slice(0, 200)}`);
} catch (e) {
  console.error(`Model çağrısı başarısız: ${e.message}`);
  process.exit(1);
}

const i = process.argv.indexOf("--e2e");
if (i < 0) process.exit(0);
const N = Number(process.argv[i + 1] || 1);

const ALL = [
  { workspace: "pycalc", prompt: "Look at this Python project, find out why the tests fail and propose a fix. After my approval, apply it and run the tests again." },
  { workspace: "sales-csv", prompt: "Analyse data/sales.csv: total sales by region and the missing values. Propose the result as a report at reports/sales_summary.md." },
  { workspace: "meeting-notes", prompt: "Summarise the meeting notes in notes/ into reports/meeting_summary.md: decisions, and action items per person with deadlines." },
  { workspace: "shop-cart", prompt: "Add discount-code support to the shopping cart so that the existing tests in tests/ pass. Run the tests before and after your changes." },
];
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
const CASES = only ? ALL.filter((c) => only.includes(c.workspace)) : ALL;
const dataDir = path.join(ROOT, "data", `smoke-${Date.now()}`);
const db = openDb(path.join(dataDir, "smoke.db"));
const agent = new Agent({ db, modelFactory: () => createModel("workersai"), dataDir, workspacesDir: path.join(ROOT, "demo-workspaces") });
agent.on("event", (ev) => {
  if (ev.type === "approval_created") setImmediate(() => { try { agent.decide(ev.data.approval_id, true); } catch (e) { console.error(e.message); } });
});

const results = [];
for (const c of CASES) for (let k = 1; k <= N; k++) {
  const start = Date.now();
  const id = agent.createTask(c);
  while (!["succeeded", "failed", "cancelled"].includes(db.getTask(id).status)) await new Promise((r) => setTimeout(r, 300));
  const t = db.getTask(id);
  const tests = db.steps(id).filter((s) => s.tool === "run_tests" && s.result_json).map((s) => JSON.parse(s.result_json));
  const row = { workspace: c.workspace, run: k, status: t.status, seconds: Math.round((Date.now() - start) / 100) / 10,
    model_calls: t.model_calls, tool_calls: t.tool_calls, approvals: db.approvals(id).length,
    blocked: db.steps(id).filter((s) => s.status === "denied").length,
    last_test: tests.length ? `${tests.at(-1).tests_passed}/${tests.at(-1).tests_total}` : "-", error: t.error || "" };
  results.push(row);
  console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(ROOT, "data", `smoke-results-${Date.now()}.json`), JSON.stringify({ model: model.name, date: new Date().toISOString(), results }, null, 2));
console.log(`\n| Scenario | Run | Status | Time (s) | Model calls | Tool calls | Approvals | Blocked | Last test | Error |\n|---|---|---|---|---|---|---|---|---|---|`);
for (const r of results) console.log(`| ${r.workspace} | ${r.run} | ${r.status} | ${r.seconds} | ${r.model_calls} | ${r.tool_calls} | ${r.approvals} | ${r.blocked} | ${r.last_test} | ${r.error.replace(/\|/g, "/").slice(0, 80)} |`);
for (const ws of CASES.map((c) => c.workspace)) {
  const rs = results.filter((r) => r.workspace === ws);
  console.log(`${ws}: ${rs.filter((r) => r.status === "succeeded").length}/${rs.length} succeeded`);
}
process.exit(0);
