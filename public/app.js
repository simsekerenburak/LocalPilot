// LocalPilot UI — no framework, no build step.
import { STRINGS, initialLang } from "/i18n.js";
import { ic, TOOL_ICON, WS_ICON } from "/icons.js";

const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let lang = initialLang();
let S = STRINGS[lang];
const statusPill = (s) => `<span class="status st-${s}">${S.st[s] || s}</span>`;
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(lang === "tr" ? "tr-TR" : "en-GB") : "-");

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 3500);
}
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

// ---------- chrome: theme, language, nav ----------
try { const th = localStorage.getItem("lp-theme"); if (th) document.documentElement.dataset.theme = th; } catch { /* ignore */ }
$("#themeBtn").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next; store("lp-theme", next);
};
$("#langBtn").onclick = () => { lang = lang === "tr" ? "en" : "tr"; S = STRINGS[lang]; store("lp-lang", lang); applyChrome(); render(); };
function applyChrome() {
  document.documentElement.lang = lang;
  $("#tagline").textContent = S.tagline;
  document.querySelectorAll("[data-label]").forEach((el) => (el.textContent = S[el.dataset.label]));
  document.querySelectorAll("i[data-ic]").forEach((el) => (el.outerHTML = ic(el.dataset.ic, 18)));
  $("#themeBtn").textContent = S.theme;
  $("#langBtn").textContent = S.lang;
  refreshHealth();
}

// ---------- live events ----------
let health = null;
let liveOk = false;
function connectEvents() {
  const es = new EventSource("/api/events");
  es.onopen = () => { liveOk = true; setLive(); };
  es.onerror = () => { liveOk = false; setLive(); };
  es.onmessage = () => { refreshBadge(); scheduleRender(); };
}
function setLive() { const c = $("#liveChip"); c.textContent = liveOk ? S.liveOpen : S.liveRetry; c.className = "chip " + (liveOk ? "ok" : "warn"); }
let renderTimer = null;
function scheduleRender() {
  const a = document.activeElement; // don't wipe what the user is typing
  if (a && ["TEXTAREA", "SELECT", "INPUT"].includes(a.tagName)) return;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 150);
}
async function refreshBadge() {
  const list = await api("/api/approvals").catch(() => []);
  const b = $("#approvalBadge"); b.textContent = list.length; b.hidden = !list.length;
}
async function refreshHealth() {
  health = await api("/api/health").catch(() => null);
  const chip = $("#modelChip");
  setLive();
  if (!health) { chip.textContent = S.noServer; chip.className = "chip bad"; return; }
  chip.textContent = `model: ${health.model}`;
  chip.className = "chip " + (!health.real_model ? "warn" : health.model_configured ? "ok" : "bad");
}
function modelBanner() {
  if (!health) return "";
  if (health.public) return `<div class="banner public">${S.bannerPublic(health.public)}</div>` + (health.model_configured ? "" : `<div class="banner">${S.bannerNoProxy}</div>`);
  if (!health.real_model) return `<div class="banner test">${S.bannerTest}</div>`;
  if (!health.model_configured) return `<div class="banner">${S.bannerNoKey}</div>`;
  return "";
}

// ---------- routing ----------
const route = () => { const [, page = "dashboard", id] = location.hash.split("/"); return { page, id }; };
window.addEventListener("hashchange", render);
async function render() {
  const r = route();
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === r.page));
  try {
    if (r.page === "tasks") await renderTasks(r.id);
    else if (r.page === "approvals") await renderApprovals();
    else if (r.page === "history") await renderHistory(r.id);
    else if (r.page === "settings") await renderSettings();
    else await renderDashboard();
  } catch (e) {
    app.innerHTML = `<div class="banner">${esc(e.message)}</div>`;
  }
}

// ---------- dashboard ----------
const draft = { workspace: null, prompt: "" };
async function renderDashboard() {
  const [tasks, ws, stats] = await Promise.all([api("/api/tasks"), api("/api/workspaces"), api("/api/stats")]);
  const n = (...k) => k.reduce((s, x) => s + (stats[x] || 0), 0);
  if (!ws.some((w) => w.id === draft.workspace)) draft.workspace = ws[0]?.id;
  const active = tasks.filter((t) => ["queued", "planning", "running", "awaiting_approval"].includes(t.status));
  app.innerHTML = `
    ${modelBanner()}
    <section class="hero">
      <div class="hero-text"><h1>${S.dashTitle}</h1><p>${S.heroSub}</p></div>
      <ol class="flow" aria-label="${esc(S.heroSub)}">
        ${[["plan", ""], ["read", ""], ["diff", ""], ["approve", "you"], ["test", ""], ["verify", "end"]].map(([k, cls], i) =>
          `<li class="node ${cls}"><span class="disc">${ic(k, 22)}</span><span class="lbl">${S.flow[i]}</span></li>`).join("")}
      </ol>
    </section>
    <div class="launch">
      <div class="card">
        <h2>${S.newTask}</h2>
        <div class="ws-grid" role="group" aria-label="${esc(S.workspace)}">
          ${ws.map((w) => `<button class="ws" data-ws="${esc(w.id)}" aria-pressed="${w.id === draft.workspace}">
            <span class="wsic">${ic(WS_ICON[w.id] || "code", 20)}</span><b>${esc(w.name)}</b><span>${esc(w.description)}</span>${w.has_tests ? `<em class="tag">${S.hasTests}</em>` : ""}</button>`).join("")}
        </div>
        <select id="ws" hidden>${ws.map((w) => `<option value="${esc(w.id)}" ${w.id === draft.workspace ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select>
        <textarea id="prompt" placeholder="${esc(S.promptPh)}" aria-label="${esc(S.promptPh)}">${esc(draft.prompt)}</textarea>
        <div class="composer-foot">
          <button id="ex" class="ghost">${S.exampleBtn}</button>
          <button class="primary" id="go">${S.start}</button>
        </div>
        <p class="note">${S.sandboxNote}</p>
      </div>
      <div>
        <div class="gauges">
          <div class="gauge amber"><b>${n("awaiting_approval")}</b><span>${S.awaiting}</span></div>
          <div class="gauge clear"><b>${n("succeeded")}</b><span>${S.succeeded}</span></div>
          <div class="gauge"><b>${n("failed", "cancelled")}</b><span>${S.failedCancelled}</span></div>
          <div class="gauge stop"><b>${stats.blocked || 0}</b><span>${S.blocked}</span></div>
        </div>
        <div class="guards"><h2>${S.guardsTitle}</h2>${S.guards.map(([k, t]) => `<div class="guard">${ic(k, 18)}<span>${t}</span></div>`).join("")}</div>
      </div>
    </div>
    ${active.length ? `<h2>${S.activeTasks}</h2><div class="card list">${active.map((t) => taskItem(t)).join("")}</div>` : ""}
    <h2>${S.recent}</h2>
    <div class="card list">${tasks.slice(0, 8).map((t) => taskItem(t)).join("") || `<p class="muted" style="margin:6px 10px">${S.noTasks}</p>`}</div>`;
  const wsSel = $("#ws");
  const pick = (id) => {
    draft.workspace = wsSel.value = id;
    document.querySelectorAll("[data-ws]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ws === id)));
  };
  document.querySelectorAll("[data-ws]").forEach((b) => (b.onclick = () => pick(b.dataset.ws)));
  wsSel.onchange = () => pick(wsSel.value);
  $("#prompt").oninput = (e) => (draft.prompt = e.target.value);
  $("#ex").onclick = () => { $("#prompt").value = draft.prompt = S.examples[wsSel.value] || ""; };
  $("#go").onclick = async () => {
    const prompt = $("#prompt").value.trim();
    if (!prompt) { $("#prompt").value = draft.prompt = S.examples[wsSel.value] || ""; $("#prompt").focus(); return; }
    $("#go").disabled = true;
    try {
      const { id } = await api("/api/tasks", { method: "POST", body: { prompt, workspace: wsSel.value } });
      draft.prompt = "";
      location.hash = `#/tasks/${id}`;
    } catch (e) { toast(e.message); $("#go").disabled = false; }
  };
  bindTaskItems();
}
const taskItem = (t, selId) => `<div class="item ${t.id === selId ? "sel" : ""}" data-task="${t.id}" tabindex="0" role="link">
  <div><div class="t">${esc(t.title)}</div><div class="w">#${t.id} · ${esc(t.workspace)}</div></div>${statusPill(t.status)}</div>`;
function bindTaskItems() {
  document.querySelectorAll("[data-task]").forEach((el) => {
    el.onclick = () => (location.hash = `#/tasks/${el.dataset.task}`);
    el.onkeydown = (e) => { if (e.key === "Enter") el.onclick(); };
  });
}

// ---------- task detail (chat) ----------
async function renderTasks(id) {
  const tasks = await api("/api/tasks");
  id = id ? +id : tasks[0]?.id;
  const detail = id ? await api(`/api/tasks/${id}`).catch(() => null) : null;
  const scroll = document.scrollingElement?.scrollTop ?? 0;
  const mainScroll = app.scrollTop;
  app.innerHTML = `
    <h1>${S.tasks}</h1>${modelBanner()}
    <div class="split">
      <div class="card list">${tasks.map((t) => taskItem(t, id)).join("") || `<span class="muted">${S.noTasksStart}</span>`}</div>
      <div id="taskPane">${detail ? taskDetail(detail) : `<div class="card muted">${S.pickTask}</div>`}</div>
    </div>`;
  app.scrollTop = mainScroll;
  if (document.scrollingElement) document.scrollingElement.scrollTop = scroll;
  bindTaskItems();
  bindApprovalButtons();
  const cancel = $("#cancelBtn");
  if (cancel) cancel.onclick = async () => {
    if (!cancel.dataset.armed) { cancel.dataset.armed = "1"; cancel.textContent = S.cancelConfirm; setTimeout(() => { delete cancel.dataset.armed; cancel.textContent = S.cancel; }, 4000); return; }
    await api(`/api/tasks/${id}/cancel`, { method: "POST" }).catch((e) => toast(e.message));
  };
}

const WP_ICON = { pass: "verify", fail: "test", blocked: "stop", ok: "approve", rej: "approve", swap: "swap" };
function wpClass(m) {
  const c = m.content;
  if (m.role === "user") return "user";
  if (m.role === "agent") return "agent";
  if (c.startsWith("⛔")) return "system blocked";
  if (/^(Tests|Testler): (PASSED|GEÇTİ)/.test(c)) return "system pass";
  if (/^(Tests|Testler): /.test(c)) return "system fail";
  if (c.startsWith("✔")) return "system ok";
  if (c.startsWith("✖") || c.startsWith("↻")) return "system rej";
  if (c.startsWith("⇄")) return "system swap";
  return "system";
}

// The loud element: one segmented strip per test run (green = passed, red = failed).
function testRuns(steps) {
  const runs = steps.filter((s) => s.tool === "run_tests" && s.result && s.result.tests_total != null);
  if (!runs.length) return "";
  const strip = (r, last) => {
    const t = r.result, total = Math.min(t.tests_total, 40);
    const segs = Array.from({ length: total }, (_, k) => `<i class="${k < t.tests_passed ? "p" : ""}"></i>`).join("");
    return `<div class="run ${last ? "last" : ""}" title="${S.step} ${r.seq}"><div class="segs">${segs}</div><small>${t.tests_passed}/${t.tests_total} ${t.passed ? S.passedLow : S.failedLow}</small></div>`;
  };
  return `<div class="runs" aria-label="${esc(S.testResults)}">${runs.map((r, k) => (k ? `<span class="arrow" aria-hidden="true">→</span>` : "") + strip(r, k === runs.length - 1)).join("")}</div>`;
}

// Plan steps light up as the agent works: done, the one it is on now, still to do.
function planProgress(plan, steps, task) {
  const ids = plan.plan.map((p) => p.id);
  const live = ["queued", "planning", "running", "awaiting_approval"].includes(task.status);
  const tagged = steps.filter((s) => s.plan_step && ids.includes(s.plan_step));
  const current = tagged.length ? tagged[tagged.length - 1].plan_step : null;
  const curIdx = ids.indexOf(current);
  return plan.plan.map((p, i) => {
    const mine = tagged.filter((s) => s.plan_step === p.id);
    let state = "todo";
    if (live && p.id === current) state = task.status === "awaiting_approval" ? "waiting" : "active";
    else if (mine.length && (i < curIdx || !live) && mine.some((s) => s.status === "ok")) state = "done";
    else if (mine.length) state = "tried";
    else if (i < curIdx) state = "skipped";
    return { ...p, state, calls: mine.length };
  });
}

function planRoute(plan, steps, task) {
  const prog = planProgress(plan, steps, task);
  const done = prog.filter((p) => p.state === "done").length;
  return `<ol class="planroute" aria-label="${esc(S.planProgress(done, prog.length))}">${prog.map((p) => `
    <li class="r-${esc(p.risk)} st-${p.state}" title="${esc(`${p.id} · ${S.planState[p.state]}${p.calls ? ` · ${S.toolCalls(p.calls)}` : ""}\n${p.goal}`)}">
      ${p.state === "done" ? ic("verify", 15) : ic(TOOL_ICON[p.tool] || "plan", 15)}<span>${esc(p.goal)}</span>${p.state === "active" || p.state === "waiting" ? `<em>${esc(S.planState[p.state])}</em>` : ""}
    </li>`).join("")}</ol>`;
}

function taskDetail({ task, messages, steps, approvals, artifacts }) {
  const live = ["queued", "planning", "running", "awaiting_approval"].includes(task.status);
  const plan = task.plan;
  const tests = steps.filter((s) => s.tool === "run_tests" && s.result);
  const pending = approvals.filter((a) => a.status === "pending");
  const decided = approvals.filter((a) => a.status !== "pending");
  return `
    <div class="card taskhead">
      <div class="row between" style="align-items:flex-start">
        <h2>${esc(task.prompt.split("\n")[0])}</h2>
        <div class="row">${statusPill(task.status)}${live ? `<button class="bad" id="cancelBtn">${S.cancel}</button>` : ""}</div>
      </div>
      <div class="meta"><span>${S.workspace}: <code>${esc(task.workspace)}</code></span><span>${S.model}: <code>${esc(task.model.replace(/^workersai:@cf\//, ""))}</code></span><span>${S.calls(task)}</span>${task.tokens_in ? `<span title="${esc(S.usageTip)}">${S.usage(task)}</span>` : ""}<span>${fmtTime(task.created_at)}</span></div>
      ${task.error ? `<div class="banner" style="margin:12px 0 0">${esc(task.error)}</div>` : ""}
      ${plan ? planRoute(plan, steps, task) : ""}
      ${testRuns(steps)}
    </div>
    ${pending.map(approvalCard).join("")}
    <div class="card">
      <h2>${S.chat}</h2>
      <div class="route">
        ${messages.filter((m, k) => !(k === 0 && m.role === "user")).map((m) => { const c = wpClass(m); const icn = WP_ICON[c.split(" ")[1]]; return `<div class="wp ${c}${icn ? " has-ic" : ""}">${icn ? `<span class="dot">${ic(icn, 13)}</span>` : ""}<div class="txt">${esc(icn ? m.content.replace(/^[✔✖⛔↻⇄]\s*/u, "") : m.content)}</div></div>`; }).join("")}
        ${live && task.status !== "awaiting_approval" ? `<div class="wp agent live"><div class="txt">${S.st[task.status]}…</div></div>` : ""}
      </div>
    </div>
    ${task.report ? `<details class="card md" ${live ? "" : "open"}><summary>${S.report}</summary>${markdown(task.report)}</details>` : ""}
    ${decided.length ? `<details class="card"><summary>${S.changes} (${decided.length})</summary>${decided.map((a) => `<h3>${esc(a.path)} <span class="muted">— ${esc(a.status)}${a.comment ? `: “${esc(a.comment)}”` : ""}</span></h3>${diffHtml(a.diff)}`).join("")}</details>` : ""}
    ${plan ? `<details class="card"><summary>${S.plan} (${plan.plan.length})</summary>
      <div class="scroll"><table><tr>${S.planHead.map((h) => `<th>${h}</th>`).join("")}</tr>
      ${plan.plan.map((s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.goal)}</td><td><code>${esc(s.tool)}</code></td><td>${esc(s.risk)}</td><td>${esc(s.success)}</td></tr>`).join("")}</table></div>
      <p class="muted" style="margin-bottom:0">${S.overall}: ${esc(plan.success_criteria ?? "-")}</p></details>` : ""}
    ${steps.length ? `<details class="card"><summary>${S.steps} (${steps.length})</summary><div class="scroll"><table><tr>${S.stepsHead.map((h) => `<th>${h}</th>`).join("")}</tr>
      ${steps.map((s) => `<tr class="${s.status === "denied" ? "row-denied" : ""}"><td class="num">${s.seq}</td><td><code>${esc(s.tool)}</code></td><td><code>${esc(JSON.stringify(s.args).slice(0, 120))}</code></td>
        <td class="${s.status === "ok" ? "ok-t" : s.status === "pending" || s.status === "rejected" ? "warn-t" : "bad-t"}">${s.status === "denied" ? "⛔ " : ""}${esc(s.status)}${s.error ? `<br><span class="muted">${esc(s.error)}</span>` : ""}</td><td class="num">${s.duration_ms ?? "-"}</td></tr>`).join("")}</table></div></details>` : ""}
    ${tests.length ? `<details class="card"><summary>${S.testResults} (${tests.length})</summary>
      ${tests.map((s) => `<h3 class="${s.result.passed ? "ok-t" : "bad-t"}">${S.step} ${s.seq}: ${s.result.passed ? S.passed : S.failedT} · exit ${s.result.exit_code}${s.result.tests_total != null ? ` · ${s.result.tests_passed}/${s.result.tests_total}` : ""}${s.result.timed_out ? ` · ${S.timedOut}` : ""}</h3>
        <pre>${esc(s.result.output.slice(-6000))}</pre>`).join("")}</details>` : ""}
    ${artifacts.length ? `<details class="card"><summary>${S.outputs} (${artifacts.length})</summary>${artifacts.map((a) => `<div><a href="#/history/${a.id}">${esc(a.kind)} · ${esc(a.name)}</a> <span class="muted">(${a.size} ${S.chars})</span></div>`).join("")}</details>` : ""}`;
}

function approvalCard(a) {
  return `<div class="strip"><div>
    <div class="row between">
      <div><h2>${S.needApproval}</h2><div class="path">${esc(a.path)}${a.task_title ? ` · <a href="#/tasks/${a.task_id}">${esc(a.task_title)}</a>` : ""}</div></div>
      <div class="row"><button class="bad" data-reject="${a.id}">${S.reject}</button><button class="ok" data-approve="${a.id}">${S.approve}</button></div>
    </div>
    ${a.reason ? `<p class="reason">${S.reason}: ${esc(a.reason)}</p>` : ""}
    ${diffHtml(a.diff)}
    <input class="comment" data-comment-for="${a.id}" placeholder="${esc(S.commentPh)}" maxlength="1000" aria-label="${esc(S.commentPh)}">
    <p class="muted" style="margin:0;font-size:12.5px">${S.approvalNote}</p>
  </div></div>`;
}
function bindApprovalButtons() {
  document.querySelectorAll("[data-approve],[data-reject]").forEach((b) => {
    b.onclick = async () => {
      const approve = !!b.dataset.approve;
      document.querySelectorAll("[data-approve],[data-reject]").forEach((x) => (x.disabled = true));
      try {
        const aid = b.dataset.approve || b.dataset.reject;
        const comment = document.querySelector(`[data-comment-for="${aid}"]`)?.value || "";
        const r = await api(`/api/approvals/${aid}/${approve ? "approve" : "reject"}`, { method: "POST", body: approve ? undefined : { comment } });
        toast(r.applied ? S.toastApplied : r.error ? S.toastNotApplied + r.error : S.toastRejected);
      } catch (e) { toast(e.message); }
      render();
    };
  });
}
function diffHtml(d) {
  if (!d) return "";
  return `<pre class="diff">${d.split("\n").map((l) => {
    const c = l.startsWith("@@") ? "h" : l.startsWith("+") && !l.startsWith("+++") ? "a" : l.startsWith("-") && !l.startsWith("---") ? "d" : "";
    return c ? `<span class="${c}">${esc(l)}</span>` : esc(l) + "\n";
  }).join("")}</pre>`;
}

// ---------- approvals ----------
async function renderApprovals() {
  const list = await api("/api/approvals");
  app.innerHTML = `<h1>${S.pending}</h1>${list.length ? list.map(approvalCard).join("") : `<div class="card muted">${S.noPending}</div>`}`;
  bindApprovalButtons();
}

// ---------- history / artifacts ----------
async function renderHistory(id) {
  const list = await api("/api/artifacts");
  const sel = id ? await api(`/api/artifacts/${id}`).catch(() => null) : null;
  app.innerHTML = `<h1>${S.history}</h1>
    <div class="split">
      <div class="card list">${list.map((a) => `<div class="item ${sel?.id === a.id ? "sel" : ""}" data-art="${a.id}"><span>${esc(a.kind)} · ${esc(a.name)}<br><span class="muted" style="font-size:12px">#${a.task_id} ${esc(a.task_title)} · ${fmtTime(a.created_at)}</span></span></div>`).join("") || `<span class="muted">${S.noOutputs}</span>`}</div>
      <div>${sel ? `<div class="card ${sel.kind === "report" ? "md" : ""}"><h2 style="margin-top:0">${esc(sel.kind)} · ${esc(sel.name)} <a style="font-size:12px" href="#/tasks/${sel.task_id}">${S.task} #${sel.task_id}</a></h2>
        ${sel.kind === "report" ? markdown(sel.content) : sel.kind === "diff" ? diffHtml(sel.content) : `<pre>${esc(sel.content)}</pre>`}</div>` : `<div class="card muted">${S.pickOutput}</div>`}</div>
    </div>`;
  document.querySelectorAll("[data-art]").forEach((el) => (el.onclick = () => (location.hash = `#/history/${el.dataset.art}`)));
}

// ---------- settings ----------
async function renderSettings() {
  const [s, ws] = await Promise.all([api("/api/settings"), api("/api/workspaces")]);
  const L = s.limits;
  app.innerHTML = `<h1>${S.settings}</h1>${modelBanner()}
    <div class="card"><h2 style="margin-top:0">${S.model}</h2>
      <p>${esc(s.model)} · ${s.real_model ? (s.model_configured ? `<span class="ok-t">${S.configured}</span>` : `<span class="bad-t">${S.keyMissing}</span>`) : `<span class="warn-t">${S.testAdapter}</span>`}</p>
      <p class="muted">${S.modelNote}</p></div>
    <div class="card"><h2 style="margin-top:0">${S.toolPerms}</h2><table><tr>${S.toolHead.map((h) => `<th>${h}</th>`).join("")}</tr>
      ${Object.entries(s.tools).map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td>${esc(S.risk[v] || v)}</td></tr>`).join("")}</table>
      <p class="muted">${S.noDangerous}</p></div>
    <div class="card"><h2 style="margin-top:0">${S.limits}</h2><table>
      ${[L.maxModelCalls, L.maxToolCalls, `${L.taskTimeoutMs / 1000}${S.secExcl}`, `${L.testTimeoutMs / 1000} s`, `${L.maxOutputBytes / 1024} KB`, `${esc(s.host)} ${S.thisPc}`]
        .map((v, i) => `<tr><td>${S.lim[i]}</td><td>${v}</td></tr>`).join("")}</table></div>
    <div class="card"><h2 style="margin-top:0">${S.workspaces}</h2><table><tr>${S.wsHead.map((h) => `<th>${h}</th>`).join("")}</tr>
      ${ws.map((w) => `<tr><td>${esc(w.name)}</td><td>${esc(w.description)}</td><td><code>${esc(w.test_command || "-")}</code></td></tr>`).join("")}</table>
      <p class="muted">${S.wsNote}</p></div>`;
}

// ---------- tiny markdown (reports only; input is escaped first) ----------
function markdown(src) {
  const lines = esc(src).split("\n");
  let html = "", i = 0;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
  const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const langTag = l.slice(3); const buf = [];
      while (++i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i]);
      i++;
      html += langTag === "diff" ? diffHtml(unesc(buf.join("\n"))) : `<pre>${buf.join("\n")}</pre>`;
      continue;
    }
    if (l.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, "|")));
      html += `<table><tr>${cells(rows[0]).map((c) => `<th>${c}</th>`).join("")}</tr>${rows.slice(2).map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
      continue;
    }
    const h = l.match(/^(#{1,3}) (.*)/);
    if (h) html += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
    else if (/^[-*] /.test(l)) html += `<div>• ${inline(l.slice(2))}</div>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
    i++;
  }
  return html;
}

applyChrome();
refreshBadge();
connectEvents();
render();
