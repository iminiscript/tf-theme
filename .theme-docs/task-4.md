# Task 4 — Native Gift with Purchase (GWP)

## What Was Built

A native, no-app gift-with-purchase system for the Horizon theme. When the cart subtotal crosses a configured spend threshold, a configured gift product is automatically added to the cart as a line marked with the `_isGWP` line-item property. A tiered progress bar shows in the cart drawer and the `/cart` page. The gift quantity is held at 1, and the gift is auto-removed if the cart drops back below the threshold.

**No third-party app is required.** This is pure theme code — Liquid, vanilla JS, and CSS.

---

## File Locations

| File | Role |
|---|---|
| `snippets/gwp-progress-bar.liquid` | Main progress bar snippet — rendered in cart drawer and cart page |
| `snippets/gwp-pdp-message.liquid` | Optional inline progress message on product pages |
| `assets/gwp.js` | Custom elements `gwp-progress-bar` and `gwp-pdp-message`; reconcile logic |
| `assets/gwp.css` | Base styles (100% CSS custom property–driven) |

### Where each is rendered

- **Cart drawer** — injected by `snippets/cart-drawer.liquid` between the items list and the summary div (inside `{% capture cart_items_children %}`, so it re-renders on Section Rendering API morphs).
- **Cart page** — injected by `sections/main-cart.liquid` inside the `{% unless cart.empty? %}` block, immediately before `.cart-page__summary`.
- **PDP** — `{% render 'gwp-pdp-message' %}` must be added to the relevant product section or block by the developer.

---

## The `_isGWP` Line-Item Property Contract

| Property | Value | Role |
|---|---|---|
| `_isGWP` | `"true"` | Marks the line as system-managed. Detected as `"true"`, `true`, `1`, or `"1"`. |
| `_gwp_tier` | `"<n>"` | Which tier/threshold added it (string). |

Leading underscore = hidden from customers in the storefront. The gift is identified by **variant id AND `_isGWP`** — a shopper's own manual add of the same product is never auto-managed.

---

## Anti-Loop Guard

The reconcile (add/remove) runs in `evaluate()` inside `gwp.js`. Because any cart mutation itself fires a `cartLinesUpdate` event, three guards prevent infinite loops:

1. **Mutation lock** (`_mutationLock`): module-level boolean set to `true` before any add/remove fetch, cleared in `finally`. `evaluate()` returns immediately if the lock is set.
2. **State memoization** (`_memo`): module-level object `{ meets, has, qty, total }`. `evaluate()` returns immediately if the computed state matches the last memo, preventing re-runs when nothing has changed.
3. **Transient-zero guard**: ignores `cart.total_price === 0` blips that appear during async cart refreshes, as long as the last known total was > 0 and fewer than 400ms have elapsed.

---

## Threshold Math

The trigger threshold is computed on the **non-gift subtotal in integer cents**:

```js
nonGiftSubtotal = items
  .filter(item => !isGwpLine(item))
  .reduce((acc, item) => acc + item.final_line_price, 0);
```

This excludes any `_isGWP`-marked lines and any $0 gift lines, preventing feedback wobbles when a normally-priced gift is made free via a Shopify automatic discount.

---

## Merchant Setup — Making the Gift Free

The theme **adds and removes the gift line only**. It never manipulates prices. The merchant must make the gift free via one of these two methods:

### Option A — $0 product/variant (simplest)
Set the gift product's price to **$0** in Shopify admin (Products → edit price). The gift is free everywhere with no extra configuration.

### Option B — Shopify automatic discount
1. Go to **Admin → Discounts → Create discount → Automatic discount**.
2. Choose **Buy X get Y** or **Amount off products**.
3. Configure it to make the gift variant free when it's in the cart.
4. Note: with a normally-priced gift, the price may show at full value in the cart drawer until checkout applies the discount. Update the progress copy to say "free at checkout" if needed.

---

## Theme Editor Settings

The GWP settings group appears at the bottom of **Online Store → Themes → Customize → Theme settings**.

| Setting | Description |
|---|---|
| **Enable gift with purchase** | Master on/off toggle. When off, no HTML or JS is emitted. |
| **Show progress on product pages** | Enables the `gwp-pdp-message` element (also requires `{% render 'gwp-pdp-message' %}` in a product section). |
| **Price basis for threshold** | Subtotal (recommended) or original pre-discount price. |
| **Gift product** | Shopify product picker — select the gift product. The first available variant is used. For multi-variant gifts, set the desired variant as the default. |
| **Gift unlock tier** | Which threshold (1–5) triggers the auto-add. |
| **Tier 1–5 thresholds ($)** | Dollar amounts. Tiers with a value of 0 are ignored. |
| **Labels** | Text shown at the start position and at each tier milestone. |
| **Progress message** | Template text using `{{ amount_away }}` and `{{ next_tier }}` placeholders. |
| **Success message** | Shown when the max tier is reached. |
| **Appearance settings** | Full control over bar height, radius, fill colour, track colour, marker colours, title, font sizes, and padding via CSS custom properties. |

---

## Known Behaviour Notes

- **Gift quantity**: The system holds the gift quantity at exactly 1. If a shopper manually changes the quantity, the next cart update will reset it to 1.
- **Out-of-stock gift**: If the configured gift variant is unavailable (sold out), the add request returns a 422 status. The system logs a `[GWP]` console warning and does not retry — the "unlocked" state is not shown until the variant becomes available.
- **Multiple instances**: The module-level `_mutationLock` and `_memo` are shared across all `gwp-progress-bar` instances on the page. This is intentional — the bar is treated as a page-level singleton, preventing concurrent conflicting mutations if both the cart drawer and cart page are rendered simultaneously.
- **Section Rendering**: The progress bar snippet is injected inside `{% capture cart_items_children %}` in both the cart drawer and cart page snippets. This means it is included in the HTML returned by Section Rendering API morphs and re-renders automatically after cart updates.
