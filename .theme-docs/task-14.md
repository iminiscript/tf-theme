# Task 14: Gift-with-Purchase (GWP) Progress Bar

## Feature Overview

Adds a live progress bar to the cart drawer that tracks the customer's spend toward a configurable threshold. When the eligible cart total crosses the threshold, the custom element automatically adds a designated free gift variant to the cart. If the total drops back below the threshold (e.g. after item removal), the gift is automatically removed. The bar re-renders on every cart mutation via the Section Rendering API so the Liquid-computed state is always authoritative.

---

## Files Created

| File | Purpose |
|---|---|
| `assets/gwp-bar.js` | Custom element (`<gwp-bar>`) that reads server-computed data attributes and POSTs to `/cart/add.json` or `/cart/change.json` to sync the gift variant, then re-renders the cart drawer via `morphSection`. |
| `snippets/gwp-bar.liquid` | Renders the `<gwp-bar>` element with all required data attributes, the progress bar track/fill UI, an accessible `role="progressbar"` wrapper, and scoped CSS via `{% stylesheet %}`. |
| `.theme-docs/task-14.md` | This reference document. |

---

## Files Modified

| File | Change |
|---|---|
| `config/settings_schema.json` | Replaced existing "Gift with purchase" settings group with the correct five settings: `gwp_enabled`, `gwp_threshold`, `gwp_gift_variant_id`, `gwp_heading`, `gwp_unlocked_text`. |
| `snippets/cart-drawer.liquid` | Added `{% render 'gwp-bar' %}` as the first child of `.cart-drawer__summary`, before `{% render 'cart-summary' %}`, inside the non-empty cart branch. |

---

## Merchant Setup Instructions

1. Open your Shopify admin and go to **Online Store → Themes → Customize**.
2. In the left panel, click **Theme settings** (the paint-brush icon).
3. Scroll to the **Gift with purchase** section.
4. Toggle **Enable gift with purchase** on.
5. Set the **Spend threshold** to the cart subtotal amount (in your store's currency) that unlocks the gift — for example, enter `50` for $50.00.
6. Paste the **Gift product variant ID** — a numeric ID found in the Shopify admin:
   - Navigate to **Products**, open the gift product, click on the specific variant.
   - The URL will contain `/variants/12345678901` — copy the numeric ID (e.g. `12345678901`).
7. Optionally customise the **Progress message** (use `[amount]` as a placeholder for the remaining spend) and the **Gift unlocked message**.
8. Save.

---

## Technical Notes

### `_gwp_gift` line item property

The gift variant is added to the cart with the line item property `_gwp_gift: '1'`. In Shopify's native cart UI (both storefront and checkout), any line item property whose key begins with an underscore (`_`) is hidden from the customer by default. This prevents the "free gift" property label from cluttering the cart display.

### Eligible total calculation

`eligible_total` is computed server-side in `snippets/gwp-bar.liquid` by summing `item.line_price` for all cart items **except** those where `item.properties._gwp_gift == '1'`. This means the threshold check is stable even when the gift is already in the cart — the gift's own value never inflates the eligible total and creates a runaway add loop.

### `connectedCallback` / `morphSection` re-render pattern

`gwp-bar.js` triggers its sync logic in `connectedCallback`. Because `morphSection` (from `@theme/section-renderer`) replaces the cart drawer's DOM with a freshly server-rendered HTML string, every cart mutation causes the `<gwp-bar>` element to be re-connected to the DOM, which re-fires `connectedCallback`. The replacement element reflects post-mutation Liquid state (e.g. `data-gift-in-cart="true"` after the gift was just added), so the next `connectedCallback` immediately sees the correct state and returns early (`shouldHaveGift === giftInCart`). This eliminates infinite sync loops without needing an explicit event listener or external state management.

### Currency subunit note

The threshold entered by the merchant (e.g. `50`) is multiplied by `100` in Liquid (`times: 100 | round`) to convert to cents for comparison with `item.line_price` (which Shopify always returns in subunits). This is correct for two-decimal currencies (USD, EUR, GBP, etc.). Merchants on zero-decimal currencies (JPY, KRW, etc.) should enter the full integer amount directly — for example, enter `5000` for ¥5,000.

### Concurrency guard

A private `#syncing` boolean field prevents re-entrant concurrent executions of the sync method. If `connectedCallback` fires again while a fetch is in flight (e.g. due to a rapid cart update), the second call returns early. The subsequent `morphSection` from the in-flight request will re-connect the element with updated state and the sync will re-run at that point if needed.
