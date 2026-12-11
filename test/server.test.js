import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { createServer } from "../src/server.js";
import { makeAgent, plan, act, ROOT } from "./helpers.js";

function request(port, { method = "GET", path: p, host = `127.0.0.1:${port}`, origin, body }) {
  return new Promise((resolve, reject) => {
    const headers = { Host: host, "Content-Type": "application/json" };
    if (origin) headers.Origin = origin;
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }));
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

test("API: localhost only, cross-origin writes refused, task lifecycle over HTTP", async () => {
  const { agent, db } = makeAgent([plan(), act("read_file", { path: "README.md" }), act("propose_edit", { path: "README.md", new_content: "x\n", reason: "r" })]);
  const server = createServer({ agent, db, publicDir: path.join(ROOT, "public"), modelInfo: () => ({ model: "scripted-test-adapter", real_model: false }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    assert.equal((await request(port, { path: "/api/health", host: "evil.example.com" })).status, 403, "DNS rebinding host refused");
    assert.equal((await request(port, { method: "POST", path: "/api/tasks", origin: "https://evil.example.com", body: { prompt: "x", workspace: "pycalc" } })).status, 403);
    assert.equal((await request(port, { method: "POST", path: "/api/tasks", body: { prompt: "x", workspace: "nope" } })).status, 400);

    const created = await request(port, { method: "POST", path: "/api/tasks", body: { prompt: "README güncelle", workspace: "pycalc" } });
    assert.equal(created.status, 201);
    await agent.whenIdle();
    const pending = await request(port, { path: "/api/approvals" });
    assert.equal(pending.body.length, 1);
    assert.equal(pending.body[0].new_content, undefined);
    const rej = await request(port, { method: "POST", path: `/api/approvals/${pending.body[0].id}/reject` });
    assert.equal(rej.body.decision, "rejected");
    const detail = await request(port, { path: `/api/tasks/${created.body.id}` });
    assert.equal(detail.body.task.convo_json, undefined);
    assert.ok(detail.body.messages.length >= 1);
  } finally {
    await agent.whenIdle();
    server.close();
  }
});
