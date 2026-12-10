// Policy engine: every path and every tool call goes through here.
// The model never gets to widen these rules; they are enforced in code, not in the prompt.
import fs from "node:fs";
import path from "node:path";

export class PolicyError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Files the agent may never read or write, even inside the workspace.
const SECRET_NAME = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_rsa.*|\.npmrc|\.pypirc)$/i;
// Files the agent may read but never write (they define its own permissions or VCS state).
const WRITE_PROTECTED = /^(localpilot\.json)$/i;

export function checkRelPath(rel) {
  if (typeof rel !== "string") throw new PolicyError("bad_path", "Yol bir metin olmalı.");
  if (rel.includes("\0")) throw new PolicyError("bad_path", "Yolda NUL karakteri var.");
  const p = rel.trim() === "" ? "." : rel.trim();
  if (path.posix.isAbsolute(p) || path.win32.isAbsolute(p) || /^[a-zA-Z]:/.test(p) || p.startsWith("\\\\") || p.startsWith("~")) {
    throw new PolicyError("absolute_path", `Mutlak yol yasak: ${rel}`);
  }
  const parts = p.split(/[\\/]+/).filter((s) => s !== "" && s !== ".");
  if (parts.includes("..")) throw new PolicyError("traversal", `Üst dizine çıkış yasak: ${rel}`);
  if (parts.includes(".git")) throw new PolicyError("protected", `.git klasörüne erişim yasak: ${rel}`);
  return parts.join("/") || ".";
}

function isInside(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  return t === r || t.startsWith(r + path.sep);
}

// Resolve a model-supplied relative path to an absolute path inside root.
// Rejects traversal, absolute paths and symlink / junction escapes.
export function resolveInside(root, rel, { forWrite = false } = {}) {
  const clean = checkRelPath(rel);
  const base = path.basename(clean);
  if (SECRET_NAME.test(base)) throw new PolicyError("secret_file", `Gizli/anahtar dosyasına erişim yasak: ${clean}`);
  if (forWrite && WRITE_PROTECTED.test(base)) throw new PolicyError("protected", `Bu dosya ajan tarafından değiştirilemez: ${clean}`);
  const full = path.resolve(root, clean);
  if (!isInside(root, full)) throw new PolicyError("traversal", `Çalışma alanı dışı: ${rel}`);

  const realRoot = fs.realpathSync(root);
  // Walk up to the nearest existing ancestor and check its real location.
  let probe = full;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const realProbe = fs.realpathSync(probe);
  if (!isInside(realRoot, realProbe)) {
    throw new PolicyError("symlink_escape", `Sembolik bağlantı/junction ile çalışma alanı dışına çıkılıyor: ${rel}`);
  }
  if (fs.existsSync(full) && fs.lstatSync(full).isSymbolicLink()) {
    const realFull = fs.realpathSync(full);
    if (!isInside(realRoot, realFull)) throw new PolicyError("symlink_escape", `Sembolik bağlantı dışarı gidiyor: ${rel}`);
  }
  return { full, rel: clean };
}

// Tool risk classes. "write" tools never execute directly: they create an approval.
export const TOOL_RISK = {
  list_files: "read",
  read_file: "read",
  search_text: "read",
  csv_summary: "read",
  run_tests: "exec",        // only the command fixed in localpilot.json, inside the task's copy
  propose_edit: "write",
  write_report: "write",
  finish: "control",
};

export function checkTool(name) {
  if (!Object.prototype.hasOwnProperty.call(TOOL_RISK, name)) {
    throw new PolicyError("unknown_tool", `İzin verilmeyen araç: ${name}`);
  }
  return TOOL_RISK[name];
}

// Workspace config: the test command is fixed by the human, not chosen by the model.
export function loadWorkspaceConfig(dir) {
  const file = path.join(dir, "localpilot.json");
  let cfg = {};
  if (fs.existsSync(file)) cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  const cmd = cfg.test_command;
  if (cmd !== undefined) {
    if (!Array.isArray(cmd) || !cmd.length || !cmd.every((s) => typeof s === "string")) {
      throw new PolicyError("bad_config", "localpilot.json test_command bir metin dizisi olmalı.");
    }
    const exe = cmd[0];
    if (!["{python}", "{node}"].includes(exe)) {
      throw new PolicyError("bad_config", `test_command yalnızca {python} veya {node} ile başlayabilir (verilen: ${exe}).`);
    }
  }
  return { name: cfg.name || path.basename(dir), description: cfg.description || "", test_command: cmd || null };
}

export function resolveExecutable(token) {
  if (token === "{node}") return process.execPath;
  if (token === "{python}") return process.env.LP_PYTHON || (process.platform === "win32" ? "python" : "python3");
  throw new PolicyError("bad_config", `Bilinmeyen çalıştırılabilir: ${token}`);
}

export const LIMITS = {
  maxModelCalls: Number(process.env.LP_MAX_MODEL_CALLS || 16),
  maxToolCalls: Number(process.env.LP_MAX_TOOL_CALLS || 24),
  taskTimeoutMs: Number(process.env.LP_TASK_TIMEOUT_MS || 6 * 60 * 1000),
  testTimeoutMs: Number(process.env.LP_TEST_TIMEOUT_MS || 60 * 1000),
  maxOutputBytes: 64 * 1024,
  maxReadBytes: 200 * 1024,
  maxWriteBytes: 200 * 1024,
};
