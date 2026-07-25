# Task 14 – Gift with Purchase Progress Bar

## Overview

Adds a live gift-with-purchase (GWP) progress bar system to the Horizon theme. A configured
gift variant is automatically added to (or removed from) the cart when the non-gift subtotal
crosses a merchant-configured threshold. The progress bar is rendered server-side (SSR) for
the initial page load and updated client-side via `gwp-manager.js` after every cart mutation
— no page reload required.

Features:
- Progress bar in the cart drawer, /cart page, and product pages
- Auto-add / auto-remove of a $0 gift variant
- Locked gift line row: no quantity stepper, no remove button, "Free gift" badge
- Merchant-controlled settings in the theme editor (Settings → Gift with purchase)

---

## Files Changed

| File | Action | Description |
|---|---|---|
| `config/settings_schema.json` | modified | Appended "Gift with purchase" settings group with 7 settings |
| `config/settings_data.json` | modified | Added default values for all 6 non-picker GWP settings under `current` |
| `snippets/gwp-progress-bar.liquid` | created | Reusable SSR progress bar snippet; accepts optional `context` param |
| `assets/gwp-manager.js` | created | Plain custom element managing live add/remove logic and bar updates |
| `snippets/cart-products.liquid` | modified | Gift row detection, Free-gift badge, locked qty/remove controls |
| `snippets/cart-drawer.liquid` | modified | Renders progress bar + `<gwp-manager>` element + script tag |
| `sections/main-cart.liquid` | modified | Renders progress bar before cart items on /cart page |
| `sections/product-information.liquid` | modified | Renders progress bar below buy-button block area |

---

## Merchant Setup

1. Go to **Online Store → Themes → Customize → Settings → Gift with purchase**.
2. Create a product in Shopify with a single variant priced at **$0** (the gift item).
3. Set **Gift product** to that product.
4. Set **Spend threshold** (e.g. $50).
5. Customize the progress and unlocked messages; the token `$AMOUNT` in the progress
   message is replaced with the formatted remaining amount.
6. Pick bar fill and track colors.
7. Toggle **Enable gift with purchase** to `true` and save.

> **Important:** The gift product must have a $0 price and ideally be a hidden/draft
> product so customers cannot add it directly. The manager uses `settings.gwp_product.variants.first.id`
> so only the first variant is used — create a single-variant gift product.

---

## Architecture

### Event Flow

```
Customer changes cart quantity / adds product
  → CartItemsComponent (or product-form.js) dispatches CartLinesUpdateEvent via StandardEvents.cartLinesUpdate
  → gwp-manager._scheduleCheck() is triggered (debounced 400 ms)
  → _runCheck() → _checkAndUpdateGift()
    → fetch /cart.js                          (authoritative cart state)
    → _findGiftLine()                         (locate gift line by variant_id)
    → _nonGiftSubtotal()                      (total_price minus gift line price)
    → _updateAllBars(subtotal)                (update all [data-gwp-progress-bar] elements)
    → decide: shouldHaveGift vs hasGift
    → if mismatch:
        set _gwpOperation = true
        _addGift() or _removeGift()
        _rerenderSections()                   (fetch /?sections=cart-drawer-section[,main-cart])
        morphSection(sectionId, html, {mode:'hydration'})   (patch DOM, reconnects custom elements)
        re-fetch /cart.js → _updateAllBars()  (final sync)
        clear _gwpOperation
```

### Section Re-render

After a gift add/remove, `gwp-manager` fetches:
```
GET /?sections=cart-drawer-section[,main-cart]
```
and calls `morphSection` from `@theme/section-renderer` for each section. This preserves
open state (drawer remains open, form focus is not lost) while reflecting the new cart HTML.
After `morphSection` recreates the `<gwp-manager>` element, its `connectedCallback` runs
the initial check again — which is harmless because the gift state is already correct.

---

## Race-Condition Guards

| Guard | Mechanism |
|---|---|
| Rapid quantity changes | 400 ms debounce via `_pendingTimer` — only the last event in a burst triggers a check |
| Concurrent checks | `_checking` boolean; if true, reschedule rather than run a second check in parallel |
| Duplicate gift add | `_gwpOperation` boolean; `_scheduleCheck` returns immediately while a cart mutation is in flight |
| Re-entrancy on reconnect | `disconnectedCallback` clears the timer and listener; new `connectedCallback` starts fresh |
| Double-add race | `_addGift` re-fetches `/cart.js` and exits early if the gift line already exists |

---

## Known Limitations

- **First variant only**: `settings.gwp_product.variants.first.id` is always used. Multi-variant
  gift products will always target variant 1. Configure a single-variant $0 gift product.
- **Gift price must be $0**: The GWP logic does not validate the gift price. A non-zero price
  product will still be added but will affect cart totals.
- **morphSection import**: `morphSection` is imported from `@theme/section-renderer`
  (maps to `assets/section-renderer.js`). A `try/catch` fallback writes `innerHTML` directly
  if `morphSection` throws, which reconnects custom elements via `connectedCallback`.
- **Currency formatting**: Uses `formatMoney` from `@theme/money-formatting` with
  `data-money-format` and `data-currency` attributes populated via Liquid. Falls back to
  simple `(cents/100).toFixed(2)` if the import or call fails.
- **Product page bar is read-only**: The GWP bar on product pages updates after add-to-cart
  (gwp-manager is in the cart drawer, which re-renders and calls `_updateAllBars` on all
  `[data-gwp-progress-bar]` elements including those on the product page).

---

## Acceptance Test Steps

1. Enable GWP in theme settings with threshold = $50, configure a $0 gift product.
2. Open the cart drawer with an empty cart — no progress bar visible (cart is empty).
3. Add items totaling < $50 — progress bar shows with correct remaining amount.
4. Add items until total ≥ $50 — gift line appears in drawer with "Free gift" badge,
   no quantity stepper, no remove button; bar shows 100% / unlocked message.
5. Reduce cart to < $50 — gift line disappears; bar resets to partial fill.
6. Make rapid quantity changes (faster than 400 ms) — exactly one gift line at quantity 1.
7. On a product page with GWP enabled — add a product and verify bar message updates.
8. Navigate to /cart page — progress bar renders above cart items, gift row is locked.
