import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../deploy/model-proxy/src/index.js";
import { createModel } from "../src/model.js";

const env = (over = {}) => ({ DEMO_KEY: "k-123456789", AI: { run: async (m, o) => ({ response: `ok:${m}:${o.max_tokens}` }) }, ...over });
const req = (body, key = "k-123456789") => new Request("https://x/run", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
const M = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

test("proxy worker: auth, model allow-list, token cap, rate limit", async () => {
  assert.equal((await worker.fetch(req({ model: M, messages: [{ role: "user", content: "hi" }] }, "wrong"), env())).status, 401);
  assert.equal((await worker.fetch(req({ model: "@cf/other/model", messages: [{ role: "user", content: "hi" }] }), env())).status, 400);
  const ok = await worker.fetch(req({ model: M, messages: [{ role: "user", content: "hi" }], max_tokens: 99999 }), env());
  assert.deepEqual(await ok.json(), { content: `ok:${M}:2048`, usage: null });
  const limited = await worker.fetch(req({ model: M, messages: [{ role: "user", content: "hi" }] }), env({ LIMITER: { limit: async () => ({ success: false }) } }));
  assert.equal(limited.status, 429);
  assert.equal((await worker.fetch(new Request("https://x/run", { method: "POST", headers: { Authorization: "Bearer k-123456789" }, body: "x".repeat(300000) }), env())).status, 413);
});

test("proxy model adapter talks to the worker and redacts the key in errors", async () => {
  const fetchImpl = async (url, opts) => worker.fetch(new Request(url, opts), env());
  const m = createModel("proxy", { url: "https://x", key: "k-123456789", model: M, fetchImpl });
  assert.equal(m.configured, true);
  assert.equal((await m.chat([{ role: "user", content: "hi" }])).content, `ok:${M}:2048`);
  const bad = createModel("proxy", { url: "https://x", key: "wrong-key-xyz", model: M, fetchImpl });
  await assert.rejects(bad.chat([{ role: "user", content: "hi" }]), (e) => /HTTP 401/.test(e.message) && !e.message.includes("wrong-key-xyz"));
});

test("proxy worker: daily cap and quota errors become a clear 429", async () => {
  const store = new Map();
  const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => store.set(k, v) };
  const e = env({ USAGE: kv, DAILY_CALL_CAP: "2" });
  const body = { model: M, messages: [{ role: "user", content: "hi" }] };
  assert.equal((await worker.fetch(req(body), e)).status, 200);
  assert.equal((await worker.fetch(req(body), e)).status, 200);
  const third = await worker.fetch(req(body), e);
  assert.equal(third.status, 429);
  assert.match((await third.json()).error, /daily demo quota/);
  const q = await worker.fetch(req(body), env({ AI: { run: async () => { throw new Error("4006: you have used up your daily free allocation"); } } }));
  assert.equal(q.status, 429);
});

test("proxy retries a per-minute 429 but reports the daily cap at once", async () => {
  let calls = 0;
  const replies = [
    { status: 429, body: { error: "rate limited" } },
    { status: 200, body: { content: "ok", usage: { prompt_tokens: 1, completion_tokens: 1 } } },
  ];
  const fetchImpl = async () => { const r = replies[calls++]; return { ok: r.status === 200, status: r.status, json: async () => r.body }; };
  const m = createModel("proxy", { url: "https://x.test", key: "k", fetchImpl, retryDelaysMs: [5] });
  assert.equal((await m.chat([{ role: "user", content: "hi" }])).content, "ok");
  assert.equal(calls, 2);

  calls = 0;
  const cap = async () => { calls++; return { ok: false, status: 429, json: async () => ({ error: "daily demo quota reached", code: "daily_cap" }) }; };
  const m2 = createModel("proxy", { url: "https://x.test", key: "k", fetchImpl: cap, retryDelaysMs: [5, 5] });
  await assert.rejects(m2.chat([{ role: "user", content: "hi" }]), /daily demo quota/);
  assert.equal(calls, 1);
});
