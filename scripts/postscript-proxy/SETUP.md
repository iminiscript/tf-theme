# Postscript SMS Proxy — Setup Guide

The Postscript subscriber API accepts only a private `sk_…` key. This key must **never** live in theme code (it would be visible in DevTools). This middleware sits between the storefront and Postscript, adding the secret key server-side.

---

## Step 1 — Choose your host

Pick the option that matches your infrastructure:

### Option A — You already have a first-party Shopify App (recommended)
Add the subscribe route directly to your existing app server. The request from the storefront will be same-origin (via Shopify App Proxy), so no CORS headers are needed. Implement the same validation and upstream logic from `worker/src/index.mjs` in your app framework.

### Option B — You already have a Vercel or Cloudflare project
Deploy the matching function:
- **Vercel** → use `vercel/api/subscribe.mjs`
- **Cloudflare Workers** → use `worker/` directory

### Option C — Nothing exists yet (free Cloudflare Worker — default)
A Cloudflare Worker is free at hobby scale and the simplest zero-cost option. Follow the Cloudflare Worker steps below.

---

## Cloudflare Worker deploy

### Prerequisites
```bash
npm install -g wrangler
wrangler login
```

### 1 — Edit `worker/wrangler.toml`
Replace `<store>-sms-subscribe` with your actual store name (e.g. `mystore-sms-subscribe`).

### 2 — Edit `worker/src/index.mjs`
- Replace `<store-domain>` in `ALLOWED_ORIGINS` with your live Shopify domain (e.g. `mystore.myshopify.com` and/or your custom domain).
- Replace the `KEYWORD_ID` placeholder with your `kw_…` ID (see **Finding your keyword ID** below).

### 3 — Deploy
```bash
cd scripts/postscript-proxy/worker
wrangler deploy
```

### 4 — Set the secret key
```bash
wrangler secret put POSTSCRIPT_API_KEY
# Paste your sk_… key when prompted. It is stored encrypted by Cloudflare.
```

### 5 — Note your Worker URL
Wrangler will print a URL like `https://mystore-sms-subscribe.<your-account>.workers.dev`. Use this as the `subscribe_endpoint` in the block settings.

---

## Vercel deploy

### Prerequisites
```bash
npm install -g vercel
vercel login
```

### 1 — Edit `vercel/api/subscribe.mjs`
- Replace `<store-domain>` in `ALLOWED_ORIGINS` with your live Shopify domain.
- Replace the `KEYWORD_ID` placeholder.

### 2 — Deploy
```bash
cd scripts/postscript-proxy/vercel
vercel deploy --prod
```

### 3 — Set the secret key in Vercel dashboard
Go to **Project Settings → Environment Variables** and add:
- Name: `POSTSCRIPT_API_KEY`
- Value: `sk_…` (your Postscript API key)

---

## Local development relay

For QA during theme development:

```bash
cd scripts/postscript-proxy
POSTSCRIPT_API_KEY=sk_… node proxy-local.mjs
```

The relay listens on `http://localhost:8787/subscribe`. Set `subscribe_endpoint` in the block settings to that URL while testing with `shopify theme dev`.

---

## Finding your Postscript values

### `kw_…` keyword ID (NOT the numeric dashboard URL ID)
```bash
curl -s https://api.postscript.io/api/v2/keywords \
  -H "Authorization: Bearer sk_…" | jq '.[0].id'
```
Use the `kw_…` string value — the Postscript v2 API rejects the numeric ID shown in the dashboard URL.

### Postscript shop ID
Found in the Postscript dashboard under **Settings → Store** or in the script tag URL Postscript provides.

### `sk_…` API key
Found in the Postscript dashboard under **Settings → API Keys**. Keep it secret — it lives only in your deployed Worker/Vercel env.

---

## Theme block settings to configure

After deploying the proxy, open the Shopify theme editor and configure these settings:

| Block | Setting | Value |
|---|---|---|
| **SMS signup form** | Proxy endpoint URL | Your deployed proxy URL (e.g. `https://mystore-sms-subscribe.workers.dev`) |
| **SMS signup form** | Postscript keyword ID | `kw_…` (from API, not dashboard) |
| **SMS back in stock** | Postscript shop ID | Your Postscript shop ID |

---

## Rotating the secret key

1. Generate a new `sk_…` key in the Postscript dashboard.
2. Update the Worker secret: `wrangler secret put POSTSCRIPT_API_KEY`
   Or update the Vercel env var in the dashboard.
3. Redeploy if required.
4. Delete the old key in Postscript after confirming the new one works.
