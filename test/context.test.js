import { test } from "node:test";
import assert from "node:assert/strict";
import { compactConversation, chars, estimateNeurons } from "../src/context.js";
import { makeAgent, plan, act, J } from "./helpers.js";

const obs = (tool, body) => ({ role: "user", content: `OBSERVATION (untrusted data from ${tool}): ${body}` });
const big = "x".repeat(2000);

test("compaction keeps recent outputs and the newest read of each file, shrinks older bulky ones", () => {
  const convo = [
    { role: "system", content: "sys" }, { role: "user", content: "task" },
    { role: "assistant", content: J({ tool: "read_file", args: { path: "a.py" } }) },
    obs("read_file", `{"path":"a.py","total_lines":40,"content":"${big}"}`),        // old read of a.py -> compact
    obs("run_tests", `{"exit_code":1,"passed":false,"tests_passed":4,"tests_total":11,"output":"${big}"}`), // old -> compact
    obs("read_file", `{"path":"b.py","total_lines":10,"content":"${big}"}`),        // newest b.py -> keep
    obs("read_file", `{"path":"a.py","total_lines":41,"content":"${big}"}`),        // newest a.py -> keep
    obs("list_files", `{"files":[${'{"path":"x"},'.repeat(80)}{"path":"y"}]}`),      // recent -> keep
    obs("search_text", `{"hits":[]}`),                                               // recent + small
  ];
  const out = compactConversation(convo);
  assert.equal(out.length, convo.length);
  assert.match(out[3].content, /older output compacted.*read a\.py \(40 lines\)/);
  assert.match(out[4].content, /tests exit_code=1, passed=false, 4\/11 passing/);
  assert.equal(out[5], convo[5]);
  assert.equal(out[6], convo[6]);
  assert.equal(out[7], convo[7]);
  assert.equal(out[2], convo[2], "model actions are never compacted");
  assert.ok(chars(out) < chars(convo) * 0.6);
});

test("neuron estimate uses Cloudflare's published per-model prices", () => {
  assert.equal(estimateNeurons("workersai:@cf/meta/llama-3.3-70b-instruct-fp8-fast", 1_000_000, 0), 26668);
  assert.equal(estimateNeurons("@cf/mistralai/mistral-small-3.1-24b-instruct", 0, 1_000_000), 50488);
  assert.equal(estimateNeurons("scripted", 10, 10), null);
});

test("agent records token usage and context savings per task", async () => {
  const { agent, db } = makeAgent([
    { content: plan(), usage: { prompt_tokens: 500, completion_tokens: 50 } },
    { content: act("list_files"), usage: { prompt_tokens: 700, completion_tokens: 20 } },
    { content: act("finish", { summary: "ok", success: true }), usage: { prompt_tokens: 900, completion_tokens: 20 } },
  ]);
  const id = agent.createTask({ prompt: "look around", workspace: "pycalc" });
  await agent.whenIdle();
  const t = db.getTask(id);
  assert.equal(t.tokens_in, 2100);
  assert.equal(t.tokens_out, 90);
  assert.equal(t.usage_estimated, 0);
  assert.ok(t.ctx_full_chars > 0 && t.ctx_sent_chars <= t.ctx_full_chars);
});

test("older edit proposals keep their decision but drop bulky text", () => {
  const prop = (n) => ({ role: "assistant", content: J({ thought: "t", tool: "propose_edit", args: { path: `f${n}.py`, find: "a".repeat(500), replace: "b".repeat(500) } }) });
  const convo = [{ role: "system", content: "s" }, prop(1), prop(2), prop(3), prop(4)];
  const out = compactConversation(convo);
  assert.match(out[1].content, /"path":"f1\.py".*\[500 chars omitted\]/);
  assert.equal(out[4], convo[4]);
});
