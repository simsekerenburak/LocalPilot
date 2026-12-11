// SQLite persistence for LocalPilot (node:sqlite, no npm dependency).
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  workspace TEXT NOT NULL,
  run_dir TEXT NOT NULL,
  status TEXT NOT NULL,            -- queued|planning|running|awaiting_approval|succeeded|failed|cancelled
  model TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'en',
  owner TEXT,                      -- browser session in public demo mode; NULL locally
  plan_json TEXT,
  convo_json TEXT,                 -- model conversation, so a task can resume after approval
  report TEXT,
  error TEXT,
  model_calls INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  ctx_full_chars INTEGER NOT NULL DEFAULT 0,   -- conversation size before compaction (summed over calls)
  ctx_sent_chars INTEGER NOT NULL DEFAULT 0,   -- what was actually sent
  usage_estimated INTEGER NOT NULL DEFAULT 0,  -- 1 if the provider gave no token counts
  fallback_calls INTEGER NOT NULL DEFAULT 0,   -- model calls answered by the backup model  -- time spent planning/running (not waiting for approval)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  role TEXT NOT NULL,              -- user|agent|system
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  tool TEXT NOT NULL,
  args_json TEXT NOT NULL,
  status TEXT NOT NULL,            -- ok|error|denied|pending
  result_json TEXT,
  error TEXT,
  duration_ms INTEGER,
  plan_step TEXT,                  -- which plan step (S1, S2...) this tool call belongs to
  model TEXT,                      -- set when a backup model produced this action
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  step_id INTEGER,
  kind TEXT NOT NULL,              -- write_file
  path TEXT NOT NULL,
  diff TEXT NOT NULL,
  new_content TEXT NOT NULL,
  old_sha256 TEXT,                 -- null = new file
  op_sha256 TEXT NOT NULL,         -- binds the approval to exactly this operation
  reason TEXT,
  status TEXT NOT NULL,            -- pending|approved|rejected|expired|stale
  comment TEXT,                    -- reviewer's note on rejection, passed to the model
  decided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER,
  type TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  kind TEXT NOT NULL,              -- diff|test_output|report|file
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export const now = () => new Date().toISOString();

export function openDb(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  // Migration for databases created before the lang column existed.
  if (!db.prepare("PRAGMA table_info(tasks)").all().some((c) => c.name === "lang")) {
    db.exec("ALTER TABLE tasks ADD COLUMN lang TEXT NOT NULL DEFAULT 'tr'");
  }
  if (!db.prepare("PRAGMA table_info(approvals)").all().some((c) => c.name === "comment")) {
    db.exec("ALTER TABLE approvals ADD COLUMN comment TEXT");
  }
  const cols = new Set(db.prepare("PRAGMA table_info(tasks)").all().map((c) => c.name));
  const stepCols = new Set(db.prepare("PRAGMA table_info(steps)").all().map((c) => c.name));
  for (const c of ["plan_step", "model"]) if (!stepCols.has(c)) db.exec(`ALTER TABLE steps ADD COLUMN ${c} TEXT`);
  for (const c of ["tokens_in", "tokens_out", "ctx_full_chars", "ctx_sent_chars", "usage_estimated", "fallback_calls"]) {
    if (!cols.has(c)) db.exec(`ALTER TABLE tasks ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  }
  if (!db.prepare("PRAGMA table_info(tasks)").all().some((c) => c.name === "owner")) {
    db.exec("ALTER TABLE tasks ADD COLUMN owner TEXT");
  }
  // Before 11 Dec, human rejections were stored as "denied" (the policy-block status). Relabel them.
  db.exec("UPDATE steps SET status='rejected' WHERE status='denied' AND tool IN ('propose_edit','write_report') AND error LIKE 'rejected%'");
  return wrap(db);
}

function wrap(db) {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  return {
    raw: db,
    one, all, run,
    close: () => db.close(),

    createTask({ title, prompt, workspace, run_dir, model, lang = "en", owner = null }) {
      const t = now();
      const r = run(
        "INSERT INTO tasks (title,prompt,workspace,run_dir,status,model,lang,owner,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        title, prompt, workspace, run_dir, "queued", model, lang, owner, t, t);
      return Number(r.lastInsertRowid);
    },
    getTask: (id) => one("SELECT * FROM tasks WHERE id=?", id),
    // owner = null means "everything" (local mode); a string limits results to that browser session.
    listTasks: (limit = 100, owner = null) => all(
      "SELECT id,title,workspace,status,model,lang,model_calls,tool_calls,tokens_in,tokens_out,created_at,updated_at,finished_at FROM tasks WHERE (? IS NULL OR owner = ?) ORDER BY id DESC LIMIT ?", owner, owner, limit),
    countTasks: (owner, sinceIso, statuses = null) => one(
      `SELECT COUNT(*) AS n FROM tasks WHERE owner = ? AND created_at >= ?${statuses ? ` AND status IN (${statuses.map(() => "?").join(",")})` : ""}`,
      owner, sinceIso, ...(statuses || [])).n,
    deleteTask(id) {
      for (const t of ["messages", "steps", "approvals", "events", "artifacts"]) run(`DELETE FROM ${t} WHERE task_id=?`, id);
      run("DELETE FROM tasks WHERE id=?", id);
    },
    oldTasks: (beforeIso) => all("SELECT id, run_dir FROM tasks WHERE updated_at < ? AND status IN ('succeeded','failed','cancelled','awaiting_approval')", beforeIso),
    updateTask(id, fields) {
      const keys = Object.keys(fields);
      if (!keys.length) return;
      const sets = keys.map((k) => `${k}=?`).join(",");
      run(`UPDATE tasks SET ${sets}, updated_at=? WHERE id=?`, ...keys.map((k) => fields[k]), now(), id);
    },
    addMessage: (task_id, role, content) =>
      Number(run("INSERT INTO messages (task_id,role,content,created_at) VALUES (?,?,?,?)", task_id, role, content, now()).lastInsertRowid),
    messages: (task_id) => all("SELECT * FROM messages WHERE task_id=? ORDER BY id", task_id),
    addStep(task_id, tool, args, { planStep = null, model = null } = {}) {
      const seq = (one("SELECT COUNT(*) AS n FROM steps WHERE task_id=?", task_id).n) + 1;
      return Number(run("INSERT INTO steps (task_id,seq,tool,args_json,status,plan_step,model,created_at) VALUES (?,?,?,?,?,?,?,?)",
        task_id, seq, tool, JSON.stringify(args ?? {}), "pending", planStep, model, now()).lastInsertRowid);
    },
    finishStep: (id, status, result, error, duration_ms) =>
      run("UPDATE steps SET status=?, result_json=?, error=?, duration_ms=? WHERE id=?",
        status, result === undefined ? null : JSON.stringify(result), error ?? null, duration_ms ?? null, id),
    steps: (task_id) => all("SELECT * FROM steps WHERE task_id=? ORDER BY seq", task_id),
    addApproval(a) {
      return Number(run(
        "INSERT INTO approvals (task_id,step_id,kind,path,diff,new_content,old_sha256,op_sha256,reason,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        a.task_id, a.step_id ?? null, a.kind, a.path, a.diff, a.new_content, a.old_sha256 ?? null, a.op_sha256, a.reason ?? null, "pending", now()).lastInsertRowid);
    },
    getApproval: (id) => one("SELECT * FROM approvals WHERE id=?", id),
    approvals: (task_id) => all("SELECT * FROM approvals WHERE task_id=? ORDER BY id", task_id),
    pendingApprovals: (owner = null) => all(
      "SELECT a.*, t.title AS task_title FROM approvals a JOIN tasks t ON t.id=a.task_id WHERE a.status='pending' AND (? IS NULL OR t.owner = ?) ORDER BY a.id", owner, owner),
    decideApproval: (id, status, comment = null) => run("UPDATE approvals SET status=?, comment=?, decided_at=? WHERE id=?", status, comment, now(), id),
    addEvent(task_id, type, data) {
      const r = run("INSERT INTO events (task_id,type,data_json,created_at) VALUES (?,?,?,?)", task_id ?? null, type, JSON.stringify(data ?? {}), now());
      return { id: Number(r.lastInsertRowid), task_id, type, data, created_at: now() };
    },
    events: (task_id) => all("SELECT * FROM events WHERE task_id=? ORDER BY id", task_id),
    addArtifact: (task_id, kind, name, content) =>
      Number(run("INSERT INTO artifacts (task_id,kind,name,content,created_at) VALUES (?,?,?,?,?)", task_id, kind, name, content, now()).lastInsertRowid),
    artifacts: (task_id) => all("SELECT id,task_id,kind,name,length(content) AS size,created_at FROM artifacts WHERE task_id=? ORDER BY id", task_id),
    allArtifacts: (limit = 200, owner = null) => all(
      "SELECT a.id,a.task_id,a.kind,a.name,length(a.content) AS size,a.created_at,t.title AS task_title FROM artifacts a JOIN tasks t ON t.id=a.task_id WHERE (? IS NULL OR t.owner = ?) ORDER BY a.id DESC LIMIT ?", owner, owner, limit),
    getArtifact: (id) => one("SELECT * FROM artifacts WHERE id=?", id),
    stats: (owner = null) => ({
      ...Object.fromEntries(all("SELECT status, COUNT(*) AS n FROM tasks WHERE (? IS NULL OR owner = ?) GROUP BY status", owner, owner).map((r) => [r.status, r.n])),
      blocked: one("SELECT COUNT(*) AS n FROM steps s JOIN tasks t ON t.id=s.task_id WHERE s.status='denied' AND (? IS NULL OR t.owner = ?)", owner, owner).n,
    }),
  };
}
