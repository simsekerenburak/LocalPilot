// HTTP API + static UI + SSE. Binds to localhost only.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { PolicyError, LIMITS, TOOL_RISK } from "./policy.js";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const LOOPBACK_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function createServer({ agent, db, publicDir, modelInfo }) {
  const clients = new Set();
  agent.on("event", (ev) => {
    const line = `id: ${ev.id}\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of clients) res.write(line);
  });
  const heartbeat = setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 20000);
  heartbeat.unref();

  const server = http.createServer(async (req, res) => {
    try {
      // DNS-rebinding / cross-site protection for a local server that can change files.
      if (!LOOPBACK_HOSTS.test(req.headers.host || "")) return send(res, 403, { error: "Only reachable via localhost." });
      if (req.method !== "GET" && req.headers.origin && !LOOPBACK_HOSTS.test(new URL(req.headers.origin).host)) {
        return send(res, 403, { error: "Cross-origin request refused." });
      }
      const url = new URL(req.url, "http://localhost");
      const p = url.pathname;
      if (!p.startsWith("/api/")) return serveStatic(publicDir, p, res);

      if (p === "/api/events" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": connected\n\n");
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return;
      }
      if (p === "/api/health") return send(res, 200, { ok: true, ...modelInfo(), queue: agent.queue.length, running: agent.running?.taskId ?? null });
      if (p === "/api/settings") return send(res, 200, { ...modelInfo(), limits: LIMITS, tools: TOOL_RISK, host: "127.0.0.1" });
      if (p === "/api/workspaces") return send(res, 200, agent.listWorkspaces());
      if (p === "/api/stats") return send(res, 200, db.stats());

      if (p === "/api/tasks" && req.method === "GET") return send(res, 200, db.listTasks());
      if (p === "/api/tasks" && req.method === "POST") {
        const body = await readJson(req);
        const id = agent.createTask({ prompt: body.prompt, workspace: body.workspace });
        return send(res, 201, { id });
      }
      let m;
      if ((m = p.match(/^\/api\/tasks\/(\d+)$/)) && req.method === "GET") {
        const id = +m[1];
        const t = db.getTask(id);
        if (!t) return send(res, 404, { error: "No such task." });
        const { convo_json, ...task } = t;
        return send(res, 200, {
          task: { ...task, plan: t.plan_json ? JSON.parse(t.plan_json) : null },
          messages: db.messages(id),
          steps: db.steps(id).map((s) => ({ ...s, args: JSON.parse(s.args_json), result: s.result_json ? JSON.parse(s.result_json) : null, args_json: undefined, result_json: undefined })),
          approvals: db.approvals(id).map(({ new_content, ...a }) => a),
          artifacts: db.artifacts(id),
        });
      }
      if ((m = p.match(/^\/api\/tasks\/(\d+)\/cancel$/)) && req.method === "POST") return send(res, 200, { status: agent.cancel(+m[1]) });

      if (p === "/api/approvals" && req.method === "GET") return send(res, 200, db.pendingApprovals().map(({ new_content, ...a }) => a));
      if ((m = p.match(/^\/api\/approvals\/(\d+)\/(approve|reject)$/)) && req.method === "POST") {
        const body = m[2] === "reject" ? await readJson(req) : {};
        return send(res, 200, agent.decide(+m[1], m[2] === "approve", body.comment));
      }
      if (p === "/api/artifacts" && req.method === "GET") return send(res, 200, db.allArtifacts());
      if ((m = p.match(/^\/api\/artifacts\/(\d+)$/)) && req.method === "GET") {
        const a = db.getArtifact(+m[1]);
        return a ? send(res, 200, a) : send(res, 404, { error: "No such artifact." });
      }
      return send(res, 404, { error: "Not found." });
    } catch (e) {
      const status = e instanceof PolicyError ? (e.code === "not_found" ? 404 : 400) : 500;
      return send(res, status, { error: e.message, code: e.code });
    }
  });
  server.on("close", () => clearInterval(heartbeat));
  return server;
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 100_000) { reject(new PolicyError("bad_args", "Request too large.")); req.destroy(); } });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new PolicyError("bad_args", "Invalid JSON.")); } });
    req.on("error", reject);
  });
}

function serveStatic(dir, p, res) {
  const rel = p === "/" ? "index.html" : decodeURIComponent(p).replace(/^\/+/, "");
  const full = path.resolve(dir, rel);
  if (!full.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404); return res.end("Not found");
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(full).pipe(res);
}
