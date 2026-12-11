// Model adapters. Only "workersai" is a real AI model.
// "scripted" replays fixed responses and exists ONLY for automated tests;
// the UI labels it as a test adapter so it can never be mistaken for an AI demo.

export const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export const FALLBACK_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

// Main model with a backup. If the main model errors, or its reply could not be used
// (opts.preferBackup), the backup answers instead. A cancelled task or the shared daily
// quota is not retried: the backup runs on the same account and would fail too.
export function withFallback(primary, backup) {
  if (!backup) return primary;
  return {
    name: primary.name, backupName: backup.name, isReal: primary.isReal, configured: primary.configured,
    async chat(messages, opts = {}) {
      if (!opts.preferBackup) {
        try {
          return await primary.chat(messages, opts);
        } catch (e) {
          if (opts.signal?.aborted || /daily|quota|not configured|yapılandırılmamış/i.test(e.message)) throw e;
          const r = await backup.chat(messages, opts);
          return { ...r, model: backup.name, fallbackReason: e.message };
        }
      }
      const r = await backup.chat(messages, opts);
      return { ...r, model: backup.name, fallbackReason: "unusable reply" };
    },
  };
}

export function createModel(kind = process.env.LP_MODEL_PROVIDER || "workersai", opts = {}) {
  if (kind === "workersai") return workersAI(opts);
  if (kind === "proxy") return proxy(opts);
  if (kind === "scripted") return scripted(opts.script || []);
  throw new Error(`Bilinmeyen model sağlayıcısı: ${kind}`);
}

function workersAI({ accountId = process.env.CF_ACCOUNT_ID, token = process.env.CF_API_TOKEN, model = process.env.LP_MODEL || DEFAULT_MODEL, fetchImpl = fetch } = {}) {
  return {
    name: `workersai:${model}`,
    isReal: true,
    configured: Boolean(accountId && token),
    async chat(messages, { signal } = {}) {
      if (!accountId || !token) throw new Error("Workers AI yapılandırılmamış: CF_ACCOUNT_ID ve CF_API_TOKEN ortam değişkenleri gerekli (.env).");
      const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messages, max_tokens: 2048, temperature: 0.2 }),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
      });
      const text = await res.text();
      let body;
      try { body = JSON.parse(text); } catch { body = null; }
      if (!res.ok || !body?.success) {
        const msg = body?.errors?.map((e) => e.message).join("; ") || text.slice(0, 300);
        throw new Error(`Workers AI hatası (HTTP ${res.status}): ${redact(msg, token)}`);
      }
      const r = body.result ?? {};
      let content = r.response ?? r.choices?.[0]?.message?.content ?? r.output_text ?? outputText(r.output) ?? "";
      if (typeof content !== "string") content = JSON.stringify(content);
      return { content: stripThinking(content), usage: r.usage ?? null };
    },
  };
}

// Public demo: calls the localpilot-ai Worker (deploy/model-proxy), which holds no token here.
// Wait that gives up early when the task is cancelled.
const pause = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});

function proxy({ url = process.env.LP_PROXY_URL, key = process.env.LP_PROXY_KEY, model = process.env.LP_MODEL || DEFAULT_MODEL, fetchImpl = fetch, retryDelaysMs = [4000, 10000, 20000] } = {}) {
  return {
    name: `workersai:${model}`,
    isReal: true,
    configured: Boolean(url && key),
    async chat(messages, { signal } = {}) {
      if (!url || !key) throw new Error("Model proxy not configured: LP_PROXY_URL and LP_PROXY_KEY are required.");
      // With several tasks running at once the per-minute limit can be hit briefly:
      // wait and retry. The daily cap is final and is reported at once.
      for (let attempt = 0; ; attempt++) {
        const timeout = AbortSignal.timeout(90_000);
        const res = await fetchImpl(url.replace(/\/$/, "") + "/run", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages, max_tokens: 2048, temperature: 0.2 }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        const body = await res.json().catch(() => null);
        if (res.status === 429 && body?.code !== "daily_cap" && attempt < retryDelaysMs.length) {
          await pause(retryDelaysMs[attempt], signal);
          continue;
        }
        if (!res.ok) throw new Error(`Model proxy error (HTTP ${res.status}): ${redact(body?.error ?? "", key)}`);
        return { content: stripThinking(String(body?.content ?? "")), usage: body?.usage ?? null };
      }
    },
  };
}

function scripted(script) {
  let i = 0;
  return {
    name: "scripted-test-adapter",
    isReal: false,
    configured: true,
    async chat(messages) {
      const step = script[i++];
      if (step === undefined) throw new Error("Test betiği bitti.");
      const out = await (typeof step === "function" ? step(messages) : step);
      if (out && typeof out === "object" && "content" in out) return { content: String(out.content), usage: out.usage ?? null };
      return { content: typeof out === "string" ? out : JSON.stringify(out), usage: null };
    },
  };
}

// Responses-API style: {output: [{type: "message", content: [{type: "output_text", text}]}]}
function outputText(output) {
  if (!Array.isArray(output)) return undefined;
  const texts = output.filter((o) => o?.type === "message").flatMap((o) => o.content ?? []).map((c) => c?.text).filter((t) => typeof t === "string");
  return texts.length ? texts.join("") : undefined;
}

export function stripThinking(s) {
  return s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function redact(s, ...secrets) {
  let out = String(s);
  for (const x of secrets) if (x && x.length >= 6) out = out.split(x).join("***");
  return out;
}

// Pull the first JSON object out of a model reply (tolerates ```json fences and chatter).
export function extractJson(text) {
  const s = stripThinking(String(text));
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = fence ? [fence[1], s] : [s];
  for (const c of candidates) {
    const start = c.indexOf("{");
    if (start < 0) continue;
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < c.length; i++) {
      const ch = c[i];
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        try { return JSON.parse(c.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  throw new Error("Model cevabında geçerli JSON yok.");
}
