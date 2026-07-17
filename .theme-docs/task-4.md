# Task 4 — Native Gift-with-Purchase (GWP) Progress Bar

## What Was Built

A fully native gift-with-purchase feature that:

1. **Auto-adds a configured free gift** to the cart when the merchant's spend threshold is met.
2. **Auto-removes the gift** if the cart drops below the threshold.
3. **Locks gift quantity at 1** — re-adds or corrects if the shopper tampers with it.
4. **Renders a progress bar** ("spend $X more for your free gift") in the cart drawer and cart page, with an initial server-side paint (no flash-of-blank) and live JS updates.
5. **Optional PDP message** — shows the same spend-goal message on product pages (toggled independently).
6. **All settings merchant-configurable** from Theme Editor > Gift with purchase.

---

## Files Created

| File | Purpose |
|---|---|
| `assets/gwp.js` | Custom elements + reconcile engine (add/remove/fixQty + anti-loop guards) |
| `assets/gwp.css` | Base styles; all colors/sizes driven by CSS custom properties from settings |
| `snippets/gwp-progress-bar.liquid` | Progress bar markup with Liquid first-paint + JS hydration |
| `snippets/gwp-pdp-message.liquid` | Optional PDP spend-goal message (display only) |

## Files Modified

| File | Change |
|---|---|
| `snippets/cart-drawer.liquid` | Added `{% render 'gwp-progress-bar' %}` inside `.cart-drawer__summary`, before `cart-summary` |
| `sections/main-cart.liquid` | Added `{% render 'gwp-progress-bar' %}` in the `unless cart.empty?` block, before `.cart-page__summary` |
| `snippets/scripts.liquid` | Added `"@theme/gwp"` entry to the importmap |
| `config/settings_schema.json` | Appended GWP settings group (t:names.gwp) with all behavior + appearance settings |
| `locales/en.default.schema.json` | Added all `t:` keys for the GWP settings group (names.gwp, content.gwp_behavior, content.gwp_appearance, settings.gwp_*) |

---

## Merchant Setup Instructions

1. Go to **Online Store → Themes → Customize** (or **Theme Editor**).
2. In the left panel, navigate to **Theme settings → Gift with purchase**.
3. Set **Gift product** — pick the product to auto-add as the free gift.
   - **The gift must be free at checkout.** Two supported methods:
     - **Option A (simplest):** Price the gift product/variant at **$0** in Shopify admin.
     - **Option B:** Keep the gift at its normal price and create a Shopify **automatic "free gift" discount** (Discounts → Create discount → Buy X get Y / amount off) that zeroes the gift price at checkout.
   - The theme only adds/removes the line item — it never manipulates prices.
4. Set **Spend threshold (dollars)** — the subtotal (excluding the gift itself) that must be reached for the gift to be added.
5. Customize the **Progress prefix text** (e.g. "You're"), **Progress suffix text** (e.g. "away from your free gift"), and **Success message** (e.g. "You've unlocked your free gift!").
6. Enable the **Enable gift with purchase** toggle.
7. Optionally enable **Show PDP message** and render `{% render 'gwp-pdp-message' %}` on your product template.

---

## The `_isGWP` Line-Item Property Contract

Every auto-added gift line carries the hidden line-item property:

```json
{ "_isGWP": "true" }
```

Leading underscore = Shopify hidden property (not shown to shoppers at checkout).

**Why this matters:**
- The gift is identified by **variant id + `_isGWP`**. A shopper who manually adds the same product (without the property) will **never** have it auto-removed.
- The threshold is computed on the **non-GWP subtotal** (sum of `final_line_price` for items where `_isGWP !== 'true'`), not raw `cart.total_price`. This prevents a feedback loop when the gift has a catalog price (Option B setup).

---

## Anti-Loop Reconcile Guard

The reconcile evaluates on every cart change (including changes the reconcile itself makes). Without protection, this creates an infinite loop. Two guards prevent it:

### 1. Mutation Lock (`_mutating`)

```javascript
this._mutating = true; // set before any /cart/add.js or /cart/change.js call
try { await fetch(...) } finally { this._mutating = false; }
```

`evaluate()` returns immediately if `_mutating === true`, so concurrent or overlapping mutations are skipped.

### 2. State Memoization (`_lastState`)

```javascript
const newState = { meets, has, qty, total };
if (this._lastState && /* all four values match */ ) {
  this._paintBar(); return; // no mutation needed
}
this._lastState = newState;
```

After a mutation the state cache is reset to `null`, so the following evaluate re-reads the cart and confirms the new state. Once the state is confirmed stable, further events cause an early return.

### 3. Transient-Zero Guard

During async cart refreshes, `total_price` can briefly read `0`. The guard ignores a zero total if the last known total was > 0 and fewer than 400ms have elapsed.

---

## Scope Limitations (by design)

- **One gift, one threshold.** No multi-tier thresholds or tiered discounts.
- The theme does **not** author the Shopify automatic discount — the merchant sets that up in Shopify admin.
- The theme does **not** zero prices client-side — making the gift free is entirely the merchant's responsibility (Option A or B above).
- `gwp.js` and `gwp.css` are **never loaded globally**. They load only when the `gwp-progress-bar` or `gwp-pdp-message` snippet is rendered (cart drawer, cart page, or PDP).
