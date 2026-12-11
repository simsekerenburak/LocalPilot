# localpilot-ai (model proxy for the public demo)

A tiny Cloudflare Worker. The public LocalPilot demo calls it instead of holding a Cloudflare API token.
- Only allow-listed models; max 2048 output tokens; 200 KB request cap; 40 calls/min (rate-limiting binding).
- Auth: `Authorization: Bearer <DEMO_KEY>` (a Worker secret). Rotate it any time with `wrangler secret put DEMO_KEY`.

```bash
cd deploy/model-proxy
npx wrangler deploy
npx wrangler secret put DEMO_KEY      # paste a long random string
curl https://localpilot-ai.<your-subdomain>.workers.dev/health
```
