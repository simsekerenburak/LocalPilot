// Minimal unified diff (LCS on lines). Good enough for files of a few thousand lines.
export function unifiedDiff(oldText, newText, fileName = "file", context = 3) {
  const a = splitLines(oldText ?? "");
  const b = splitLines(newText ?? "");
  const ops = diffLines(a, b);
  if (!ops.some((o) => o.t !== " ")) return "";
  const out = [`--- a/${fileName}`, `+++ b/${fileName}`];
  // Group into hunks
  let i = 0;
  while (i < ops.length) {
    while (i < ops.length && ops[i].t === " ") i++;
    if (i >= ops.length) break;
    let start = Math.max(0, i - context);
    let end = i;
    // extend hunk while changes are within 2*context of each other
    while (end < ops.length) {
      if (ops[end].t !== " ") { end++; continue; }
      let j = end;
      while (j < ops.length && ops[j].t === " ") j++;
      if (j < ops.length && j - end <= context * 2) { end = j; continue; }
      end = Math.min(ops.length, end + context);
      break;
    }
    const hunk = ops.slice(start, end);
    const aStart = hunk.find((o) => o.a !== null)?.a ?? 0;
    const bStart = hunk.find((o) => o.b !== null)?.b ?? 0;
    const aLen = hunk.filter((o) => o.t !== "+").length;
    const bLen = hunk.filter((o) => o.t !== "-").length;
    out.push(`@@ -${aLen ? aStart + 1 : aStart},${aLen} +${bLen ? bStart + 1 : bStart},${bLen} @@`);
    for (const o of hunk) out.push(o.t + o.line);
    i = end;
  }
  return out.join("\n") + "\n";
}

function splitLines(s) {
  if (s === "") return [];
  const lines = s.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function diffLines(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4_000_000) {
    // Too big for LCS table: show as full replacement.
    return [...a.map((line, i) => ({ t: "-", line, a: i, b: null })), ...b.map((line, j) => ({ t: "+", line, a: null, b: j }))];
  }
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: " ", line: a[i], a: i, b: j }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) { ops.push({ t: "-", line: a[i], a: i, b: null }); i++; }
    else { ops.push({ t: "+", line: b[j], a: null, b: j }); j++; }
  }
  while (i < n) { ops.push({ t: "-", line: a[i], a: i, b: null }); i++; }
  while (j < m) { ops.push({ t: "+", line: b[j], a: null, b: j }); j++; }
  return ops;
}
