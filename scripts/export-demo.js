// Builds demo/index.html: a READ-ONLY, single-file replay of real LocalPilot runs.
// It embeds the real UI plus a snapshot of the API responses from a LocalPilot database.
// No model calls, no server, no keys. Local paths are scrubbed.
//   node scripts/export-demo.js <path-to-localpilot.db> [out=demo/index.html]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.js";
import { LIMITS, TOOL_RISK, loadWorkspaceConfig } from "../src/policy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = process.argv[2];
const out = path.resolve(ROOT, process.argv[3] || "demo/index.html");
if (!dbPath || !fs.existsSync(dbPath)) { console.error("usage: node scripts/export-demo.js <localpilot.db> [out]"); process.exit(1); }

const db = openDb(dbPath);
const scrub = (v) => JSON.parse(JSON.stringify(v, (k, x) => {
  if (k === "convo_json" || k === "new_content" || k === "run_dir") return undefined;
  if (typeof x !== "string") return x;
  return x
    .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/"'\s]+[\\/]+(?:[^\\/"'\s]+[\\/]+)*?runs[\\/]+/g, "…/runs/")
    .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/"'\s]+/g, "~")
    .replace(/\/(?:home|Users|sessions)\/[^/"'\s]+/g, "~");
}));

const wsDir = path.join(ROOT, "demo-workspaces");
const workspaces = fs.readdirSync(wsDir, { withFileTypes: true }).filter((d) => d.isDirectory())
  .map((d) => { const c = loadWorkspaceConfig(path.join(wsDir, d.name)); return { id: d.name, name: c.name, description: c.description, has_tests: !!c.test_command, test_command: c.test_command ? c.test_command.join(" ") : null }; });
const model = db.one("SELECT model FROM tasks ORDER BY id DESC LIMIT 1")?.model ?? "workersai";
const api = {
  "/api/health": { ok: true, model, real_model: true, model_configured: true, queue: 0, running: null, replay: true },
  "/api/settings": { model, real_model: true, model_configured: true, limits: LIMITS, tools: TOOL_RISK, host: "127.0.0.1" },
  "/api/workspaces": workspaces,
  "/api/stats": db.stats(),
  "/api/tasks": db.listTasks(),
  "/api/approvals": [],
  "/api/artifacts": db.allArtifacts(),
};
for (const t of db.listTasks()) {
  const full = db.getTask(t.id);
  api[`/api/tasks/${t.id}`] = {
    task: { ...full, plan: full.plan_json ? JSON.parse(full.plan_json) : null, plan_json: undefined },
    messages: db.messages(t.id),
    steps: db.steps(t.id).map((s) => ({ ...s, args: JSON.parse(s.args_json), result: s.result_json ? JSON.parse(s.result_json) : null, args_json: undefined, result_json: undefined })),
    approvals: db.approvals(t.id),
    artifacts: db.artifacts(t.id),
  };
}
for (const a of db.allArtifacts()) api[`/api/artifacts/${a.id}`] = db.getArtifact(a.id);
const snapshot = scrub(api);
const recordedAt = db.one("SELECT MIN(created_at) AS a, MAX(updated_at) AS b FROM tasks");

const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8");
const i18n = read("i18n.js").replace(/^export /gm, "");
const app = read("app.js").replace(/^import .*\/i18n\.js";\s*$/m, "");
const html = read("index.html")
  .replace('<link rel="stylesheet" href="/app.css">', `<style>${read("app.css")}
.replay { position: sticky; top: 0; z-index: 5; background: #2a2210; color: #f3d38b; border: 1px solid #a8791c; border-radius: 8px; padding: 8px 12px; margin-bottom: 14px; font-size: 13px; }
</style>`)
  .replace('<main id="app"></main>', `<main id="app"></main>`)
  .replace('<script src="/app.js" type="module"></script>', `<script>
// ---- read-only replay shim: answers /api/* from an embedded snapshot ----
window.__SNAPSHOT__ = ${JSON.stringify(snapshot).replace(/</g, "\\u003c")};
window.__RECORDED__ = ${JSON.stringify(recordedAt)};
(() => {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts = {}) => {
    const u = new URL(url, location.href);
    if (!u.pathname.startsWith("/api/")) return realFetch(url, opts);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if ((opts.method || "GET") !== "GET") return json(403, { error: "Read-only replay: clone the repo and run LocalPilot locally to start tasks." });
    const body = window.__SNAPSHOT__[u.pathname];
    return body === undefined ? json(404, { error: "Not in this replay." }) : json(200, body);
  };
  window.EventSource = class { constructor() { setTimeout(() => this.onopen && this.onopen(), 0); } close() {} };
})();
</script>
<script type="module">
${i18n}
${app}
// replay banner on every page
const rb = () => {
  if (document.querySelector(".replay")) return;
  const d = document.createElement("div"); d.className = "replay";
  const r = window.__RECORDED__ || {};
  d.innerHTML = (lang === "tr"
    ? "📼 <b>Salt okunur tekrar:</b> " + (r.a||"").slice(0,10) + " tarihinde Llama 3.3 70B (Cloudflare Workers AI) ile yapılmış gerçek çalıştırmalar. Bu sayfa model çağırmaz; görev başlatmak için repoyu yerelde çalıştırın."
    : "📼 <b>Read-only replay</b> of real runs recorded on " + (r.a||"").slice(0,10) + " with Llama 3.3 70B on Cloudflare Workers AI. This page calls no model; run the repo locally to start tasks.");
  app.prepend(d);
};
new MutationObserver(rb).observe(app, { childList: true });
setLive = () => { const c = $("#liveChip"); c.textContent = lang === "tr" ? "tekrar modu (canlı değil)" : "replay mode (not live)"; c.className = "chip warn"; };
setLive();
if (!location.hash) location.hash = "#/tasks/3";
</script>`);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
const leaks = html.match(/asus|C:\\\\Users|cfut_|CF_API_TOKEN=\w{6}/g);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(0)} KB), tasks: ${db.listTasks().length}, artifacts: ${db.allArtifacts().length}, possible leaks: ${leaks ? leaks.join(",") : "none"}`);
