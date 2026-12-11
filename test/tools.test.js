import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as T from "../src/tools.js";
import { unifiedDiff } from "../src/diff.js";
import { extractJson } from "../src/model.js";
import { tmpDir, WORKSPACES } from "./helpers.js";

function copy(name) {
  const d = tmpDir("lp-run-");
  T.copyWorkspace(path.join(WORKSPACES, name), d);
  return d;
}

test("unified diff shows the changed line", () => {
  const d = unifiedDiff("a\nb\nc\n", "a\nB\nc\n", "f.txt");
  assert.match(d, /^--- a\/f.txt/);
  assert.match(d, /\n-b\n\+B\n/);
  assert.equal(unifiedDiff("same\n", "same\n", "f"), "");
});

test("extractJson tolerates fences, chatter and <think> blocks", () => {
  assert.deepEqual(extractJson('<think>hmm {"x":0}</think>Sure!\n```json\n{"tool":"finish","args":{"a":"}"}}\n```'), { tool: "finish", args: { a: "}" } });
  assert.throws(() => extractJson("no json here"));
});

test("csv_summary computes real numbers (grouped)", () => {
  const d = copy("sales-csv");
  const r = T.csvSummary(d, { path: "data/sales.csv", group_by: "region", value: "amount" });
  assert.equal(r.rows, 48);
  const amount = r.columns.find((c) => c.name === "amount");
  assert.equal(amount.type, "number");
  assert.equal(amount.missing, 2);
  // Cross-check the grouped total against an independent sum
  const rows = T.parseCsv(fs.readFileSync(path.join(d, "data/sales.csv"), "utf8")).slice(1);
  const expected = Math.round(rows.reduce((s, x) => s + (x[5] ? Number(x[5]) : 0), 0) * 100) / 100;
  const groupedTotal = Math.round(r.grouped.groups.reduce((s, g) => s + g.sum, 0) * 100) / 100;
  assert.equal(groupedTotal, expected);
  assert.equal(amount.sum, expected);
});

test("run_tests runs the configured command and reports real failure", async () => {
  const d = copy("pycalc");
  const r = await T.runTests(d);
  assert.equal(r.passed, false);
  assert.equal(r.tests_total, 6);
  assert.equal(r.tests_failed, 2);
  assert.notEqual(r.exit_code, 0);
});

test("run_tests enforces the timeout", async () => {
  const d = tmpDir("lp-slow-");
  fs.writeFileSync(path.join(d, "localpilot.json"), JSON.stringify({ test_command: ["{node}", "-e", "setTimeout(()=>{}, 60000)"] }));
  const r = await T.runTests(d, {}, { timeoutMs: 500 });
  assert.equal(r.timed_out, true);
  assert.equal(r.passed, false);
  assert.ok(r.duration_ms < 5000);
});

test("run_tests caps output and does not leak API tokens to the child", async () => {
  const d = tmpDir("lp-env-");
  fs.writeFileSync(path.join(d, "localpilot.json"), JSON.stringify({ test_command: ["{node}", "-e", "console.log('TOKEN=' + (process.env.CF_API_TOKEN||'none')); console.log('x'.repeat(200000))"] }));
  process.env.CF_API_TOKEN = "super-secret-token";
  const r = await T.runTests(d);
  delete process.env.CF_API_TOKEN;
  assert.match(r.output, /TOKEN=none/);
  assert.equal(r.output_truncated, true);
  assert.ok(r.output.length <= 64 * 1024);
});

test("prepareWrite requires an exact single match and builds a diff", () => {
  const d = copy("pycalc");
  assert.throws(() => T.prepareWrite(d, { path: "stats.py", find: "values", replace: "x" }), /exactly once/);
  const w = T.prepareWrite(d, { path: "stats.py", find: "ordered[mid] + ordered[mid + 1]", replace: "ordered[mid - 1] + ordered[mid]", reason: "fix" });
  assert.match(w.diff, /-    return \(ordered\[mid\] \+ ordered\[mid \+ 1\]\) \/ 2/);
  // Nothing written yet
  assert.match(fs.readFileSync(path.join(d, "stats.py"), "utf8"), /ordered\[mid \+ 1\]/);
  T.applyWrite(d, w);
  assert.match(fs.readFileSync(path.join(d, "stats.py"), "utf8"), /ordered\[mid - 1\] \+ ordered\[mid\]/);
});

test("applyWrite refuses a stale or tampered approval", () => {
  const d = copy("pycalc");
  const w = T.prepareWrite(d, { path: "README.md", new_content: "new\n" });
  fs.appendFileSync(path.join(d, "README.md"), "edited by someone else\n");
  assert.throws(() => T.applyWrite(d, w), (e) => e.code === "stale");
  const w2 = T.prepareWrite(d, { path: "README.md", new_content: "new\n" });
  assert.throws(() => T.applyWrite(d, { ...w2, new_content: "something else\n" }), (e) => e.code === "tampered");
});

test("copyWorkspace leaves the original untouched", () => {
  const d = copy("pycalc");
  fs.writeFileSync(path.join(d, "stats.py"), "changed");
  assert.match(fs.readFileSync(path.join(WORKSPACES, "pycalc", "stats.py"), "utf8"), /def median/);
});

test("prepareWrite tolerates JSON-escaped find text (literal \\n) but still needs one exact match", () => {
  const d = copy("pycalc");
  const w = T.prepareWrite(d, { path: "stats.py", find: "if len(ordered) % 2 == 1:\\n        return ordered[mid]", replace: "if len(ordered) % 2:\\n        return ordered[mid]" });
  assert.match(w.diff, /\+    if len\(ordered\) % 2:/);
  assert.ok(!w.new_content.includes("\\n"), "no literal backslash-n written");
  assert.throws(() => T.prepareWrite(d, { path: "stats.py", find: "raise ValueError(\\n" }), /exactly once/);
});

test("prepareWrite does not double-indent when find omits the leading spaces but replace includes them", () => {
  const d = copy("pycalc");
  const w = T.prepareWrite(d, { path: "stats.py", find: 'raise ValueError("median() of empty list")', replace: '        raise ValueError("median() needs at least one value")' });
  assert.match(w.new_content, /\n        raise ValueError\("median\(\) needs at least one value"\)\n/);
  assert.doesNotMatch(w.new_content, /\n            raise ValueError\("median\(\) needs/);
});
