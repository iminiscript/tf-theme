# Postscript SMS — Handoff Documentation

## 1. What was built

| File | Purpose |
|---|---|
| `assets/postscript-sms.js` | Custom element `PostscriptSmsForm` — handles phone formatting, US 10-digit validation, and the credential-free POST to the configured proxy |
| `blocks/postscript-sms-form.liquid` | Standalone SMS opt-in form theme block — addable anywhere `@theme` blocks are accepted (typically the footer); reads proxy endpoint and keyword ID from block settings |
| `blocks/postscript-bis.liquid` | SMS back-in-stock block for the PDP — loads the Postscript SDK by shop ID, renders `#ps__bis_target_container` for the SDK widget, and shows a theme fallback CTA while the SDK loads |
| `snippets/scripts.liquid` | Modified to add `@theme/postscript-sms` importmap alias pointing to `postscript-sms.js` |
| `scripts/postscript-proxy/worker/wrangler.toml` | Cloudflare Worker configuration |
| `scripts/postscript-proxy/worker/src/index.mjs` | Cloudflare Worker middleware — validates phone, adds secret key server-side, forwards to Postscript, returns `{ ok }` |
| `scripts/postscript-proxy/vercel/api/subscribe.mjs` | Equivalent Vercel serverless function |
| `scripts/postscript-proxy/proxy-local.mjs` | Local dev relay on port 8787 for QA during `shopify theme dev` |
| `scripts/postscript-proxy/SETUP.md` | Step-by-step host-decision guide with deploy commands, key sourcing, and theme settings |

---

## 2. Theme block placement

### SMS signup form (`blocks/postscript-sms-form.liquid`)
This is a standalone theme block that can be added to **any section that accepts `@theme` blocks** — the footer is the typical placement. To add it:

1. Open the Shopify admin theme editor.
2. Navigate to the section where you want the form (e.g. the Footer section).
3. Click **Add block** → choose **SMS signup form**.
4. Fill in the **Proxy endpoint URL** and **Postscript keyword ID** settings (see Section 3 below).

### SMS back in stock (`blocks/postscript-bis.liquid`)
This block belongs on the **product page** inside a section that accepts `@theme` blocks (e.g. the Product information section). To add it:

1. Open the Shopify admin theme editor on a product page.
2. Find the Product information section → click **Add block** → choose **SMS back in stock**.
3. Fill in the **Postscript shop ID** setting.

The block always renders in the DOM. The Postscript SDK populates the `#ps__bis_target_container` div when the selected variant is out of stock. A theme fallback CTA is visible by default and is hidden once the SDK widget loads.

---

## 3. Settings to configure

### SMS signup form block

| Setting | Where to find the value |
|---|---|
| **Proxy endpoint URL** (`subscribe_endpoint`) | The URL of your deployed middleware proxy — e.g. `https://mystore-sms-subscribe.workers.dev`. Deploy via `scripts/postscript-proxy/SETUP.md`. |
| **Postscript keyword ID** (`keyword_id`) | The `kw_…` string from `GET https://api.postscript.io/api/v2/keywords` authenticated with your `sk_…` key. **Not** the numeric ID in the Postscript dashboard URL. |

### SMS back in stock block

| Setting | Where to find the value |
|---|---|
| **Postscript shop ID** (`shop_id`) | Found in the Postscript dashboard under **Settings → Store**, or in the SDK script tag URL Postscript provides. |

---

## 4. Middleware deploy

The proxy middleware code lives in `scripts/postscript-proxy/` and must be deployed before the SMS signup form does anything (until then, form submissions fail gracefully with an error message).

**→ Full setup instructions: `scripts/postscript-proxy/SETUP.md`**

Summary:
1. Choose a host (first-party Shopify App, Vercel, Cloudflare Worker).
2. Edit `ALLOWED_ORIGINS` and `KEYWORD_ID` in the chosen middleware file.
3. Deploy and set `POSTSCRIPT_API_KEY=sk_…` as an environment secret (never hardcoded).
4. Copy the deployed URL into the **Proxy endpoint URL** block setting.

---

## 5. QA steps

### SMS opt-in form
1. Add the **SMS signup form** block to the footer in the theme editor.
2. Configure `subscribe_endpoint` (your proxy URL) and `keyword_id` (`kw_…`).
3. On the storefront, enter a valid US phone number and click **Subscribe**.
4. Open DevTools → Network tab — verify the POST to your proxy returns HTTP 200 with body `{"ok":true}`.
5. Log into the Postscript dashboard → **Subscribers** — confirm the subscriber is visible with the phone you entered.

### SMS back in stock
1. Add the **SMS back in stock** block to the Product information section in the theme editor.
2. Set the `shop_id` setting.
3. Navigate to a product page with an **out-of-stock** variant on the storefront.
4. Verify the `#ps__bis_target_container` div is present in the DOM and the Postscript SDK populates it with its notify-me widget.
5. If the SDK has not loaded, the fallback CTA text is visible.

### Security check
- Confirm no network request from the storefront includes an `Authorization` header.
- Confirm no `sk_` string appears in any theme file (run `grep -r 'sk_' blocks/ assets/ snippets/` from the theme root — expect zero results).
