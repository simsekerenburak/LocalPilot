// POST /run  { model, messages, max_tokens?, temperature? }  with  Authorization: Bearer <DEMO_KEY>
// Returns { content, usage }. Only allow-listed models, capped tokens and request size, rate-limited.
const MODELS = new Set([
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
]);
const MAX_BODY = 200_000;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      const used = env.USAGE ? Number((await env.USAGE.get(`calls:${new Date().toISOString().slice(0, 10)}`)) || 0) : null;
      return json(200, { ok: true, models: [...MODELS], calls_today: used, daily_cap: Number(env.DAILY_CALL_CAP || 400) });
    }
    if (url.pathname !== "/run" || request.method !== "POST") return json(404, { error: "not found" });
    if (!env.DEMO_KEY) return json(500, { error: "DEMO_KEY secret is not set" });
    const auth = request.headers.get("Authorization") || "";
    if (!sameSecret(auth.replace(/^Bearer\s+/i, ""), env.DEMO_KEY)) return json(401, { error: "unauthorized" });
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: "demo" });
      if (!success) return json(429, { error: "rate limited: too many model calls per minute, try again shortly" });
    }
    // Daily cap (KV counter, approximate under concurrency, which is fine for a cost guard).
    const day = new Date().toISOString().slice(0, 10);
    const cap = Number(env.DAILY_CALL_CAP || 400);
    let used = 0;
    if (env.USAGE) {
      used = Number((await env.USAGE.get(`calls:${day}`)) || 0);
      if (used >= cap) return json(429, { error: `daily demo quota reached (${cap} model calls); it resets at 00:00 UTC`, code: "daily_cap" });
    }
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { error: "request too large" });
    let body;
    try { body = JSON.parse(text); } catch { return json(400, { error: "invalid JSON" }); }
    if (!MODELS.has(body.model)) return json(400, { error: "model not allowed" });
    if (!Array.isArray(body.messages) || !body.messages.length) return json(400, { error: "messages required" });
    const messages = body.messages.slice(-80).map((m) => ({ role: String(m.role), content: String(m.content).slice(0, 20_000) }));
    try {
      const r = await env.AI.run(body.model, {
        messages,
        max_tokens: Math.min(Number(body.max_tokens) || 1024, 2048),
        temperature: Math.max(0, Math.min(Number(body.temperature ?? 0.2), 1)),
      });
      if (env.USAGE) await env.USAGE.put(`calls:${day}`, String(used + 1), { expirationTtl: 3 * 86400 });
      const content = r?.response ?? r?.choices?.[0]?.message?.content ?? "";
      return json(200, { content: typeof content === "string" ? content : JSON.stringify(content), usage: r?.usage ?? null });
    } catch (e) {
      const m = String(e?.message || e);
      if (/4006|daily free allocation/i.test(m)) return json(429, { error: "the model's daily free quota is used up; it resets at 00:00 UTC", code: "daily_cap" });
      return json(502, { error: `Workers AI error: ${m.slice(0, 300)}` });
    }
  },
};
