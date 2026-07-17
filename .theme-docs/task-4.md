# Task 4 — Native Gift-With-Purchase (GWP) Progress Bar

## Overview

A native gift-with-purchase feature that:
- Displays a progress bar toward a single spend threshold in the **cart drawer** and **cart page**.
- Optionally shows a mirror message on **product detail pages (PDP)**.
- Automatically **adds** one configured gift product when the threshold is met.
- Automatically **removes** the gift if the cart drops below the threshold.
- Holds the gift quantity at **1** (fixes it if the shopper tampers with it).
- Protects the reconcile loop with a **mutation lock + state memoization** guard to prevent infinite loops.

Exactly **one gift** and **one spend threshold** — no tiers, no tiered discounts.

---

## Files Created

| File | Purpose |
|---|---|
| `assets/gwp.js` | GwpProgressBar and GwpPdpMessage custom elements + GwpManager singleton (gift add/remove reconcile) |
| `assets/gwp.css` | Neutral base styles consumed via CSS custom properties set inline by the Liquid snippet |
| `snippets/gwp-progress-bar.liquid` | Renders `<gwp-progress-bar>` with Liquid-computed initial state; loads assets |
| `snippets/gwp-pdp-message.liquid` | Optional PDP mirror message (`<gwp-pdp-message>`) |

## Files Modified

| File | Change |
|---|---|
| `config/settings_schema.json` | Appended "Gift with purchase" settings group |
| `snippets/cart-drawer.liquid` | Injected `{% render 'gwp-progress-bar' %}` at the top of `.cart-drawer__summary` (non-empty cart branch, inside `cart_items_children` capture) |
| `sections/main-cart.liquid` | Injected `{% render 'gwp-progress-bar' %}` inside `{%- unless cart.empty? -%}`, between `.cart-page__items` and `.cart-page__summary` |

---

## Merchant Setup

### 1. Enable the feature
Go to **Theme Editor → Gift with purchase** and toggle **Enable gift with purchase** to ON.

### 2. Configure the gift product
Use the **Gift product** picker to select the product that should be given as a free gift.

> **IMPORTANT — the gift must be made free by you (the merchant), not the theme:**
>
> - **Option A (simplest):** Price the gift product/variant at **$0** in Shopify admin. It will be free everywhere automatically.
> - **Option B:** Keep the gift at its normal price and create a **Shopify automatic "free gift" discount** in the Shopify Discounts admin that makes it free at checkout (e.g. a "Buy X get Y free" automatic discount).
>
> **The theme never manipulates prices.** If neither option is configured, the gift will be added at full price.

### 3. Set the spend threshold
Enter the **Spend threshold (dollars)** — e.g. `50` means the customer must spend $50 (excluding the gift) to unlock the free gift.

### 4. Customize messaging and appearance
All labels, colors, font sizes, bar height, corner radius, and padding are configurable from the theme editor.

### 5. Optional PDP message
Enable **Show message on product pages** and add `{% render 'gwp-pdp-message' %}` to the product template section where you want the message to appear.

---

## Key Settings

| Setting ID | Type | Description |
|---|---|---|
| `enable_gwp` | checkbox | Master on/off toggle. When off, renders nothing and the gift manager does not run. |
| `enable_gwp_pdp` | checkbox | Toggle the optional PDP mirror message. |
| `gwp_product` | product | The gift product (variant resolved automatically). |
| `gwp_threshold` | number | Spend threshold in dollars. |
| `gwp_progress_prefix` | text | Text before the computed remaining amount (e.g. "You are"). |
| `gwp_progress_text` | text | Text after the amount (e.g. "away from your free gift"). |
| `gwp_success_text` | text | Message shown once the threshold is met. |
| `gwp_title` | text | Heading shown above the progress bar. |
| `gwp_title_size` | range | Title font size in px (10–28, step 2). |
| `gwp_title_color` | color | Title color. |
| `gwp_text_size` | range | Message font size in px (10–22, step 2). |
| `gwp_text_color` | color | Message color. |
| `gwp_bg_color` | color | Wrapper background color. |
| `gwp_track_color` | color | Progress bar track (unfilled) color. |
| `gwp_fill_color` | color | Progress bar fill color. |
| `gwp_bar_height` | range | Bar height in px (4–24, step 2). |
| `gwp_bar_radius` | range | Bar corner radius in px (0–50, step 2). |
| `gwp_padding` | range | Wrapper padding in px (0–40, step 4). |

---

## Architecture Notes

### `_isGWP` line-item property contract
The auto-added gift line carries `properties: { _isGWP: 'true' }`. The manager detects the managed gift by **variant id AND `_isGWP`** — so a shopper's own manual add of the same product is never auto-removed.

### Anti-loop guard (CRITICAL)
Adding/removing the gift changes the cart, which fires a cart update, which would re-run the reconcile → infinite loop. Two mechanisms prevent this:

1. **Mutation lock (`_mutating` flag):** Set to `true` before any `/cart/add.js` or `/cart/change.js` call; cleared in a `finally` block. `evaluate()` returns immediately if `_mutating` is true.
2. **State memoization (`_lastState`):** Caches `{ meets, has, qty, total }` from the last evaluation. If the state is identical to the prior run, `evaluate()` returns early (still updates bar display).

### Transient zero guard
During async cart refreshes, `cart.total_price` can briefly read `0`. If the last known total was `> 0` and fewer than 400ms have elapsed, the update is skipped to prevent the gift from being wrongly removed and the bar flashing to 0%.

### Threshold math in cents
All logic operates on **integer cents**. The threshold from settings (`gwp_threshold`, in dollars) is converted with `| times: 100` in Liquid and `* 100` (via data attribute) in JS. The non-GWP subtotal is computed by summing `item.final_line_price` for all lines where `properties._isGWP` is not `'true'`/`true`/`'1'`/`1`.

### StandardEvents.cartLinesUpdate wiring
`gwp.js` listens for cart changes via `document.addEventListener(StandardEvents.cartLinesUpdate, ...)` imported from `@shopify/events` (already in the theme importmap at `https://cdn.shopify.com/storefront/standard-events.js`).

### Asset loading
`gwp.js` and `gwp.css` are loaded only from inside `snippets/gwp-progress-bar.liquid` (and `snippets/gwp-pdp-message.liquid`), guarded by `unless content_for_header contains 'gwp.js'`. They are **never** loaded globally from `layout/theme.liquid`.

### Section Rendering API compatibility
The `{% render 'gwp-progress-bar' %}` call is placed inside the `cart_items_children` capture block in both `snippets/cart-drawer.liquid` and `sections/main-cart.liquid`. This means the bar is included in the HTML morphed by the Section Rendering API on every cart update, and the `gwp-progress-bar` custom element re-connects and re-reads its data attributes correctly.
