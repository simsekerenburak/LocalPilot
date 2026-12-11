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
    if (url.pathname === "/health") return json(200, { ok: true, models: [...MODELS] });
    if (url.pathname !== "/run" || request.method !== "POST") return json(404, { error: "not found" });
    if (!env.DEMO_KEY) return json(500, { error: "DEMO_KEY secret is not set" });
    const auth = request.headers.get("Authorization") || "";
    if (!sameSecret(auth.replace(/^Bearer\s+/i, ""), env.DEMO_KEY)) return json(401, { error: "unauthorized" });
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: "demo" });
      if (!success) return json(429, { error: "rate limited: too many model calls per minute, try again shortly" });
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
      const content = r?.response ?? r?.choices?.[0]?.message?.content ?? "";
      return json(200, { content: typeof content === "string" ? content : JSON.stringify(content), usage: r?.usage ?? null });
    } catch (e) {
      return json(502, { error: `Workers AI error: ${String(e?.message || e).slice(0, 300)}` });
    }
  },
};
