import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.js";
import { Agent } from "../src/agent.js";
import { createModel } from "../src/model.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WORKSPACES = path.join(ROOT, "demo-workspaces");

export function tmpDir(prefix = "lp-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Agent wired to the scripted TEST adapter. `script` is consumed across the whole agent.
export function makeAgent(script, { workspacesDir = WORKSPACES } = {}) {
  const dataDir = tmpDir();
  const db = openDb(path.join(dataDir, "t.db"));
  const model = createModel("scripted", { script });
  const agent = new Agent({ db, modelFactory: () => model, dataDir, workspacesDir });
  return { agent, db, dataDir };
}

export const J = (o) => JSON.stringify(o);
export const plan = (steps = [{ id: "S1", goal: "inspect", tool: "list_files", risk: "read", success: "files listed" }]) =>
  J({ plan: steps, success_criteria: "tests pass", assumptions: [] });
export const act = (tool, args = {}, thought = "next") => J({ thought, tool, args });
