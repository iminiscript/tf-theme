# Task 10 — Postscript SMS Integration

## Overview

Adds two Postscript SMS features to the Horizon theme:

1. **Footer SMS opt-in form** — a phone number form in the footer that subscribes shoppers via a first-party proxy server. No secret key ever enters theme code.
2. **SMS back-in-stock (BIS) on the product page** — when a selected variant is out of stock, the Postscript SDK renders a notify-me-by-text widget in the buy-box. A theme fallback CTA is always visible until the SDK renders its own widget.

---

## Files Created

| File | Purpose |
|------|---------|
| `assets/postscript-sms.js` | `PostscriptSmsForm` custom element — validates phone, POSTs credential-free JSON to proxy, shows success/error |
| `snippets/postscript-sms-form.liquid` | Footer form snippet — renders `<postscript-sms-form>` with data attributes from settings; gated on configured state |
| `blocks/postscript-sms-signup.liquid` | Footer block — wraps the form snippet with an optional heading and padding settings |
| `.theme-docs/task-10.md` | This file |

---

## Files Modified

| File | Change |
|------|--------|
| `config/settings_schema.json` | Appended "Postscript SMS" settings group with three public credentials |
| `sections/footer.liquid` | Added `{"type": "postscript-sms-signup"}` to schema blocks array |
| `sections/footer-group.json` | Added `sms_signup` block entry and appended it to `block_order` in the `footer_m9NzUG` section |
| `snippets/scripts.liquid` | Added `@theme/postscript-sms` importmap alias pointing to `postscript-sms.js` |
| `blocks/buy-buttons.liquid` | Added BIS container, Postscript SDK loader, inline variant-change listener, and `.ps-bis` stylesheet — all gated on `settings.postscript_shop_id != blank` |

---

## Theme Settings Required

Navigate to **Customize > Theme settings > Postscript SMS** and fill in:

| Setting ID | Label | Value |
|------------|-------|-------|
| `postscript_shop_id` | Shop ID | Your Postscript shop ID (from the Postscript dashboard). Used to load the BIS SDK. |
| `postscript_subscribe_endpoint` | Subscribe endpoint URL | The URL of your deployed proxy server (see Merchant Setup below). |
| `postscript_keyword_id` | Keyword ID (kw_...) | The `kw_...` API identifier from `GET /api/v2/keywords` — **not** the numeric dashboard ID. |

---

## Merchant Setup Steps

### 1. Deploy the proxy server

The Postscript subscriber API requires a secret `sk_...` key, which **must never appear in theme code**. You need a first-party proxy server that:

- Accepts `POST { phone_number, keyword_id, origin }` (JSON, no auth header required from the browser)
- Adds `Authorization: Bearer sk_...` server-side
- Forwards to `https://api.postscript.io/api/v2/subscribers`
- Returns `{ ok: true | false }`

Options: Cloudflare Worker, Vercel Edge Function, or a Shopify App Proxy. Example Cloudflare Worker:

```js
export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }
    const body = await request.json();
    const phone = String(body.phone_number || '').replace(/\D/g, '');
    const upstream = await fetch('https://api.postscript.io/api/v2/subscribers', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.POSTSCRIPT_API_KEY}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ phone_number: phone, keyword_id: body.keyword_id, origin: body.origin }),
    });
    return Response.json({ ok: upstream.ok }, {
      status: upstream.ok ? 200 : 502,
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  },
};
```

Store `POSTSCRIPT_API_KEY = sk_...` as a secret environment variable in your Worker — **never** commit it or put it in the theme.

### 2. Configure the three public theme settings

Once the proxy is deployed, enter its URL and the two public Postscript identifiers in **Customize > Theme settings > Postscript SMS**.

### 3. Verify the Keyword ID format

Use the `kw_...` identifier returned by `GET https://api.postscript.io/api/v2/keywords` (authenticated with your `sk_...` key). The numeric ID visible in the Postscript dashboard URL (`/keywords/397454`) will cause a "Not Found" error from the Postscript API.

### 4. Add the SMS signup block to the footer

In the theme editor, go to the Footer section and add the **SMS signup** block. The form is hidden in the editor until both `postscript_subscribe_endpoint` and `postscript_keyword_id` are set in theme settings.

---

## Architecture Notes

### Proxy contract

```
POST {postscript_subscribe_endpoint}
Content-Type: application/json

{ "phone_number": "5551234567", "keyword_id": "kw_...", "origin": "website" }

→ { "ok": true | false }
```

No `Authorization` header is ever sent from the browser. The proxy adds it server-side.

### BIS (back-in-stock)

- The Postscript SDK is loaded via `<script async src="https://sdk.postscript.io/sdk.bundle.js?shopId=...">` on product pages only (gated by `settings.postscript_shop_id != blank` inside `blocks/buy-buttons.liquid`).
- `#ps__bis_target_container` is the SDK's injection point. It is hidden when the selected variant is in stock (`ps-bis--hidden` class) and visible when out of stock, based on the `can_add_to_cart` Liquid variable at render time.
- A theme fallback CTA ("Notify me via text when back in stock") is always rendered alongside the SDK container. A `MutationObserver` hides it once the SDK injects its own widget.
- An inline script listens for `variant:updated` CustomEvents on `document` to toggle BIS visibility when the shopper changes variants without a page reload.

### Security

- `sk_...` API key: **never** in theme code, never in template JSON, never in any Liquid file. Server-side only.
- The JS module (`assets/postscript-sms.js`) contains no `Authorization` header and no `sk_` string.
- Phone number is stripped of non-digits (`replace(/\D/g, '')`) before being sent to the proxy.
