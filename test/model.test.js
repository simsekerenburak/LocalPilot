import { test } from "node:test";
import assert from "node:assert/strict";
import { createModel } from "../src/model.js";

const fakeFetch = (status, body) => async (url, opts) => {
  fakeFetch.last = { url, opts };
  return { ok: status < 400, status, text: async () => JSON.stringify(body) };
};

test("Workers AI adapter: classic {response} format, auth header, think-stripping", async () => {
  const m = createModel("workersai", { accountId: "acc", token: "tok-123456", model: "@cf/x/y", fetchImpl: fakeFetch(200, { success: true, result: { response: "<think>..</think>{\"ok\":true}" } }) });
  const r = await m.chat([{ role: "user", content: "hi" }]);
  assert.equal(r.content, '{"ok":true}');
  assert.match(fakeFetch.last.url, /accounts\/acc\/ai\/run\/@cf\/x\/y$/);
  assert.equal(fakeFetch.last.opts.headers.Authorization, "Bearer tok-123456");
});

test("Workers AI adapter: OpenAI-style choices format", async () => {
  const m = createModel("workersai", { accountId: "a", token: "t-abcdef", fetchImpl: fakeFetch(200, { success: true, result: { choices: [{ message: { content: "hello" } }] } }) });
  assert.equal((await m.chat([])).content, "hello");
});

test("Workers AI adapter: errors are reported with the token redacted", async () => {
  const m = createModel("workersai", { accountId: "a", token: "secret-token-xyz", fetchImpl: fakeFetch(401, { success: false, errors: [{ message: "bad token secret-token-xyz" }] }) });
  await assert.rejects(m.chat([]), (e) => /HTTP 401/.test(e.message) && !e.message.includes("secret-token-xyz"));
});

test("Workers AI adapter: missing credentials give a clear error", async () => {
  const m = createModel("workersai", { accountId: "", token: "" });
  assert.equal(m.configured, false);
  await assert.rejects(m.chat([]), /CF_ACCOUNT_ID/);
});

test("Workers AI adapter: Responses-API output format", async () => {
  const m = createModel("workersai", { accountId: "a", token: "t-abcdef", fetchImpl: fakeFetch(200, { success: true, result: { output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "{\"tool\":\"x\"}" }] }] } }) });
  assert.equal((await m.chat([])).content, '{"tool":"x"}');
});
