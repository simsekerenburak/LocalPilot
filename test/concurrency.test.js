import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openDb } from "../src/db.js";
import { Agent } from "../src/agent.js";
import { createModel } from "../src/model.js";
import { tmpDir, WORKSPACES, plan, act } from "./helpers.js";

// A slow fake model that records how many calls are in flight at once.
function slowModel() {
  let inFlight = 0, peak = 0;
  const step = async (messages) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 60));
    inFlight--;
    return messages.some((m) => m.role === "assistant") ? act("finish", { summary: "done", success: true }) : plan();
  };
  return { model: createModel("scripted", { script: Array(40).fill(step) }), peak: () => peak };
}

function agentWith(concurrency) {
  const dataDir = tmpDir();
  const db = openDb(path.join(dataDir, "t.db"));
  const m = slowModel();
  const agent = new Agent({ db, modelFactory: () => m.model, dataDir, workspacesDir: WORKSPACES, concurrency });
  return { agent, db, peak: m.peak };
}

test("with concurrency 3, three tasks run at the same time and a fourth waits", async () => {
  const { agent, db, peak } = agentWith(3);
  const ids = ["pycalc", "sales-csv", "meeting-notes", "pycalc"].map((w) => agent.createTask({ prompt: "look", workspace: w }));
  await new Promise((r) => setImmediate(r));
  assert.equal(agent.running.size, 3);
  assert.equal(agent.queue.length, 1);
  await agent.whenIdle();
  assert.equal(peak(), 3);
  for (const id of ids) assert.equal(db.getTask(id).status, "succeeded");
  const dirs = ids.map((id) => db.getTask(id).run_dir);
  assert.equal(new Set(dirs).size, 4, "every task gets its own workspace copy");
  for (const d of dirs) assert.ok(fs.existsSync(d));
});

test("concurrency 1 keeps the old one-at-a-time behaviour", async () => {
  const { agent, peak } = agentWith(1);
  agent.createTask({ prompt: "a", workspace: "pycalc" });
  agent.createTask({ prompt: "b", workspace: "pycalc" });
  await agent.whenIdle();
  assert.equal(peak(), 1);
});

test("cancelling one running task leaves the others running", async () => {
  const { agent, db } = agentWith(2);
  const a = agent.createTask({ prompt: "a", workspace: "pycalc" });
  const b = agent.createTask({ prompt: "b", workspace: "sales-csv" });
  await new Promise((r) => setImmediate(r));
  agent.cancel(a);
  await agent.whenIdle();
  assert.equal(db.getTask(a).status, "cancelled");
  assert.notEqual(db.getTask(b).status, "cancelled");
});
