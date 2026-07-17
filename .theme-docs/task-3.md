# Task 3 — Native Build-Your-Own-Bundle (BYOB) Page

## Task Goal

Implement a **3-slot, no-app, native Shopify bundle builder** on the Horizon theme. Shoppers choose one product per slot (each sourced from a merchant-configured Shopify collection), pick a variant, see a live discounted price, and add all three as a single bundle to the cart via one `/cart/add.js` request. Cart renders the bundle as ONE grouped row.

---

## Files Created / Modified

| File | Action | Description |
|---|---|---|
| `assets/bundle-builder.css` | Created | Neutral base styles for builder page and cart bundle row; all colours use theme CSS custom properties |
| `assets/bundle-builder.js` | Created | ES module — `BundleShowcaseComponent` (slot orchestration, SRA product swap, variant selection) and `BundleAddToCartComponent` (live pricing, bundle ATC) |
| `assets/bundle-cart-item.js` | Created | ES module — `BundleCartRowComponent` (quantity + remove for cart bundle row via `/cart/update.js`) |
| `blocks/bundle-collection.liquid` | Created | Global theme block — product thumbnail picker; dispatches `bundle:product-selected`; root is `<bundle-collection-component>` |
| `blocks/bundle-add-to-cart.liquid` | Created | Global theme block — shared ATC; root is `<bundle-add-to-cart-component>` with price refs and ATC button |
| `sections/bundle-hero.liquid` | Created | Intro section — heading, optional subheading, step indicators, optional "starting at" label; loads `bundle-builder.css` |
| `sections/bundle-showcase.liquid` | Created | One bundle slot — resolves product (SRA context or default_product), renders media/title/price/variants, renders blocks via `{% content_for 'blocks' %}`; loads `bundle-builder.css` + `bundle-builder.js` |
| `snippets/cart-bundle-item.liquid` | Created | Grouped bundle cart row (`<tr>`) — single image, title, contents list, price, quantity controls |
| `snippets/cart-products.liquid` | Modified | Added `rendered_bundles` tracking before the items loop; bundle lines render via `cart-bundle-item.liquid` (first occurrence only); already-rendered bundle IDs are silently skipped; second loop skips bundle lines for disclosure tooltips |
| `templates/page.bundle-builder.json` | Created | Net-new page template — bundle-hero + 3 × bundle-showcase; ATC block is in the 3rd showcase |
| `.theme-docs/task-3.md` | Created | This document |

---

## `_bundle_*` Cart Contract

**These 8 property names must be identical (verbatim) on every cart line in the bundle.**  
Leading underscores make them hidden in Shopify's default line-item display.

| Property | Type | Value / Rule |
|---|---|---|
| `_bundle_type` | string | Always `"kit"` — the grouping marker |
| `_bundle_ids` | string | Comma-joined **variant IDs** of every line in the bundle, e.g. `"44335,44336,44337"`. **This is the grouping key** — identical on every line |
| `_bundle_title` | string | Human label, e.g. `"Boot + Pant + Jacket"` |
| `_bundle_discount_percentage` | number | Integer percentage, e.g. `10` |
| `_bundle_regular_price` | integer | Sum of selected variant prices **in cents** |
| `_bundle_discounted_price` | integer | `Math.floor(regular * (100 − discount) / 100)` **in cents** |
| `_bundle_image` | string | CDN URL for the cart row image (from `bundle_cart_image` setting or empty) |
| `_bundle_link` | string | URL back to the bundle builder page (default: `window.location.pathname`) |

**Rules:**
- All values must be identical across every line in one bundle.
- Prices are **integer cents** (never floats/dollars).
- The add payload is one `/cart/add.js` POST with an `items` array — never N separate requests.
- Quantity/remove uses `/cart/update.js` with an `updates` object keyed by **variant ID** (not line index).

---

## Discount Enforcement Requirement

> **The bundle discount is display-only in the theme.**  
> The theme shows the discounted price and stores it in `_bundle_discounted_price`. **Shopify does NOT charge the discounted price at checkout** based on a line-item property.

To enforce the discount at checkout, the merchant must choose **one** of:

### Option A — Shopify Automatic Discount (no code, no app)
1. Go to Shopify Admin → Discounts → Create → Automatic.
2. Set the same percentage as the section's `discount_percentage` setting.
3. Scope it to the collections used in the bundle slots.
4. **Keep both values in sync**: if the section setting is 10%, the automatic discount must also be 10%.

### Option B — Shopify Function / Cart Transform (requires a custom app extension)
1. Build or install a Cart Transform function that reads `_bundle_type: "kit"` and `_bundle_discount_percentage` from line properties.
2. The function applies the exact discount per bundle group at checkout.
3. The property names in the cart contract above are the API the Function reads — keep them stable.

**Without one of these, the cart shows the discount but checkout charges full price.**

---

## Slot Configuration (Merchant Instructions)

1. **Assign the template** — in Shopify Admin → Pages, select the page and set the template to `page.bundle-builder`.
2. **Configure each slot** — in the theme editor, click a Bundle Showcase section and set:
   - **Product collection** — the pool of products shoppers can pick from in this slot.
   - **Default product** — the product shown on initial load.
   - **Slot label** — the step heading (e.g. "1. Pick your top").
3. **Add or remove slots** — add more Bundle Showcase sections to create additional slots; remove sections to reduce the count. The JS automatically counts `bundle-showcase-component` elements on the page.
4. **ATC block** — the Bundle Add to Cart block should be placed in the **last** showcase section. Its `discount_percentage` setting must match the enforcement discount.
5. **Bundle cart image** — optionally set an image in the ATC block's settings to use as the bundle's cart row image.

---

## Follow-up Considerations

- **Tiered discounts** — add a discount tier setting (e.g., JSON-encoded tiers) to the ATC block; resolve the tier from item count; keep enforcement discount in sync.
- **Availability re-check at add time** — the current JS re-checks `variant.available` before posting; for high-demand items, consider a `/products/{handle}/variants/{id}.json` re-fetch at click time.
- **SessionStorage prefill** — persist slot selections in `sessionStorage` keyed by `sectionId`; rehydrate via the same `updateSlot()` + variant validation path on page load.
- **URL prefill** — support `?slot1=handle&slot2=handle&slot3=handle` query params to deep-link into a pre-configured bundle; useful for marketing campaigns.
- **A/B testing** — the section settings are theme-editor-configurable; different discount percentages can be tested without code changes.
- **N-slot expansion** — adding more Bundle Showcase sections automatically increases the slot count; the JS queries all `bundle-showcase-component` elements, so N-slot bundles work without code changes.
- **Duplicate bundle deduplication** — two identical bundles in the cart share the same `_bundle_ids` and group into one row with quantity 2. To keep them separate, append a per-add nonce to `_bundle_ids` (and keep it identical across that bundle's own lines).
