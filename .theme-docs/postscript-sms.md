# Postscript SMS Integration — Handoff Document

## What Was Built

This integration adds two Postscript SMS features to the Horizon theme:

1. **Footer SMS opt-in form** — a phone number form in the footer that subscribes
   shoppers to Postscript SMS marketing via a first-party proxy
2. **PDP SMS back-in-stock** — loads the Postscript SDK on product pages and renders
   its notify-me-by-text form for out-of-stock variants
3. **Proxy middleware** — Cloudflare Worker + Vercel function + local dev relay shipped
   into the theme repo for the merchant/dev to deploy

The secret Postscript API key (`sk_...`) **never touches theme code** — the theme POSTs
credential-free JSON `{ phone_number, keyword_id, origin }` to a first-party proxy that
adds the key server-side.

---

## Files Created / Modified

| File | Role |
|---|---|
| `assets/postscript-sms.js` | Custom element `<postscript-sms-form>` — validates phone, POSTs to proxy, handles success/error UI |
| `snippets/postscript-sms-form.liquid` | HTML markup for the SMS opt-in form (rendered by the footer block) |
| `blocks/_postscript-sms.liquid` | Footer block — renders the form snippet, loads the JS, exposes settings |
| `blocks/_postscript-bis.liquid` | PDP block — loads Postscript SDK, renders BIS container + fallback CTA |
| `sections/footer.liquid` | **Modified** — added `_postscript-sms` to the schema blocks array |
| `snippets/scripts.liquid` | **Modified** — added `@theme/postscript-sms` importmap alias |
| `scripts/postscript-proxy/worker/wrangler.toml` | Cloudflare Worker config |
| `scripts/postscript-proxy/worker/src/index.mjs` | Cloudflare Worker source (holds no secret) |
| `scripts/postscript-proxy/vercel/api/subscribe.mjs` | Vercel serverless function |
| `scripts/postscript-proxy/proxy-local.mjs` | Local dev relay (QA only, not for production) |
| `scripts/postscript-proxy/SETUP.md` | Full deployment guide for the proxy |

---

## Three Settings Merchants Must Configure in the Theme Editor

After deploying the proxy (see `scripts/postscript-proxy/SETUP.md`), the merchant
must set these values in **Online Store → Themes → Customize**:

| Block | Setting | Where to find it |
|---|---|---|
| **SMS signup** (footer) | **Proxy endpoint URL** | Your deployed proxy URL, e.g. `https://<store>-sms-subscribe.workers.dev` |
| **SMS signup** (footer) | **Postscript keyword ID (kw_...)** | Postscript API: `GET /api/v2/keywords` — use the `kw_...` value, NOT the numeric dashboard ID |
| **SMS back-in-stock** (PDP) | **Postscript shop ID (public)** | Postscript dashboard → Settings → Shop |

> **Important:** The SMS form is completely inert until the Proxy endpoint URL is set.
> No error is shown to the user — it simply does nothing. Do not launch without configuring this.

---

## Deploy the Proxy First

See **`scripts/postscript-proxy/SETUP.md`** for the full guide.

Quick summary:
- **Cloudflare Worker (default):** `cd scripts/postscript-proxy/worker && wrangler deploy && wrangler secret put POSTSCRIPT_API_KEY`
- **Vercel:** push `scripts/postscript-proxy/vercel/` and set `POSTSCRIPT_API_KEY` env var
- **Local dev:** `POSTSCRIPT_API_KEY=sk_... node scripts/postscript-proxy/proxy-local.mjs`

---

## QA Steps

### Footer SMS Opt-in

1. Open the storefront footer
2. Enter a valid US 10-digit phone number (e.g. `2125551234`) and submit
3. Verify the network request returns `{"ok": true}`
4. Log into the Postscript dashboard and confirm the subscriber appears
5. Verify that an invalid phone number (e.g. `123`) shows an inline error message
6. Verify that the success state disables the input and submit button

### PDP SMS Back-in-Stock

1. Navigate to a product page that has an out-of-stock variant
2. Select the out-of-stock variant
3. Verify `<div id="ps__bis_target_container">` is present in the DOM
4. Verify the fallback CTA text (default: "Notify me via text when back in stock")
   is visible before/if the SDK populates the container
5. After the Postscript SDK widget loads and populates the container,
   verify the fallback CTA is hidden (CSS `:has()` rule)

---

## Known Gotchas

1. **`kw_...` vs numeric ID** — The Postscript dashboard URL shows a numeric ID.
   The v2 API requires the `kw_...` string ID from `GET /api/v2/keywords`. Using
   the numeric ID causes silent failures — the proxy returns `{ok:false}`.

2. **CORS must match exact origin** — For Cloudflare Worker and Vercel proxies,
   `ALLOWED_ORIGINS` in the proxy source must include the exact storefront origin
   with `https://` (e.g. `https://mystore.myshopify.com`). A Shopify App Proxy
   avoids this issue entirely (same-origin).

3. **Form is inert until proxy deployed** — If `Proxy endpoint URL` is blank,
   the form submits and does nothing. No error is logged. Always configure this
   setting before launch.

4. **US-only phone regex** — The validation pattern `/^[2-9]\d{2}[2-9]\d{2}\d{4}$/`
   accepts US 10-digit numbers only. For international storefronts, update the regex
   in both `assets/postscript-sms.js` and the proxy source file.

5. **BIS block requires manual placement** — The `_postscript-bis` block must be
   added to `_product-details` via the theme editor (between variant-picker and
   buy-buttons). It cannot be pre-configured via template JSON per plugin scope rules.

6. **SDK loads on every product page** — The Postscript SDK script (`sdk.bundle.js`)
   loads whenever the BIS block is present, regardless of stock status. The
   merchant can choose to only place the block on product pages where BIS is needed,
   or accept the small script overhead globally on product pages.
