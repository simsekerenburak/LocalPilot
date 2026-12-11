import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { openDb } from "../src/db.js";
import { Agent, pickPlanStep } from "../src/agent.js";
import { createModel, withFallback } from "../src/model.js";
import { tmpDir, WORKSPACES, makeAgent, plan, act, J } from "./helpers.js";

const P = { plan: [
  { id: "S1", tool: "list_files" }, { id: "S2", tool: "read_file" }, { id: "S3", tool: "propose_edit" }, { id: "S4", tool: "run_tests" },
] };

test("plan step: the model's own step id wins when it is real", () => {
  assert.equal(pickPlanStep(P, [], { step: "S3", tool: "read_file" }), "S3");
  assert.equal(pickPlanStep(P, [], { step: "S9", tool: "read_file" }), "S2", "unknown id -> inferred from the tool");
});

test("plan step: inferred from the tool, never moving backwards on a guess", () => {
  const done = [{ plan_step: "S1" }, { plan_step: "S3" }];
  assert.equal(pickPlanStep(P, done, { tool: "run_tests" }), "S4");
  assert.equal(pickPlanStep(P, done, { tool: "read_file" }), "S3", "read_file again while editing stays on S3");
  assert.equal(pickPlanStep(P, [], { tool: "search_text" }), "S1");
  assert.equal(pickPlanStep(null, [], { tool: "read_file" }), null);
});

test("agent tags every tool call with its plan step", async () => {
  const steps = [{ id: "S1", goal: "list", tool: "list_files", risk: "read", success: "x" }, { id: "S2", goal: "read", tool: "read_file", risk: "read", success: "y" }];
  const { agent, db } = makeAgent([
    plan(steps),
    J({ step: "S1", thought: "a", tool: "list_files", args: {} }),
    act("read_file", { path: "calc.py" }), // no step field -> inferred S2
    act("finish", { summary: "ok", success: true }),
  ]);
  const id = agent.createTask({ prompt: "look", workspace: "pycalc" });
  await agent.whenIdle();
  assert.deepEqual(db.steps(id).map((s) => s.plan_step), ["S1", "S2"]);
});

test("backup model answers when the main model errors; quota and cancel are not retried", async () => {
  const bad = { name: "main", isReal: true, configured: true, chat: async () => { throw new Error("HTTP 500 upstream"); } };
  const good = { name: "backup", chat: async () => ({ content: "hi", usage: null }) };
  const m = withFallback(bad, good);
  const r = await m.chat([]);
  assert.equal(r.content, "hi");
  assert.equal(r.model, "backup");
  assert.match(r.fallbackReason, /500/);
  const quota = withFallback({ ...bad, chat: async () => { throw new Error("daily demo quota reached"); } }, good);
  await assert.rejects(quota.chat([]), /quota/);
  assert.equal(withFallback(bad, null), bad);
});

test("an unusable reply gets a second try from the backup model, and the switch is shown", async () => {
  const dataDir = tmpDir();
  const db = openDb(path.join(dataDir, "t.db"));
  const main = createModel("scripted", { script: [plan(), "this is not json", act("finish", { summary: "ok", success: true })] });
  const backup = createModel("scripted", { script: [act("list_files")] });
  const model = withFallback(main, backup);
  const agent = new Agent({ db, modelFactory: () => model, dataDir, workspacesDir: WORKSPACES });
  const id = agent.createTask({ prompt: "look", workspace: "pycalc" });
  await agent.whenIdle();
  const t = db.getTask(id);
  assert.equal(t.status, "succeeded");
  assert.equal(t.fallback_calls, 1);
  assert.equal(db.steps(id)[0].model, "scripted-test-adapter");
  assert.ok(db.messages(id).some((m) => m.content.startsWith("⇄")));
});
