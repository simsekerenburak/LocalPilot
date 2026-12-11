// Tool registry. Each tool runs inside a single task's run directory.
// Read tools execute directly, write tools only create a pending approval,
// and run_tests only runs the command fixed in localpilot.json.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { resolveInside, loadWorkspaceConfig, resolveExecutable, PolicyError, LIMITS, checkRelPath } from "./policy.js";
import { unifiedDiff } from "./diff.js";

const SKIP_DIRS = new Set([".git", "__pycache__", "node_modules", ".venv", "venv", ".pytest_cache"]);
export const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

export const TOOL_SPECS = [
  { name: "list_files", args: '{"path": "." }', desc: "Lists files in the workspace (recursive)." },
  { name: "read_file", args: '{"path": "src/x.py"}', desc: "Reads a text file." },
  { name: "search_text", args: '{"query": "def median", "path": "."}', desc: "Searches text in files (case-insensitive)." },
  { name: "csv_summary", args: '{"path": "data/sales.csv", "group_by": "region", "value": "amount"}', desc: "Computes CSV statistics: row count, per-column stats; with group_by+value, grouped totals. Never compute numbers yourself, use this tool." },
  { name: "run_tests", args: "{}", desc: "Runs the workspace's configured test command and returns the real output." },
  { name: "propose_edit", args: '{"path": "src/x.py", "find": "exact old text (must occur once)", "replace": "new text", "reason": "why"}', desc: "PROPOSES a file change. The human sees the diff; nothing changes before approval. Use \"new_content\" instead of find/replace to create a new file or replace a whole file." },
  { name: "write_report", args: '{"path": "reports/summary.md", "content": "# ...", "reason": "why"}', desc: "PROPOSES a new Markdown report file (needs approval). Path must end with .md." },
  { name: "finish", args: '{"summary": "what was done", "success": true}', desc: "Ends the task. success may be true only if the success criteria were confirmed by real tool output." },
];

export function listFiles(root, args = {}) {
  const { full, rel } = resolveInside(root, args.path ?? ".");
  if (!fs.existsSync(full)) throw new PolicyError("not_found", `Not found: ${rel}`);
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 6 || out.length >= 300) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      if (SKIP_DIRS.has(d.name)) continue;
      const p = path.join(dir, d.name);
      const r = path.relative(root, p).split(path.sep).join("/");
      if (d.isSymbolicLink()) { out.push({ path: r, type: "symlink" }); continue; }
      if (d.isDirectory()) { out.push({ path: r + "/", type: "dir" }); walk(p, depth + 1); }
      else out.push({ path: r, type: "file", size: fs.statSync(p).size });
      if (out.length >= 300) return;
    }
  };
  if (fs.statSync(full).isDirectory()) walk(full, 0);
  else out.push({ path: rel, type: "file", size: fs.statSync(full).size });
  return { files: out, truncated: out.length >= 300 };
}

export function readFile(root, args = {}) {
  const { full, rel } = resolveInside(root, args.path);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new PolicyError("not_found", `File not found: ${rel}`);
  const size = fs.statSync(full).size;
  if (size > LIMITS.maxReadBytes) throw new PolicyError("too_large", `File too large (${size} bytes).`);
  const content = fs.readFileSync(full, "utf8");
  return { path: rel, total_lines: content.split("\n").length, content };
}

export function searchText(root, args = {}) {
  const q = String(args.query ?? "").toLowerCase();
  if (!q) throw new PolicyError("bad_args", "query must not be empty.");
  const { files } = listFiles(root, { path: args.path ?? "." });
  const hits = [];
  for (const f of files) {
    if (f.type !== "file" || f.size > LIMITS.maxReadBytes) continue;
    try { resolveInside(root, f.path); } catch { continue; } // skips secret files
    const lines = fs.readFileSync(path.join(root, f.path), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (hits.length < 100 && line.toLowerCase().includes(q)) hits.push({ path: f.path, line: i + 1, text: line.slice(0, 200) });
    });
  }
  return { query: args.query, hits, truncated: hits.length >= 100 };
}

export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const round = (x) => Math.round(x * 100) / 100;

export function csvSummary(root, args = {}) {
  const { content, path: rel } = readFile(root, { path: args.path });
  const rows = parseCsv(content);
  if (rows.length < 1) throw new PolicyError("bad_csv", "CSV is empty.");
  const header = rows[0].map((h) => h.trim());
  const data = rows.slice(1);
  const bad_rows = data.filter((r) => r.length !== header.length).length;
  const good = data.filter((r) => r.length === header.length);
  const columns = header.map((name, ci) => {
    const vals = good.map((r) => r[ci].trim());
    const nonEmpty = vals.filter((v) => v !== "");
    const nums = nonEmpty.map(Number).filter((n) => Number.isFinite(n));
    if (nonEmpty.length && nums.length === nonEmpty.length) {
      const sum = nums.reduce((s, x) => s + x, 0);
      return { name, type: "number", count: nums.length, missing: vals.length - nonEmpty.length,
        sum: round(sum), mean: round(sum / nums.length), min: Math.min(...nums), max: Math.max(...nums) };
    }
    const freq = {};
    for (const v of nonEmpty) freq[v] = (freq[v] || 0) + 1;
    const top = Object.entries(freq).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([value, count]) => ({ value, count }));
    return { name, type: "text", count: nonEmpty.length, missing: vals.length - nonEmpty.length, distinct: Object.keys(freq).length, top };
  });
  const result = { path: rel, rows: good.length, bad_rows, columns };
  if (args.group_by) {
    const gi = header.indexOf(args.group_by);
    const vi = args.value ? header.indexOf(args.value) : -1;
    if (gi < 0) throw new PolicyError("bad_args", `No such column: ${args.group_by}`);
    if (args.value && vi < 0) throw new PolicyError("bad_args", `No such column: ${args.value}`);
    const g = {};
    for (const r of good) {
      const k = r[gi].trim() || "(empty)";
      g[k] ??= { group: k, rows: 0, sum: 0 };
      g[k].rows++;
      if (vi >= 0) { const n = Number(r[vi]); if (Number.isFinite(n)) g[k].sum += n; }
    }
    result.grouped = { by: args.group_by, value: args.value ?? null,
      groups: Object.values(g).map((x) => ({ ...x, sum: round(x.sum) })).sort((x, y) => y.sum - x.sum || y.rows - x.rows) };
  }
  return result;
}

// Strip everything from the child environment except what a test runner needs.
// API tokens (CF_API_TOKEN etc.) are never passed to code under test.
function childEnv() {
  const keep = ["PATH", "Path", "PATHEXT", "SYSTEMROOT", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG", "LC_ALL", "COMSPEC"];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  env.PYTHONDONTWRITEBYTECODE = "1";
  env.PYTHONIOENCODING = "utf-8";
  return env;
}

export function runTests(root, _args = {}, { signal, timeoutMs = LIMITS.testTimeoutMs } = {}) {
  const cfg = loadWorkspaceConfig(root);
  if (!cfg.test_command) throw new PolicyError("no_tests", "No test command is configured for this workspace (localpilot.json).");
  const [exeTok, ...argv] = cfg.test_command;
  const exe = resolveExecutable(exeTok);
  const started = Date.now();
  return new Promise((resolve) => {
    let out = "", truncated = false, timedOut = false, settled = false;
    const child = spawn(exe, argv, { cwd: root, env: childEnv(), shell: false, windowsHide: true });
    const add = (b) => {
      if (out.length >= LIMITS.maxOutputBytes) { truncated = true; return; }
      out += b.toString("utf8");
      if (out.length > LIMITS.maxOutputBytes) { out = out.slice(0, LIMITS.maxOutputBytes); truncated = true; }
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const kill = () => { try { child.kill("SIGKILL"); } catch { /* already gone */ } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    const onAbort = () => kill();
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = (exit_code, spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const summary = summarize(out);
      resolve({
        command: [exeTok, ...argv].join(" "),
        exit_code, passed: exit_code === 0 && !timedOut && !spawnError,
        timed_out: timedOut, cancelled: !!signal?.aborted, spawn_error: spawnError || null,
        duration_ms: Date.now() - started, ...summary, output_truncated: truncated, output: out,
      });
    };
    child.on("error", (e) => done(null, e.code === "ENOENT" ? `Command not found: ${exe} (check LP_PYTHON)` : e.message));
    child.on("close", (code) => done(code, null));
  });
}

function summarize(out) {
  // unittest: "Ran 5 tests" + "OK" / "FAILED (failures=1, errors=0)"; node --test: "# pass 3" / "# fail 1"
  const ran = out.match(/Ran (\d+) tests?/);
  if (ran) {
    const f = out.match(/failures=(\d+)/), e = out.match(/errors=(\d+)/);
    const failed = (f ? +f[1] : 0) + (e ? +e[1] : 0);
    return { tests_total: +ran[1], tests_failed: failed, tests_passed: +ran[1] - failed };
  }
  const p = out.match(/# pass (\d+)/), fl = out.match(/# fail (\d+)/);
  if (p || fl) {
    const pass = p ? +p[1] : 0, fail = fl ? +fl[1] : 0;
    return { tests_total: pass + fail, tests_failed: fail, tests_passed: pass };
  }
  return { tests_total: null, tests_failed: null, tests_passed: null };
}

// Build (but do not apply) a file write. Returns the data for an approval row.
export function prepareWrite(root, args = {}, { reportOnly = false } = {}) {
  const { full, rel } = resolveInside(root, args.path, { forWrite: true });
  if (reportOnly && !rel.toLowerCase().endsWith(".md")) throw new PolicyError("bad_args", "Report path must end with .md.");
  const exists = fs.existsSync(full);
  if (exists && !fs.statSync(full).isFile()) throw new PolicyError("bad_args", `Cannot write over a directory: ${rel}`);
  const oldContent = exists ? fs.readFileSync(full, "utf8") : null;
  let newContent;
  if (typeof args.find === "string" && !reportOnly) {
    if (oldContent === null) throw new PolicyError("not_found", `find/replace needs an existing file: ${rel}`);
    if (!args.find) throw new PolicyError("bad_args", "find must not be empty.");
    let find = args.find, replace = String(args.replace ?? "");
    let count = oldContent.split(find).length - 1;
    // Models often send JSON-escaped text (literal "\n", "\"") or Windows line endings.
    // Retry once with those undone, but still require exactly one match.
    if (count === 0) {
      const unescape = (x) => x.replace(/\\r\\n|\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\r\n/g, "\n");
      const f2 = unescape(find);
      const c2 = f2 !== find ? oldContent.split(f2).length - 1 : 0;
      if (c2 === 1) { find = f2; replace = unescape(replace); count = 1; }
    }
    if (count !== 1) throw new PolicyError("bad_args", `find text must occur exactly once in the file, found ${count} times. Copy it exactly from read_file output.`);
    // If `find` starts after the line's indentation but `replace` starts with its own indentation,
    // treat that indentation as absolute (like every later line of `replace`), so the first line
    // is not indented twice. A frequent model mistake, seen with the real model.
    const at = oldContent.indexOf(find);
    const lineStart = oldContent.lastIndexOf("\n", at - 1) + 1;
    const prefix = oldContent.slice(lineStart, at);
    if (prefix && /^[ \t]+$/.test(prefix) && /^[ \t]/.test(replace)) find = prefix + find;
    newContent = oldContent.replace(find, () => replace);
  } else {
    const c = reportOnly ? args.content : args.new_content;
    if (typeof c !== "string") throw new PolicyError("bad_args", reportOnly ? "content is required." : "find/replace or new_content is required.");
    newContent = c;
  }
  if (Buffer.byteLength(newContent, "utf8") > LIMITS.maxWriteBytes) throw new PolicyError("too_large", "Content to write is too large.");
  if (oldContent === newContent) throw new PolicyError("no_change", "The proposed change does not change the file.");
  const old_sha256 = oldContent === null ? null : sha256(oldContent);
  return {
    kind: "write_file", path: rel, new_content: newContent, old_sha256,
    diff: unifiedDiff(oldContent ?? "", newContent, rel),
    op_sha256: sha256(JSON.stringify([rel, old_sha256, sha256(newContent)])),
    reason: typeof args.reason === "string" ? args.reason.slice(0, 500) : null,
  };
}

// Apply exactly the operation that was approved. Refuses if the file changed meanwhile.
export function applyWrite(root, approval) {
  const { full, rel } = resolveInside(root, approval.path, { forWrite: true });
  const expectOp = sha256(JSON.stringify([approval.path, approval.old_sha256, sha256(approval.new_content)]));
  if (expectOp !== approval.op_sha256 || rel !== approval.path) throw new PolicyError("tampered", "Approved operation record does not match.");
  const exists = fs.existsSync(full);
  const current = exists ? sha256(fs.readFileSync(full, "utf8")) : null;
  if (current !== approval.old_sha256) throw new PolicyError("stale", "File changed after the diff was prepared; approval is void.");
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, approval.new_content, "utf8");
  return { path: rel, bytes: Buffer.byteLength(approval.new_content, "utf8") };
}

export function copyWorkspace(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  fs.cpSync(src, dst, {
    recursive: true,
    filter: (p) => {
      const b = path.basename(p);
      if (SKIP_DIRS.has(b)) return false;
      const st = fs.lstatSync(p);
      return !st.isSymbolicLink(); // never copy links into the sandbox
    },
  });
}

export { checkRelPath };
