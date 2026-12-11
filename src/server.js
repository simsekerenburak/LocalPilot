// HTTP API + static UI + SSE. Binds to localhost only.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PolicyError, LIMITS, TOOL_RISK } from "./policy.js";
import { estimateNeurons } from "./context.js";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const LOOPBACK_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// pub: null for local use, or { maxActive, perHour, maxQueue, retentionMin } for the public demo.
export function createServer({ agent, db, publicDir, modelInfo, pub = null }) {
  const clients = new Set(); // { res, owner }
  const ownerOf = new Map();
  agent.on("event", (ev) => {
    const line = `id: ${ev.id}\ndata: ${JSON.stringify(ev)}\n\n`;
    let owner = null;
    if (pub && ev.task_id != null) {
      if (!ownerOf.has(ev.task_id)) ownerOf.set(ev.task_id, db.getTask(ev.task_id)?.owner ?? null);
      owner = ownerOf.get(ev.task_id);
    }
    for (const c of clients) if (!pub || c.owner === owner) c.res.write(line);
  });
  const heartbeat = setInterval(() => { for (const c of clients) c.res.write(": ping\n\n"); }, 20000);
  heartbeat.unref();

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers["x-forwarded-host"] || req.headers.host || "";
      if (!pub) {
        // DNS-rebinding / cross-site protection for a local server that can change files.
        if (!LOOPBACK_HOSTS.test(req.headers.host || "")) return send(res, 403, { error: "Only reachable via localhost." });
        if (req.method !== "GET" && req.headers.origin && !LOOPBACK_HOSTS.test(new URL(req.headers.origin).host)) {
          return send(res, 403, { error: "Cross-origin request refused." });
        }
      } else if (req.method !== "GET") {
        // Public demo: state-changing requests must come from this same site.
        let ok = false;
        try { ok = !!req.headers.origin && new URL(req.headers.origin).host === host; } catch { ok = false; }
        if (!ok) return send(res, 403, { error: "Cross-origin request refused." });
      }
      const owner = pub ? sessionOf(req, res) : null;
      const mine = (taskId) => { const t = db.getTask(taskId); return t && (!pub || t.owner === owner) ? t : null; };
      const url = new URL(req.url, "http://localhost");
      const p = url.pathname;
      if (!p.startsWith("/api/")) return serveStatic(publicDir, p, res);

      if (p === "/api/events" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": connected\n\n");
        const c = { res, owner };
        clients.add(c);
        req.on("close", () => clients.delete(c));
        return;
      }
      if (p === "/api/health") return send(res, 200, { ok: true, ...modelInfo(), queue: agent.queue.length, running: agent.running?.taskId ?? null, public: pub ? { ...pub } : null });
      if (p === "/api/settings") return send(res, 200, { ...modelInfo(), limits: LIMITS, tools: TOOL_RISK, host: "127.0.0.1" });
      if (p === "/api/workspaces") return send(res, 200, agent.listWorkspaces());
      if (p === "/api/stats") return send(res, 200, db.stats(owner));

      if (p === "/api/tasks" && req.method === "GET") return send(res, 200, db.listTasks(100, owner));
      if (p === "/api/tasks" && req.method === "POST") {
        const body = await readJson(req);
        if (pub) {
          const hourAgo = new Date(Date.now() - 3600_000).toISOString();
          if (db.countTasks(owner, "1970", ["queued", "planning", "running", "awaiting_approval"]) >= pub.maxActive) {
            return send(res, 429, { error: "Finish or cancel your current task before starting another one (public demo limit)." });
          }
          if (db.countTasks(owner, hourAgo) >= pub.perHour) return send(res, 429, { error: `Public demo limit: ${pub.perHour} tasks per hour per visitor. Clone the repo to run without limits.` });
          if (agent.queue.length + (agent.running ? 1 : 0) >= pub.maxQueue) return send(res, 503, { error: "The demo is busy right now. Please try again in a minute." });
        }
        const id = agent.createTask({ prompt: body.prompt, workspace: body.workspace, owner });
        return send(res, 201, { id });
      }
      let m;
      if ((m = p.match(/^\/api\/tasks\/(\d+)$/)) && req.method === "GET") {
        const id = +m[1];
        const t = mine(id);
        if (!t) return send(res, 404, { error: "No such task." });
        const { convo_json, ...task } = t;
        return send(res, 200, {
          task: { ...task, plan: t.plan_json ? JSON.parse(t.plan_json) : null, neurons_est: estimateNeurons(t.model, t.tokens_in, t.tokens_out) },
          messages: db.messages(id),
          steps: db.steps(id).map((s) => ({ ...s, args: JSON.parse(s.args_json), result: s.result_json ? JSON.parse(s.result_json) : null, args_json: undefined, result_json: undefined })),
          approvals: db.approvals(id).map(({ new_content, ...a }) => a),
          artifacts: db.artifacts(id),
        });
      }
      if ((m = p.match(/^\/api\/tasks\/(\d+)\/cancel$/)) && req.method === "POST") {
        if (!mine(+m[1])) return send(res, 404, { error: "No such task." });
        return send(res, 200, { status: agent.cancel(+m[1]) });
      }

      if (p === "/api/approvals" && req.method === "GET") return send(res, 200, db.pendingApprovals(owner).map(({ new_content, ...a }) => a));
      if ((m = p.match(/^\/api\/approvals\/(\d+)\/(approve|reject)$/)) && req.method === "POST") {
        const ap = db.getApproval(+m[1]);
        if (!ap || !mine(ap.task_id)) return send(res, 404, { error: "No such approval." });
        const body = m[2] === "reject" ? await readJson(req) : {};
        return send(res, 200, agent.decide(+m[1], m[2] === "approve", body.comment));
      }
      if (p === "/api/artifacts" && req.method === "GET") return send(res, 200, db.allArtifacts(200, owner));
      if ((m = p.match(/^\/api\/artifacts\/(\d+)$/)) && req.method === "GET") {
        const a = db.getArtifact(+m[1]);
        return a && mine(a.task_id) ? send(res, 200, a) : send(res, 404, { error: "No such artifact." });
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

// Anonymous per-browser session for the public demo (random id in an HttpOnly cookie).
function sessionOf(req, res) {
  const m = (req.headers.cookie || "").match(/(?:^|;\s*)lp_sid=([a-f0-9]{32})/);
  if (m) return m[1];
  const sid = crypto.randomBytes(16).toString("hex");
  const secure = (req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
  res.setHeader("Set-Cookie", `lp_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${secure}`);
  return sid;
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
