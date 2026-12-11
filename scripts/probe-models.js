// Tries candidate Workers AI models with one agent-style JSON prompt and reports
// which ones answer, whether the answer is valid JSON, and the latency.
//   npm run probe
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/) : []) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
  if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const { createModel, extractJson } = await import("../src/model.js");

const CANDIDATES = (process.argv[2] ? process.argv.slice(2) : [
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/qwen/qwen2.5-coder-32b-instruct",
  "@cf/openai/gpt-oss-20b",
]);
const PROMPT = [
  { role: "system", content: "You are an agent. Reply with exactly ONE JSON object and nothing else." },
  { role: "user", content: 'Tools: read_file {"path": "..."}, run_tests {}. Task: find why tests fail in stats.py. Reply as {"thought":"...","tool":"<tool>","args":{...}}' },
];

for (const model of CANDIDATES) {
  const m = createModel("workersai", { model });
  const t0 = Date.now();
  try {
    const r = await m.chat(PROMPT);
    let json = "no";
    try { const o = extractJson(r.content); json = typeof o.tool === "string" ? `yes (tool=${o.tool})` : "json, no tool"; } catch { /* not json */ }
    console.log(`OK   ${model}  ${Date.now() - t0} ms  json=${json}  | ${r.content.replace(/\s+/g, " ").slice(0, 90)}`);
  } catch (e) {
    console.log(`FAIL ${model}  ${e.message.slice(0, 140)}`);
  }
}
