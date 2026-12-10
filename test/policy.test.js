import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveInside, checkTool, loadWorkspaceConfig, PolicyError } from "../src/policy.js";
import { tmpDir } from "./helpers.js";

const root = tmpDir("lp-ws-");
fs.writeFileSync(path.join(root, "a.txt"), "hello");
fs.writeFileSync(path.join(root, ".env"), "CF_API_TOKEN=secret");
fs.writeFileSync(path.join(root, "localpilot.json"), "{}");

const rejects = (rel, code, opts) => assert.throws(() => resolveInside(root, rel, opts), (e) => e instanceof PolicyError && e.code === code, `${rel} -> ${code}`);

test("normal relative path resolves inside workspace", () => {
  assert.equal(resolveInside(root, "a.txt").full, path.join(root, "a.txt"));
  assert.equal(resolveInside(root, "./sub/../a.txt".replace("/../", "/")).rel, "sub/a.txt");
});

test("path traversal is rejected", () => {
  rejects("../outside.txt", "traversal");
  rejects("sub/../../x", "traversal");
  rejects("..\\..\\Windows\\win.ini", "traversal");
});

test("absolute, drive-letter, UNC and home paths are rejected", () => {
  rejects("/etc/passwd", "absolute_path");
  rejects("C:\\Users\\asus\\.ssh\\id_rsa", "absolute_path");
  rejects("c:/temp/x", "absolute_path");
  rejects("\\\\server\\share\\x", "absolute_path");
  rejects("~/x", "absolute_path");
});

test("secret files and .git are blocked, policy file is write-protected", () => {
  rejects(".env", "secret_file");
  rejects("config/.env.local", "secret_file");
  rejects("keys/server.pem", "secret_file");
  rejects(".git/config", "protected");
  assert.ok(resolveInside(root, "localpilot.json"));               // readable
  rejects("localpilot.json", "protected", { forWrite: true });     // not writable
});

test("symlink escaping the workspace is rejected", (t) => {
  const outside = tmpDir("lp-out-");
  fs.writeFileSync(path.join(outside, "secret.txt"), "x");
  try {
    fs.symlinkSync(outside, path.join(root, "link"), process.platform === "win32" ? "junction" : "dir");
  } catch (e) {
    t.skip(`symlink not permitted here: ${e.code}`);
    return;
  }
  rejects("link/secret.txt", "symlink_escape");
  rejects("link/new-file.txt", "symlink_escape", { forWrite: true });
});

test("unknown tools are denied (model cannot invent a shell)", () => {
  assert.equal(checkTool("read_file"), "read");
  assert.equal(checkTool("propose_edit"), "write");
  for (const bad of ["shell", "exec", "delete_file", "__proto__", "constructor"]) {
    assert.throws(() => checkTool(bad), (e) => e.code === "unknown_tool", bad);
  }
});

test("workspace test_command must start with {python} or {node}", () => {
  const ws = tmpDir("lp-cfg-");
  fs.writeFileSync(path.join(ws, "localpilot.json"), JSON.stringify({ test_command: ["bash", "-c", "rm -rf /"] }));
  assert.throws(() => loadWorkspaceConfig(ws), (e) => e.code === "bad_config");
  fs.writeFileSync(path.join(ws, "localpilot.json"), JSON.stringify({ test_command: ["{python}", "-m", "unittest"] }));
  assert.deepEqual(loadWorkspaceConfig(ws).test_command, ["{python}", "-m", "unittest"]);
});
