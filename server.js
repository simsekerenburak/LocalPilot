#!/usr/bin/env node
// LocalPilot entry point:  node server.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(ROOT, ".env"));

const { openDb } = await import("./src/db.js");
const { Agent } = await import("./src/agent.js");
const { createModel } = await import("./src/model.js");
const { createServer } = await import("./src/server.js");

const PORT = Number(process.env.LP_PORT || 7600);
const HOST = process.env.LP_HOST || "127.0.0.1";
if (!["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  console.error("LocalPilot yalnızca localhost'a bağlanır (LP_HOST). Ev bilgisayarını internete açmıyoruz.");
  process.exit(1);
}
const dataDir = path.resolve(ROOT, process.env.LP_DATA_DIR || "data");
const workspacesDir = path.resolve(ROOT, process.env.LP_WORKSPACES_DIR || "demo-workspaces");
const provider = process.env.LP_MODEL_PROVIDER || "workersai";
if (provider !== "workersai") {
  console.error("Sunucu yalnızca gerçek model (workersai) ile çalışır. Test adaptörü sadece `npm test` içindir.");
  process.exit(1);
}

const db = openDb(path.join(dataDir, "localpilot.db"));
const modelFactory = () => createModel("workersai");
const agent = new Agent({ db, modelFactory, dataDir, workspacesDir });
const probe = modelFactory();
const modelInfo = () => ({ model: probe.name, real_model: probe.isReal, model_configured: probe.configured });

const recovered = agent.recover();
const server = createServer({ agent, db, publicDir: path.join(ROOT, "public"), modelInfo });
server.listen(PORT, HOST, () => {
  console.log(`LocalPilot http://${HOST === "::1" ? "[::1]" : HOST}:${PORT}`);
  console.log(`Model: ${probe.name}${probe.configured ? "" : "  (UYARI: CF_ACCOUNT_ID / CF_API_TOKEN yok — .env dosyasını doldur)"}`);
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
