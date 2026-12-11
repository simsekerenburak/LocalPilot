import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { createServer } from "../src/server.js";
import { makeAgent, plan, act, ROOT } from "./helpers.js";

function call(port, { method = "GET", p, cookie, origin, host = "demo.example.hf.space", body }) {
  return new Promise((resolve, reject) => {
    const headers = { Host: host, "Content-Type": "application/json" };
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let d = ""; res.on("data", (c) => (d += c));
      res.on("end", () => resolve({ status: res.statusCode, cookie: (res.headers["set-cookie"] || [])[0]?.split(";")[0], body: d ? JSON.parse(d) : null }));
    });
    req.on("error", reject); if (body) req.write(JSON.stringify(body)); req.end();
  });
}

test("public demo: per-browser isolation, same-origin POSTs, per-visitor limits, cleanup", async () => {
  const { agent, db } = makeAgent([plan(), act("read_file", { path: "README.md" }), act("propose_edit", { path: "README.md", new_content: "x\n" })]);
  const pub = { maxActive: 1, perHour: 2, maxQueue: 4, retentionMin: 120 };
  const server = createServer({ agent, db, publicDir: path.join(ROOT, "public"), modelInfo: () => ({ model: "m", real_model: false }), pub });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const O = "https://demo.example.hf.space";
  try {
    const a = (await call(port, { p: "/api/health" })).cookie;
    const b = (await call(port, { p: "/api/health" })).cookie;
    assert.match(a, /^lp_sid=[a-f0-9]{32}$/);
    assert.notEqual(a, b);
    assert.equal((await call(port, { method: "POST", p: "/api/tasks", cookie: a, body: { prompt: "x", workspace: "pycalc" } })).status, 403, "POST without Origin refused");
    assert.equal((await call(port, { method: "POST", p: "/api/tasks", cookie: a, origin: "https://evil.example", body: { prompt: "x", workspace: "pycalc" } })).status, 403);
    const t1 = await call(port, { method: "POST", p: "/api/tasks", cookie: a, origin: O, body: { prompt: "update readme", workspace: "pycalc" } });
    assert.equal(t1.status, 201);
    await agent.whenIdle();
    // visitor B sees nothing of A
    assert.equal((await call(port, { p: "/api/tasks", cookie: b })).body.length, 0);
    assert.equal((await call(port, { p: `/api/tasks/${t1.body.id}`, cookie: b })).status, 404);
    assert.equal((await call(port, { p: "/api/approvals", cookie: b })).body.length, 0);
    const apId = (await call(port, { p: "/api/approvals", cookie: a })).body[0].id;
    assert.equal((await call(port, { method: "POST", p: `/api/approvals/${apId}/approve`, cookie: b, origin: O })).status, 404, "B cannot approve A's change");
    assert.equal((await call(port, { method: "POST", p: `/api/tasks/${t1.body.id}/cancel`, cookie: b, origin: O })).status, 404);
    // A has an active task -> cannot start another
    assert.equal((await call(port, { method: "POST", p: "/api/tasks", cookie: a, origin: O, body: { prompt: "y", workspace: "pycalc" } })).status, 429);
    // cleanup removes old finished tasks and their run dir
    await call(port, { method: "POST", p: `/api/tasks/${t1.body.id}/cancel`, cookie: a, origin: O });
    const runDir = db.getTask(t1.body.id).run_dir;
    db.run("UPDATE tasks SET updated_at='2000-01-01T00:00:00.000Z' WHERE id=?", t1.body.id);
    assert.equal(agent.cleanup(60_000), 1);
    assert.equal(db.getTask(t1.body.id), undefined);
    assert.equal(fs.existsSync(runDir), false);
  } finally {
    await agent.whenIdle(); server.close();
  }
});
