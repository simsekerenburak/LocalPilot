// LocalPilot UI — no framework, no build step.
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS_TR = { queued: "sırada", planning: "planlıyor", running: "çalışıyor", awaiting_approval: "onay bekliyor", succeeded: "başarılı", failed: "başarısız", cancelled: "iptal" };
const statusPill = (s) => `<span class="status st-${s}">${STATUS_TR[s] || s}</span>`;
const fmtTime = (iso) => iso ? new Date(iso).toLocaleString("tr-TR") : "-";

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

// ---------- theme ----------
const savedTheme = (() => { try { return localStorage.getItem("lp-theme"); } catch { return null; } })();
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$("#themeBtn").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("lp-theme", next); } catch { /* ignore */ }
};

// ---------- live events ----------
let health = null;
const state = { selectedTask: null };
function connectEvents() {
  const es = new EventSource("/api/events");
  es.onopen = () => { $("#liveChip").textContent = "canlı bağlantı: açık"; $("#liveChip").className = "chip ok"; };
  es.onerror = () => { $("#liveChip").textContent = "canlı bağlantı: yeniden deneniyor"; $("#liveChip").className = "chip warn"; };
  es.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    refreshBadge();
    scheduleRender(ev);
  };
}
let renderTimer = null;
function scheduleRender(ev) {
  // Don't wipe what the user is typing or selecting.
  const a = document.activeElement;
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
  if (!health) { chip.textContent = "sunucuya ulaşılamıyor"; chip.className = "chip bad"; return; }
  chip.textContent = `model: ${health.model}`;
  chip.className = "chip " + (!health.real_model ? "warn" : health.model_configured ? "ok" : "bad");
}
function modelBanner() {
  if (!health) return "";
  if (!health.real_model) return `<div class="banner test">TEST ADAPTÖRÜ — bu bir yapay zekâ modeli değildir; yalnızca otomatik testler içindir.</div>`;
  if (!health.model_configured) return `<div class="banner">Model yapılandırılmamış: <code>.env</code> dosyasına <code>CF_ACCOUNT_ID</code> ve <code>CF_API_TOKEN</code> ekleyip sunucuyu yeniden başlat.</div>`;
  return "";
}

// ---------- routing ----------
function route() {
  const [, page = "dashboard", id] = location.hash.split("/");
  return { page, id };
}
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
    app.innerHTML = `<div class="banner">Hata: ${esc(e.message)}</div>`;
  }
}

// ---------- dashboard ----------
const EXAMPLES = {
  pycalc: "Bu Python projesini incele, başarısız olan testin sebebini bul, düzeltme öner. Onayımdan sonra değiştir ve testleri tekrar çalıştır.",
  "sales-csv": "data/sales.csv dosyasını analiz et: bölgelere göre toplam satış tutarını ve eksik verileri çıkar, sonucu reports/sales_summary.md raporu olarak öner.",
};
let draft = { workspace: null, prompt: "" };
async function renderDashboard() {
  const [tasks, ws, approvals] = await Promise.all([api("/api/tasks"), api("/api/workspaces"), api("/api/approvals")]);
  const count = (s) => tasks.filter((t) => s.includes(t.status)).length;
  draft.workspace ??= ws[0]?.id;
  const active = tasks.filter((t) => ["queued", "planning", "running", "awaiting_approval"].includes(t.status));
  app.innerHTML = `
    <h1>Panel</h1>${modelBanner()}
    <div class="grid4">
      <div class="card stat"><span class="muted">Aktif</span><b>${count(["queued", "planning", "running"])}</b></div>
      <div class="card stat"><span class="muted">Onay bekleyen</span><b class="warn-t">${approvals.length}</b></div>
      <div class="card stat"><span class="muted">Başarılı</span><b class="ok-t">${count(["succeeded"])}</b></div>
      <div class="card stat"><span class="muted">Başarısız / iptal</span><b class="bad-t">${count(["failed", "cancelled"])}</b></div>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Yeni görev</h2>
      <div class="row" style="margin-bottom:8px">
        <label>Çalışma alanı <select id="ws">${ws.map((w) => `<option value="${esc(w.id)}" ${w.id === draft.workspace ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>
        <span class="muted" id="wsdesc"></span>
      </div>
      <textarea id="prompt" placeholder="Ne yapılmasını istiyorsun?">${esc(draft.prompt)}</textarea>
      <div class="row" style="margin-top:8px; justify-content:space-between">
        <div class="row examples"><span class="muted">Örnek:</span><button id="ex">Bu çalışma alanı için örnek görev</button></div>
        <button class="primary" id="go">Görevi başlat</button>
      </div>
      <p class="muted" style="margin:8px 0 0">Ajan yalnızca seçilen çalışma alanının <b>kopyası</b> üzerinde çalışır. Dosya değişiklikleri senin onayın olmadan uygulanmaz.</p>
    </div>
    <h2>Aktif görevler</h2>
    <div class="card list">${active.length ? active.map(taskItem).join("") : `<span class="muted">Şu an aktif görev yok.</span>`}</div>
    <h2>Son görevler</h2>
    <div class="card list">${tasks.slice(0, 8).map(taskItem).join("") || `<span class="muted">Henüz görev yok.</span>`}</div>`;
  const wsSel = $("#ws");
  const showDesc = () => { const w = ws.find((x) => x.id === wsSel.value); $("#wsdesc").textContent = w ? `${w.description}${w.test_command ? ` · test: ${w.test_command}` : ""}` : ""; };
  showDesc();
  wsSel.onchange = () => { draft.workspace = wsSel.value; showDesc(); };
  $("#prompt").oninput = (e) => (draft.prompt = e.target.value);
  $("#ex").onclick = () => { $("#prompt").value = draft.prompt = EXAMPLES[wsSel.value] || ""; };
  $("#go").onclick = async () => {
    try {
      const { id } = await api("/api/tasks", { method: "POST", body: { prompt: $("#prompt").value, workspace: wsSel.value } });
      draft.prompt = "";
      location.hash = `#/tasks/${id}`;
    } catch (e) { toast(e.message); }
  };
  bindTaskItems();
}
const taskItem = (t) => `<div class="item" data-task="${t.id}"><span>#${t.id} ${esc(t.title)} <span class="muted">· ${esc(t.workspace)}</span></span>${statusPill(t.status)}</div>`;
function bindTaskItems() {
  document.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => (location.hash = `#/tasks/${el.dataset.task}`)));
}

// ---------- task detail (chat) ----------
async function renderTasks(id) {
  const tasks = await api("/api/tasks");
  id = id ? +id : tasks[0]?.id;
  let detail = id ? await api(`/api/tasks/${id}`).catch(() => null) : null;
  const scroll = $("#taskPane")?.scrollTop;
  app.innerHTML = `
    <h1>Görevler</h1>${modelBanner()}
    <div class="split">
      <div class="card list">${tasks.map((t) => taskItem(t).replace('class="item"', `class="item ${t.id === id ? "sel" : ""}"`)).join("") || `<span class="muted">Henüz görev yok. <a href="#/dashboard">Panelden başlat</a>.</span>`}</div>
      <div id="taskPane">${detail ? taskDetail(detail) : `<div class="card muted">Bir görev seç.</div>`}</div>
    </div>`;
  if (scroll) $("#taskPane").scrollTop = scroll;
  bindTaskItems();
  bindApprovalButtons();
  const cancel = $("#cancelBtn");
  if (cancel) cancel.onclick = async () => { if (confirm("Görev iptal edilsin mi?")) { await api(`/api/tasks/${id}/cancel`, { method: "POST" }).catch((e) => toast(e.message)); } };
}

function taskDetail({ task, messages, steps, approvals, artifacts }) {
  const live = ["queued", "planning", "running", "awaiting_approval"].includes(task.status);
  const plan = task.plan;
  const tests = steps.filter((s) => s.tool === "run_tests" && s.result);
  return `
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <div><b>#${task.id}</b> ${esc(task.title)} ${statusPill(task.status)}</div>
        ${live ? `<button class="bad" id="cancelBtn">İptal et</button>` : ""}
      </div>
      <div class="muted" style="font-size:12px;margin-top:4px">çalışma alanı: ${esc(task.workspace)} · model: ${esc(task.model)} · model çağrısı ${task.model_calls} · araç çağrısı ${task.tool_calls} · ${fmtTime(task.created_at)}</div>
      ${task.error ? `<div class="banner" style="margin:10px 0 0">${esc(task.error)}</div>` : ""}
    </div>
    <div class="card timeline"><h2 style="margin-top:0">Görev sohbeti</h2>
      ${messages.map((m) => `<div class="msg ${m.role}">${esc(m.content)}</div>`).join("")}
      ${live && task.status !== "awaiting_approval" ? `<div class="msg system">… ${STATUS_TR[task.status]}</div>` : ""}
    </div>
    ${approvals.filter((a) => a.status === "pending").map(approvalCard).join("")}
    ${plan ? `<div class="card"><h2 style="margin-top:0">Plan</h2>
      <table><tr><th>Adım</th><th>Amaç</th><th>Araç</th><th>Risk</th><th>Başarı koşulu</th></tr>
      ${plan.plan.map((s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.goal)}</td><td><code>${esc(s.tool)}</code></td><td>${esc(s.risk)}</td><td>${esc(s.success)}</td></tr>`).join("")}</table>
      <p class="muted" style="margin-bottom:0">Genel başarı koşulu: ${esc(plan.success_criteria ?? "-")}</p></div>` : ""}
    <div class="card"><h2 style="margin-top:0">Yürütülen adımlar</h2>
      ${steps.length ? `<table><tr><th>#</th><th>Araç</th><th>Argümanlar</th><th>Durum</th><th>ms</th></tr>
      ${steps.map((s) => `<tr><td>${s.seq}</td><td><code>${esc(s.tool)}</code></td><td><code>${esc(JSON.stringify(s.args).slice(0, 140))}</code></td>
        <td class="${s.status === "ok" ? "ok-t" : s.status === "pending" ? "warn-t" : "bad-t"}">${esc(s.status)}${s.error ? `<br><span class="muted">${esc(s.error)}</span>` : ""}</td><td>${s.duration_ms ?? "-"}</td></tr>`).join("")}</table>` : `<span class="muted">Henüz adım yok.</span>`}
    </div>
    ${tests.length ? `<div class="card"><h2 style="margin-top:0">Test sonuçları (gerçek çıktı)</h2>
      ${tests.map((s) => `<h3 class="${s.result.passed ? "ok-t" : "bad-t"}">Adım ${s.seq}: ${s.result.passed ? "GEÇTİ" : "BAŞARISIZ"} · exit ${s.result.exit_code}${s.result.tests_total != null ? ` · ${s.result.tests_passed}/${s.result.tests_total}` : ""}${s.result.timed_out ? " · zaman aşımı" : ""}</h3>
        <pre>${esc(s.result.output.slice(-6000))}</pre>`).join("")}</div>` : ""}
    ${approvals.filter((a) => a.status !== "pending").map((a) => `<div class="card"><h3 style="margin-top:0">${esc(a.path)} — ${esc(a.status)}</h3>${diffHtml(a.diff)}</div>`).join("")}
    ${task.report ? `<div class="card md"><h2 style="margin-top:0">Rapor</h2>${markdown(task.report)}</div>` : ""}
    ${artifacts.length ? `<div class="card"><h2 style="margin-top:0">Çıktılar</h2>${artifacts.map((a) => `<div><a href="#/history/${a.id}">${esc(a.kind)} · ${esc(a.name)}</a> <span class="muted">(${a.size} karakter)</span></div>`).join("")}</div>` : ""}`;
}

function approvalCard(a) {
  return `<div class="card approval">
    <div class="row" style="justify-content:space-between">
      <div><b class="warn-t">Onay gerekiyor</b> · <code>${esc(a.path)}</code>${a.task_title ? ` · <a href="#/tasks/${a.task_id}">#${a.task_id} ${esc(a.task_title)}</a>` : ""}</div>
      <div class="row"><button class="bad" data-reject="${a.id}">Reddet</button><button class="ok" data-approve="${a.id}">Onayla ve uygula</button></div>
    </div>
    ${a.reason ? `<p style="margin:8px 0 0">Gerekçe: ${esc(a.reason)}</p>` : ""}
    ${diffHtml(a.diff)}
    <p class="muted" style="margin:0;font-size:12px">Onay yalnızca bu diff için geçerlidir. Dosya bu arada değişirse uygulanmaz.</p>
  </div>`;
}
function bindApprovalButtons() {
  document.querySelectorAll("[data-approve],[data-reject]").forEach((b) => {
    b.onclick = async () => {
      const approve = !!b.dataset.approve;
      document.querySelectorAll("[data-approve],[data-reject]").forEach((x) => (x.disabled = true));
      try {
        const r = await api(`/api/approvals/${b.dataset.approve || b.dataset.reject}/${approve ? "approve" : "reject"}`, { method: "POST" });
        toast(r.applied ? "Onaylandı ve uygulandı." : r.error ? `Uygulanamadı: ${r.error}` : "Reddedildi.");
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
  app.innerHTML = `<h1>Bekleyen onaylar</h1>${list.length ? list.map(approvalCard).join("") : `<div class="card muted">Bekleyen onay yok.</div>`}`;
  bindApprovalButtons();
}

// ---------- history / artifacts ----------
async function renderHistory(id) {
  const list = await api("/api/artifacts");
  const sel = id ? await api(`/api/artifacts/${id}`).catch(() => null) : null;
  app.innerHTML = `<h1>Geçmiş ve çıktılar</h1>
    <div class="split">
      <div class="card list">${list.map((a) => `<div class="item ${sel?.id === a.id ? "sel" : ""}" data-art="${a.id}"><span>${esc(a.kind)} · ${esc(a.name)}<br><span class="muted" style="font-size:12px">#${a.task_id} ${esc(a.task_title)} · ${fmtTime(a.created_at)}</span></span></div>`).join("") || `<span class="muted">Henüz çıktı yok.</span>`}</div>
      <div>${sel ? `<div class="card ${sel.kind === "report" ? "md" : ""}"><h2 style="margin-top:0">${esc(sel.kind)} · ${esc(sel.name)} <a style="font-size:12px" href="#/tasks/${sel.task_id}">görev #${sel.task_id}</a></h2>
        ${sel.kind === "report" ? markdown(sel.content) : sel.kind === "diff" ? diffHtml(sel.content) : `<pre>${esc(sel.content)}</pre>`}</div>` : `<div class="card muted">Bir çıktı seç.</div>`}</div>
    </div>`;
  document.querySelectorAll("[data-art]").forEach((el) => (el.onclick = () => (location.hash = `#/history/${el.dataset.art}`)));
}

// ---------- settings ----------
async function renderSettings() {
  const [s, ws] = await Promise.all([api("/api/settings"), api("/api/workspaces")]);
  const RISK_TR = { read: "okuma — otomatik", exec: "test komutu — yalnızca localpilot.json'daki komut", write: "yazma — her seferinde onay", control: "kontrol" };
  app.innerHTML = `<h1>Ayarlar</h1>${modelBanner()}
    <div class="card"><h2 style="margin-top:0">Model</h2>
      <p>${esc(s.model)} · ${s.real_model ? (s.model_configured ? `<span class="ok-t">yapılandırıldı</span>` : `<span class="bad-t">anahtar eksik</span>`) : `<span class="warn-t">test adaptörü</span>`}</p>
      <p class="muted">Model ve anahtarlar <code>.env</code> dosyasından okunur; arayüzden değiştirilemez ve hiçbir zaman tarayıcıya gönderilmez.</p></div>
    <div class="card"><h2 style="margin-top:0">Araç izinleri</h2><table><tr><th>Araç</th><th>Risk sınıfı</th></tr>
      ${Object.entries(s.tools).map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td>${esc(RISK_TR[v] || v)}</td></tr>`).join("")}</table>
      <p class="muted">Silme, ağ erişimi, paket kurma, git push ve serbest kabuk komutu için araç yok. Model izinlerini kendisi değiştiremez.</p></div>
    <div class="card"><h2 style="margin-top:0">Sınırlar</h2><table>
      <tr><td>Görev başına model çağrısı</td><td>${s.limits.maxModelCalls}</td></tr>
      <tr><td>Görev başına araç çağrısı</td><td>${s.limits.maxToolCalls}</td></tr>
      <tr><td>Görev zaman sınırı</td><td>${s.limits.taskTimeoutMs / 1000} sn (onay bekleme hariç)</td></tr>
      <tr><td>Test zaman sınırı</td><td>${s.limits.testTimeoutMs / 1000} sn</td></tr>
      <tr><td>Test çıktısı sınırı</td><td>${s.limits.maxOutputBytes / 1024} KB</td></tr>
      <tr><td>Sunucu adresi</td><td>${esc(s.host)} (yalnızca bu bilgisayar)</td></tr></table></div>
    <div class="card"><h2 style="margin-top:0">İzinli çalışma alanları</h2><table><tr><th>Ad</th><th>Açıklama</th><th>Test komutu</th></tr>
      ${ws.map((w) => `<tr><td>${esc(w.name)}</td><td>${esc(w.description)}</td><td><code>${esc(w.test_command || "-")}</code></td></tr>`).join("")}</table>
      <p class="muted">Her görev, çalışma alanının ayrı bir kopyasında (<code>data/runs/task-N</code>) çalışır.</p></div>`;
}

// ---------- tiny markdown (reports only; input is escaped first) ----------
function markdown(src) {
  const lines = esc(src).split("\n");
  let html = "", i = 0;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const lang = l.slice(3); const buf = [];
      while (++i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i]);
      i++;
      html += lang === "diff" ? diffHtml(buf.join("\n").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")) : `<pre>${buf.join("\n")}</pre>`;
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
    else if (l.startsWith("- ")) html += `<div>• ${inline(l.slice(2))}</div>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
    i++;
  }
  return html;
}

refreshHealth();
refreshBadge();
connectEvents();
render();
