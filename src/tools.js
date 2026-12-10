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
  { name: "list_files", args: '{"path": "." }', desc: "Çalışma alanındaki dosyaları listeler (alt klasörler dahil)." },
  { name: "read_file", args: '{"path": "src/x.py"}', desc: "Bir metin dosyasını okur." },
  { name: "search_text", args: '{"query": "def median", "path": "."}', desc: "Dosyalarda metin arar (büyük/küçük harf duyarsız)." },
  { name: "csv_summary", args: '{"path": "data/sales.csv", "group_by": "region", "value": "amount"}', desc: "CSV'yi hesaplar: satır sayısı, sütun istatistikleri; group_by+value verilirse gruplu toplam. Sayıları SEN hesaplama, bu aracı kullan." },
  { name: "run_tests", args: "{}", desc: "Çalışma alanında tanımlı test komutunu çalıştırır ve gerçek çıktıyı döndürür." },
  { name: "propose_edit", args: '{"path": "src/x.py", "find": "eski metin (dosyada tam bir kez geçmeli)", "replace": "yeni metin", "reason": "neden"}', desc: "Dosya değişikliği ÖNERİR. Diff kullanıcıya gösterilir, onay gelmeden dosya değişmez. Alternatif: find/replace yerine \"new_content\" ile tüm dosya." },
  { name: "write_report", args: '{"path": "reports/summary.md", "content": "# ...", "reason": "neden"}', desc: "Yeni bir Markdown rapor dosyası ÖNERİR (onay gerekir). Yol .md ile bitmeli." },
  { name: "finish", args: '{"summary": "ne yapıldı", "success": true}', desc: "Görevi bitirir. success yalnızca başarı koşulu gerçek araç çıktısıyla doğrulandıysa true olmalı." },
];

export function listFiles(root, args = {}) {
  const { full, rel } = resolveInside(root, args.path ?? ".");
  if (!fs.existsSync(full)) throw new PolicyError("not_found", `Bulunamadı: ${rel}`);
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
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new PolicyError("not_found", `Dosya yok: ${rel}`);
  const size = fs.statSync(full).size;
  if (size > LIMITS.maxReadBytes) throw new PolicyError("too_large", `Dosya çok büyük (${size} bayt).`);
  const content = fs.readFileSync(full, "utf8");
  return { path: rel, total_lines: content.split("\n").length, content };
}

export function searchText(root, args = {}) {
  const q = String(args.query ?? "").toLowerCase();
  if (!q) throw new PolicyError("bad_args", "query boş olamaz.");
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
  if (rows.length < 1) throw new PolicyError("bad_csv", "CSV boş.");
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
    if (gi < 0) throw new PolicyError("bad_args", `Sütun yok: ${args.group_by}`);
    if (args.value && vi < 0) throw new PolicyError("bad_args", `Sütun yok: ${args.value}`);
    const g = {};
    for (const r of good) {
      const k = r[gi].trim() || "(boş)";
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
  if (!cfg.test_command) throw new PolicyError("no_tests", "Bu çalışma alanında test komutu tanımlı değil (localpilot.json).");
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
    child.on("error", (e) => done(null, e.code === "ENOENT" ? `Komut bulunamadı: ${exe} (LP_PYTHON ayarını kontrol et)` : e.message));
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
  if (reportOnly && !rel.toLowerCase().endsWith(".md")) throw new PolicyError("bad_args", "Rapor yolu .md ile bitmeli.");
  const exists = fs.existsSync(full);
  if (exists && !fs.statSync(full).isFile()) throw new PolicyError("bad_args", `Bir klasörün üzerine yazılamaz: ${rel}`);
  const oldContent = exists ? fs.readFileSync(full, "utf8") : null;
  let newContent;
  if (typeof args.find === "string" && !reportOnly) {
    if (oldContent === null) throw new PolicyError("not_found", `find/replace için dosya mevcut olmalı: ${rel}`);
    if (!args.find) throw new PolicyError("bad_args", "find boş olamaz.");
    const count = oldContent.split(args.find).length - 1;
    if (count !== 1) throw new PolicyError("bad_args", `find metni dosyada tam 1 kez geçmeli, ${count} kez geçiyor. Önce read_file ile dosyayı oku ve birebir kopyala.`);
    newContent = oldContent.replace(args.find, () => String(args.replace ?? ""));
  } else {
    const c = reportOnly ? args.content : args.new_content;
    if (typeof c !== "string") throw new PolicyError("bad_args", reportOnly ? "content gerekli." : "find/replace veya new_content gerekli.");
    newContent = c;
  }
  if (Buffer.byteLength(newContent, "utf8") > LIMITS.maxWriteBytes) throw new PolicyError("too_large", "Yazılacak içerik çok büyük.");
  if (oldContent === newContent) throw new PolicyError("no_change", "Önerilen değişiklik dosyayı değiştirmiyor.");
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
  if (expectOp !== approval.op_sha256 || rel !== approval.path) throw new PolicyError("tampered", "Onaylanan işlem kaydı tutarsız.");
  const exists = fs.existsSync(full);
  const current = exists ? sha256(fs.readFileSync(full, "utf8")) : null;
  if (current !== approval.old_sha256) throw new PolicyError("stale", "Dosya, diff hazırlandıktan sonra değişmiş; onay geçersiz.");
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
