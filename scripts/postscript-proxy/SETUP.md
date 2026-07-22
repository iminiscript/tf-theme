# Postscript SMS Proxy — Setup Guide

The theme submits SMS opt-in phone numbers to a **first-party proxy** that holds
the secret Postscript API key. The theme itself never touches the key.

---

## Step 1: Choose a Host

Pick the first option that applies to your project:

1. **You already have a Shopify App Proxy** — add the subscribe route there.
   Same-origin requests require no CORS headers. The endpoint URL will be
   `/apps/<your-proxy-handle>/subscribe`.

2. **You already use Vercel / Cloudflare / Netlify / AWS** — deploy the
   appropriate function from `scripts/postscript-proxy/` to your existing account.

3. **Nothing exists yet** — use the **free Cloudflare Worker** (default path below).

---

## Step 2: Get Your Postscript Credentials

### Secret API key (`sk_...`)
- Log in to your Postscript account → **Settings → API**
- Copy the **Secret key** (`sk_...`)
- **Never put this in theme code** — it goes in the proxy env only

### Public keyword ID (`kw_...`)
- Call the Postscript API to get the correct ID:

  ```
  GET https://api.postscript.io/api/v2/keywords
  Authorization: Bearer sk_...
  ```

- Use the `kw_...` value from the response — **NOT the numeric id** in the
  Postscript dashboard URL. The v2 API rejects numeric IDs.

### Public shop ID
- Find this in your Postscript dashboard → **Settings → Shop** (a short alphanumeric string)

---

## Step 3: Update Placeholder Values in the Proxy Source

Before deploying, open the appropriate source file and update:

- `ALLOWED_ORIGINS` — replace `<your-store>.myshopify.com` and `<your-custom-domain>.com`
  with your actual storefront domains
- `KEYWORD_ID` — replace the placeholder with your `kw_...` keyword ID

---

## Option A: Deploy to Cloudflare Worker (recommended default)

```bash
# 1. Install Wrangler if you haven't already
npm install -g wrangler

# 2. Log in to Cloudflare
wrangler login

# 3. Update the name in wrangler.toml (replace <store> with your store handle)
# Edit: scripts/postscript-proxy/worker/wrangler.toml

# 4. Deploy the Worker
cd scripts/postscript-proxy/worker
wrangler deploy

# 5. Set the secret key (paste your sk_... when prompted)
wrangler secret put POSTSCRIPT_API_KEY

# Your proxy endpoint will be:
# https://<store>-sms-subscribe.<your-account>.workers.dev
```

---

## Option B: Deploy to Vercel

```bash
# 1. Install Vercel CLI if you haven't already
npm install -g vercel

# 2. From the vercel/ directory, deploy
cd scripts/postscript-proxy/vercel
vercel deploy --prod

# 3. Set the secret key via Vercel dashboard or CLI
vercel env add POSTSCRIPT_API_KEY
# paste your sk_... value

# Your proxy endpoint will be:
# https://<your-project>.vercel.app/api/subscribe
```

---

## Option C: Local Dev Relay (QA testing only)

The local relay lets you test the form end-to-end during `shopify theme dev`
without deploying a proxy. **Do not use in production.**

```bash
# From the repo root:
POSTSCRIPT_API_KEY=sk_... node scripts/postscript-proxy/proxy-local.mjs
```

Set the theme block's **Proxy endpoint URL** to `http://localhost:8787/subscribe`
and run `shopify theme dev` in a second terminal.

---

## Step 4: Configure These Three Settings in the Theme Editor

After deploying the proxy, open the Shopify theme editor and configure:

| Block | Setting | Value |
|---|---|---|
| **SMS signup** (footer block) | **Proxy endpoint URL** | Your deployed proxy URL (e.g. `https://<store>-sms-subscribe.workers.dev`) |
| **SMS signup** (footer block) | **Postscript keyword ID (kw_...)** | Your `kw_...` keyword ID from the API |
| **SMS back-in-stock** (PDP block) | **Postscript shop ID (public)** | Your Postscript shop ID |

The SMS form is **completely inert** until `Proxy endpoint URL` is set. It will
silently fail to subscribe anyone if this setting is blank.

---

## Step 5: Add the BIS Block to the PDP (manual step)

The SMS back-in-stock block must be placed manually in the theme editor:

1. Open **Online Store → Themes → Customize**
2. Navigate to any **Product** page
3. In the left sidebar, expand **Product information → Details**
4. Add the **SMS back-in-stock** block between **Variant picker** and **Buy buttons**
5. Enter your Postscript shop ID in the block settings

---

## QA Steps

1. In your storefront, enter a valid US test phone number (e.g. `2125551234`)
   in the SMS signup footer form and submit
2. Check the browser network tab — the POST should return `{"ok":true}`
3. Log in to Postscript and confirm the subscriber appears in the Subscribers list
4. Navigate to a product page with an out-of-stock variant — the BIS container
   (`#ps__bis_target_container`) should be present in the DOM, and the fallback
   CTA text should be visible before the SDK widget renders
5. After the SDK loads, the `#ps__bis_target_container` div should be populated
   by the Postscript SDK widget

---

## Rotating the API Key

1. Generate a new `sk_...` key in Postscript → Settings → API
2. Update the proxy env:
   - **Cloudflare:** `wrangler secret put POSTSCRIPT_API_KEY`
   - **Vercel:** update via dashboard → Settings → Environment Variables
3. The old key can be revoked in Postscript after confirming the new one works

---

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `{"ok":false}` from proxy | Wrong or expired `sk_...` key in the proxy env |
| 401 from Postscript | Key is bad or was rotated |
| 404 at the storefront | Proxy URL is wrong or not deployed |
| Form submits but no subscriber | `KEYWORD_ID` in proxy is the numeric dashboard ID, not the `kw_...` API ID |
| CORS error in browser | `ALLOWED_ORIGINS` in proxy doesn't include the exact storefront origin (`https://`) |
| Form does nothing | `Proxy endpoint URL` block setting is blank |
