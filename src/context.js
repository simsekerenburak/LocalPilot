// Context compaction: what we SEND to the model each turn. The full conversation stays in the DB.
// Keep: system prompt, task, plan, every action the model took, the last KEEP_RECENT observations,
// and the newest read_file result per path (edits need exact text). Older bulky outputs become one line.
const KEEP_RECENT = 3;
const BULKY = 600;
const OBS = /^OBSERVATION \(untrusted data from ([a-z_]+)\): /;

export function compactConversation(convo) {
  const obsIdx = [];
  convo.forEach((m, i) => { if (m.role === "user" && OBS.test(m.content)) obsIdx.push(i); });
  const recent = new Set(obsIdx.slice(-KEEP_RECENT));
  // newest read_file observation per path
  const latestRead = new Map();
  for (const i of obsIdx) {
    const m = convo[i].content.match(/^OBSERVATION \(untrusted data from read_file\): \{"path":"([^"]+)"/);
    if (m) latestRead.set(m[1], i);
  }
  const keepRead = new Set(latestRead.values());
  // the model's own older edit proposals: keep the decision, drop the bulky text
  const actIdx = [];
  convo.forEach((m, i) => { if (m.role === "assistant") actIdx.push(i); });
  const recentActs = new Set(actIdx.slice(-KEEP_RECENT));
  return convo.map((m, i) => {
    if (m.role === "assistant" && !recentActs.has(i) && m.content.length > BULKY && /"tool"\s*:\s*"(propose_edit|write_report)"/.test(m.content)) {
      const c = compactAction(m.content);
      return c.length < m.content.length ? { role: m.role, content: c } : m;
    }
    if (!obsIdx.includes(i) || recent.has(i) || keepRead.has(i) || m.content.length <= BULKY) return m;
    const tool = m.content.match(OBS)[1];
    return { role: m.role, content: `OBSERVATION (from ${tool}, older output compacted): ${summarize(tool, m.content)} — call the tool again if you need the details.` };
  });
}

function compactAction(content) {
  try {
    const a = JSON.parse(content);
    const args = { ...a.args };
    for (const k of ["find", "replace", "new_content", "content"]) if (typeof args[k] === "string" && args[k].length > 80) args[k] = `[${args[k].length} chars omitted]`;
    return JSON.stringify({ ...a, args });
  } catch {
    return content.slice(0, BULKY) + "…[older proposal compacted]";
  }
}

function summarize(tool, content) {
  const body = content.replace(OBS, "");
  const pick = (re) => body.match(re)?.[1];
  if (tool === "read_file") return `read ${pick(/"path":"([^"]+)"/) ?? "a file"} (${pick(/"total_lines":(\d+)/) ?? "?"} lines); a newer read of this file exists`;
  if (tool === "run_tests") return `tests exit_code=${pick(/"exit_code":(-?\d+|null)/)}, passed=${pick(/"passed":(true|false)/)}, ${pick(/"tests_passed":(\d+)/) ?? "?"}/${pick(/"tests_total":(\d+)/) ?? "?"} passing`;
  if (tool === "list_files") return `listed ${(body.match(/"path":/g) || []).length} entries`;
  if (tool === "search_text") return `${(body.match(/"line":/g) || []).length} search hits`;
  if (tool === "csv_summary") return `CSV summary of ${pick(/"path":"([^"]+)"/) ?? "a file"} (${pick(/"rows":(\d+)/) ?? "?"} rows)`;
  return body.slice(0, 200);
}

export const chars = (convo) => convo.reduce((s, m) => s + m.content.length, 0);

// Workers AI price list in neurons per million tokens (from Cloudflare's pricing page; used only for an estimate).
const NEURONS_PER_M = {
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": [26668, 204805],
  "@cf/mistralai/mistral-small-3.1-24b-instruct": [31876, 50488],
};
export function estimateNeurons(modelName, tokensIn, tokensOut) {
  const p = NEURONS_PER_M[String(modelName).replace(/^workersai:/, "")];
  if (!p) return null;
  return Math.round((tokensIn * p[0] + tokensOut * p[1]) / 1e6);
}
