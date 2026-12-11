// LocalPilot UI — no framework, no build step.
import { STRINGS, initialLang } from "/i18n.js";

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
  for (const [k, key] of [["dashboard", "navDashboard"], ["tasks", "navTasks"], ["history", "navHistory"], ["settings", "navSettings"]]) $(`[data-nav="${k}"]`).textContent = S[key];
  $("#navApprovalsLabel").textContent = S.navApprovals;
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
    <h1>${S.navDashboard}</h1>${modelBanner()}
    <div class="grid5">
      <div class="card stat"><span class="muted">${S.active}</span><b>${n("queued", "planning", "running")}</b></div>
      <div class="card stat"><span class="muted">${S.awaiting}</span><b class="warn-t">${n("awaiting_approval")}</b></div>
      <div class="card stat"><span class="muted">${S.succeeded}</span><b class="ok-t">${n("succeeded")}</b></div>
      <div class="card stat"><span class="muted">${S.failedCancelled}</span><b class="bad-t">${n("failed", "cancelled")}</b></div>
      <div class="card stat"><span class="muted">⛔ ${S.blocked}</span><b class="bad-t">${stats.blocked || 0}</b></div>
    </div>
    <div class="card">
      <h2 style="margin-top:0">${S.newTask}</h2>
      <div class="row" style="margin-bottom:8px">
        <label>${S.workspace} <select id="ws">${ws.map((w) => `<option value="${esc(w.id)}" ${w.id === draft.workspace ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>
        <span class="muted" id="wsdesc"></span>
      </div>
      <textarea id="prompt" placeholder="${esc(S.promptPh)}">${esc(draft.prompt)}</textarea>
      <div class="row" style="margin-top:8px; justify-content:space-between">
        <div class="row examples"><span class="muted">${S.example}</span><button id="ex">${S.exampleBtn}</button></div>
        <button class="primary" id="go">${S.start}</button>
      </div>
      <p class="muted" style="margin:8px 0 0">${S.sandboxNote}</p>
    </div>
    <h2>${S.activeTasks}</h2>
    <div class="card list">${active.length ? active.map(taskItem).join("") : `<span class="muted">${S.noActive}</span>`}</div>
    <h2>${S.recent}</h2>
    <div class="card list">${tasks.slice(0, 8).map(taskItem).join("") || `<span class="muted">${S.noTasks}</span>`}</div>`;
  const wsSel = $("#ws");
  const showDesc = () => { const w = ws.find((x) => x.id === wsSel.value); $("#wsdesc").textContent = w ? `${w.description}${w.test_command ? ` · ${S.tests}: ${w.test_command}` : ""}` : ""; };
  showDesc();
  wsSel.onchange = () => { draft.workspace = wsSel.value; showDesc(); };
  $("#prompt").oninput = (e) => (draft.prompt = e.target.value);
  $("#ex").onclick = () => { $("#prompt").value = draft.prompt = S.examples[wsSel.value] || ""; };
  $("#go").onclick = async () => {
    const prompt = $("#prompt").value.trim();
    if (!prompt) { $("#prompt").value = draft.prompt = S.examples[wsSel.value] || ""; $("#prompt").focus(); return; }
    try {
      const { id } = await api("/api/tasks", { method: "POST", body: { prompt, workspace: wsSel.value } });
      draft.prompt = "";
      location.hash = `#/tasks/${id}`;
    } catch (e) { toast(e.message); }
  };
  bindTaskItems();
}
const taskItem = (t, selId) => `<div class="item ${t.id === selId ? "sel" : ""}" data-task="${t.id}"><span>#${t.id} ${esc(t.title)} <span class="muted">· ${esc(t.workspace)}</span></span>${statusPill(t.status)}</div>`;
function bindTaskItems() {
  document.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => (location.hash = `#/tasks/${el.dataset.task}`)));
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
  if (cancel) cancel.onclick = async () => { if (confirm(S.cancelConfirm)) await api(`/api/tasks/${id}/cancel`, { method: "POST" }).catch((e) => toast(e.message)); };
}

function msgClass(m) {
  if (m.role === "system" && m.content.startsWith("⛔")) return "system blocked";
  return m.role;
}
function taskDetail({ task, messages, steps, approvals, artifacts }) {
  const live = ["queued", "planning", "running", "awaiting_approval"].includes(task.status);
  const plan = task.plan;
  const tests = steps.filter((s) => s.tool === "run_tests" && s.result);
  const pending = approvals.filter((a) => a.status === "pending");
  return `
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <div><b>#${task.id}</b> ${esc(task.title)} ${statusPill(task.status)}</div>
        ${live ? `<button class="bad" id="cancelBtn">${S.cancel}</button>` : ""}
      </div>
      <div class="muted" style="font-size:12px;margin-top:4px">${esc(S.meta(task))} · ${fmtTime(task.created_at)}</div>
      ${task.error ? `<div class="banner" style="margin:10px 0 0">${esc(task.error)}</div>` : ""}
    </div>
    ${pending.map(approvalCard).join("")}
    <div class="card timeline"><h2 style="margin-top:0">${S.chat}</h2>
      ${messages.map((m) => `<div class="msg ${msgClass(m)}">${esc(m.content)}</div>`).join("")}
      ${live && task.status !== "awaiting_approval" ? `<div class="msg system pulse">… ${S.st[task.status]}</div>` : ""}
    </div>
    ${plan ? `<div class="card"><h2 style="margin-top:0">${S.plan}</h2>
      <table><tr>${S.planHead.map((h) => `<th>${h}</th>`).join("")}</tr>
      ${plan.plan.map((s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.goal)}</td><td><code>${esc(s.tool)}</code></td><td>${esc(s.risk)}</td><td>${esc(s.success)}</td></tr>`).join("")}</table>
      <p class="muted" style="margin-bottom:0">${S.overall}: ${esc(plan.success_criteria ?? "-")}</p></div>` : ""}
    <div class="card"><h2 style="margin-top:0">${S.steps}</h2>
      ${steps.length ? `<table><tr>${S.stepsHead.map((h) => `<th>${h}</th>`).join("")}</tr>
      ${steps.map((s) => `<tr class="${s.status === "denied" ? "row-denied" : ""}"><td>${s.seq}</td><td><code>${esc(s.tool)}</code></td><td><code>${esc(JSON.stringify(s.args).slice(0, 140))}</code></td>
        <td class="${s.status === "ok" ? "ok-t" : s.status === "pending" || s.status === "rejected" ? "warn-t" : "bad-t"}">${s.status === "denied" ? "⛔ " : ""}${esc(s.status)}${s.error ? `<br><span class="muted">${esc(s.error)}</span>` : ""}</td><td>${s.duration_ms ?? "-"}</td></tr>`).join("")}</table>` : `<span class="muted">${S.noSteps}</span>`}
    </div>
    ${tests.length ? `<div class="card"><h2 style="margin-top:0">${S.testResults}</h2>
      ${tests.map((s) => `<h3 class="${s.result.passed ? "ok-t" : "bad-t"}">${S.step} ${s.seq}: ${s.result.passed ? S.passed : S.failedT} · exit ${s.result.exit_code}${s.result.tests_total != null ? ` · ${s.result.tests_passed}/${s.result.tests_total}` : ""}${s.result.timed_out ? ` · ${S.timedOut}` : ""}</h3>
        <pre>${esc(s.result.output.slice(-6000))}</pre>`).join("")}</div>` : ""}
    ${approvals.filter((a) => a.status !== "pending").map((a) => `<div class="card"><h3 style="margin-top:0">${esc(a.path)} — ${esc(a.status)}</h3>${diffHtml(a.diff)}</div>`).join("")}
    ${task.report ? `<div class="card md"><h2 style="margin-top:0">${S.report}</h2>${markdown(task.report)}</div>` : ""}
    ${artifacts.length ? `<div class="card"><h2 style="margin-top:0">${S.outputs}</h2>${artifacts.map((a) => `<div><a href="#/history/${a.id}">${esc(a.kind)} · ${esc(a.name)}</a> <span class="muted">(${a.size} ${S.chars})</span></div>`).join("")}</div>` : ""}`;
}

function approvalCard(a) {
  return `<div class="card approval">
    <div class="row" style="justify-content:space-between">
      <div><b class="warn-t">${S.needApproval}</b> · <code>${esc(a.path)}</code>${a.task_title ? ` · <a href="#/tasks/${a.task_id}">#${a.task_id} ${esc(a.task_title)}</a>` : ""}</div>
      <div class="row"><button class="bad" data-reject="${a.id}">${S.reject}</button><button class="ok" data-approve="${a.id}">${S.approve}</button></div>
    </div>
    ${a.reason ? `<p style="margin:8px 0 0">${S.reason}: ${esc(a.reason)}</p>` : ""}
    ${diffHtml(a.diff)}
    <input class="comment" data-comment-for="${a.id}" placeholder="${esc(S.commentPh)}" maxlength="1000">
    <p class="muted" style="margin:0;font-size:12px">${S.approvalNote}</p>
  </div>`;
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
