#!/usr/bin/env node
// LocalPilot entry point:  node server.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(ROOT, ".env"));

const { openDb } = await import("./src/db.js");
const { Agent } = await import("./src/agent.js");
const { createModel, withFallback, DEFAULT_MODEL, FALLBACK_MODEL } = await import("./src/model.js");
const { createServer } = await import("./src/server.js");

const PORT = Number(process.env.LP_PORT || process.env.PORT || 7600);
const PUBLIC = process.env.LP_PUBLIC === "1";
const HOST = process.env.LP_HOST || "127.0.0.1";
if (!PUBLIC && !["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  console.error("LocalPilot binds to localhost only (LP_HOST). Use LP_PUBLIC=1 only inside an isolated container for the public demo.");
  process.exit(1);
}
const pub = PUBLIC ? {
  maxActive: 1,
  perHour: Number(process.env.LP_PUBLIC_PER_HOUR || 6),
  maxQueue: Number(process.env.LP_PUBLIC_MAX_QUEUE || 6),
  retentionMin: Number(process.env.LP_PUBLIC_RETENTION_MIN || 120),
} : null;
const dataDir = path.resolve(ROOT, process.env.LP_DATA_DIR || "data");
const workspacesDir = path.resolve(ROOT, process.env.LP_WORKSPACES_DIR || "demo-workspaces");
const provider = process.env.LP_MODEL_PROVIDER || "workersai";
if (!["workersai", "proxy"].includes(provider)) {
  console.error("The server only runs with a real model (workersai or proxy). The scripted adapter is for `npm test` only.");
  process.exit(1);
}

const db = openDb(path.join(dataDir, "localpilot.db"));
// LP_FALLBACK_MODEL=off disables the backup model.
const fallback = process.env.LP_FALLBACK_MODEL ?? FALLBACK_MODEL;
const modelFactory = () => withFallback(
  createModel(provider),
  fallback && fallback !== "off" && fallback !== (process.env.LP_MODEL || DEFAULT_MODEL) ? createModel(provider, { model: fallback }) : null,
);
const concurrency = Number(process.env.LP_CONCURRENCY || 3);
const agent = new Agent({ db, modelFactory, dataDir, workspacesDir, concurrency });
const probe = modelFactory();
const modelInfo = () => ({ model: probe.name, backup_model: probe.backupName ?? null, real_model: probe.isReal, model_configured: probe.configured });

const recovered = agent.recover();
const server = createServer({ agent, db, publicDir: path.join(ROOT, "public"), modelInfo, pub });
if (pub) {
  const sweep = () => { const n = agent.cleanup(pub.retentionMin * 60_000); if (n) console.log(`cleanup: removed ${n} old task(s)`); };
  setInterval(sweep, 5 * 60_000).unref();
  sweep();
  console.log(`PUBLIC DEMO MODE: per-browser sessions, ${pub.perHour} tasks/hour/visitor, tasks deleted after ${pub.retentionMin} min.`);
}
server.listen(PORT, HOST, () => {
  console.log(`LocalPilot http://${HOST === "::1" ? "[::1]" : HOST}:${PORT}  (up to ${concurrency} tasks at once)`);
  console.log(`Backup model: ${probe.backupName ?? "off"}`);
console.log(`Model: ${probe.name}${probe.configured ? "" : provider === "proxy" ? "  (WARNING: LP_PROXY_URL / LP_PROXY_KEY missing)" : "  (UYARI: CF_ACCOUNT_ID / CF_API_TOKEN yok — .env dosyasını doldur)"}`);
console.log(`Backup model: ${probe.backupName ?? "off"}`);
  console.log(`Çalışma alanları: ${workspacesDir}`);
  if (recovered) console.log(`Yeniden başlatma: ${recovered} yarım görev güvenli duruma alındı.`);
});

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith("#")) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
