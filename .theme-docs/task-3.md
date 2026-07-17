# Task 3 — Native Build-Your-Own-Bundle (BYOB) Page

## Summary

Built a native, no-app 3-slot bundle builder page using Shopify Online Store 2.0 theme blocks.
Shoppers pick one product per slot from merchant-defined collections, choose a variant, see a live
discounted price, and add all picks as a single grouped bundle to the cart. No third-party apps
required.

---

## File Reference

### New files created

| File | Purpose |
|---|---|
| `assets/bundle-builder.css` | Scoped base styles for all bundle UI: hero, showcase, collection picker, ATC button, cart row. Uses theme design tokens (`--color-*-rgb`, `--font-*--family`) for zero-friction brand adaptation. |
| `assets/bundle-builder.js` | Self-contained ES module defining four vanilla custom elements: `BundleShowcaseComponent`, `BundleCollectionComponent`, `BundleAddToCartComponent`, `BundleCartQuantityComponent`. Also defines the `window.BundleBuilder` singleton. |
| `snippets/cart-bundle-item.liquid` | Renders one grouped `<tr>` bundle row inside the cart's `<tbody>`. Delegates to the three sub-snippets below. Also loads bundle-builder.css/js so the cart page works without a showcase section. |
| `snippets/bundle-cart-options.liquid` | Renders the constituent picks list (`Product — Variant`) for a bundle cart row by matching `_bundle_ids` across `cart.items`. |
| `snippets/bundle-cart-price.liquid` | Renders regular price (struck through) + discounted price + "You save" line, multiplied by bundle quantity. |
| `snippets/bundle-cart-quantity.liquid` | Renders the `<bundle-qty-component>` stepper + remove button. JS updates all member lines atomically via `/cart/update.js`. |
| `blocks/bundle-collection.liquid` | Theme block (type: `bundle-collection`). Renders a product thumbnail grid from the parent section's collection. Clicking a thumb dispatches `bundle:product-selected` for a Section Rendering API swap. |
| `blocks/bundle-add-to-cart.liquid` | Theme block (type: `bundle-add-to-cart`). Shared ATC — place once (typically in the last showcase). Subscribes to `window.BundleBuilder`; enables when all slots are filled. |
| `sections/bundle-hero.liquid` | Intro section: heading, optional subheading, optional step-indicator strip, optional "Bundles starting at" label. |
| `sections/bundle-showcase.liquid` | One bundle slot. Loads bundle assets. Renders product media, title, price, variant selectors. Uses `{% content_for 'blocks' %}` for the picker and ATC blocks. |
| `templates/page.bundle-builder.json` | *(pre-existing — not modified)* Reference template: 3 showcase sections + hero. |
| `.theme-docs/task-3.md` | This file. |

### Modified files

| File | Change |
|---|---|
| `snippets/scripts.liquid` | Added `"@theme/bundle-builder"` importmap entry. |
| `snippets/cart-products.liquid` | Added bundle-detection grouping to the `for item in cart.items` loop and conditional asset loading when kit lines are present. |
| `sections/main-cart.liquid` | Added documentation comment explaining that bundle grouping is implemented in `snippets/cart-products.liquid`. |
| `snippets/cart-drawer.liquid` | Added documentation comment (same reason as above). |

---

## Merchant Setup Steps

### 1. Assign a page to the bundle template

In Shopify Admin → Pages, create or select a page and change its template to
**`page.bundle-builder`**. The bundle builder is now live at that page's URL
(e.g. `/pages/build-your-box`).

### 2. Configure each bundle slot in the theme editor

Open the theme editor (Customize → navigate to the page using the bundle-builder template).
For each **Bundle showcase** section:
- Set **Product collection** — the pool of products for that slot.
- Optionally set **Default product** — which product loads on first visit.
- Adjust the slot **Heading** (e.g. "1. Pick your top").

### 3. Configure the Bundle add-to-cart block

The **Bundle add to cart** block lives inside the last Bundle showcase section.
- Set **Discount percentage** to the percentage off you want to offer (e.g. `10` for 10 %).
- Optionally upload a **Bundle cart image** (shown in the cart row).
- Set **Bundle name** (shown as the cart row heading; default: "Custom Bundle").

### 4. Enable checkout discount enforcement (REQUIRED)

> **The theme displays a discounted price but does NOT enforce it at checkout.**
> Customers will be charged full price unless you enable one of the options below.

#### Option A — Shopify automatic discount (no code required)

1. Go to Shopify Admin → **Discounts** → **Create discount** → **Automatic discount**.
2. Set the discount type to **Percentage** and enter the same value as your
   `discount_percentage` block setting (e.g. 10 %).
3. Set the eligible products / collections to match your bundle slots.
4. Activate the discount.

The `discount_percentage` setting in the block and the automatic discount **must stay
in sync**; a mismatch causes the displayed savings to differ from what Shopify charges.

#### Option B — Shopify Function / Cart Transform (custom app extension)

A Cart Transform Shopify Function can read the `_bundle_discount_percentage` line-item
property and apply the exact discount at checkout. This gives precise, bundle-aware
discounting and is immune to firing for non-bundle items.

Building the Function is a separate custom app extension project — the theme emits all
the necessary properties (`_bundle_type`, `_bundle_ids`, `_bundle_discount_percentage`,
`_bundle_regular_price`, `_bundle_discounted_price`) for the Function to consume.

---

## Cart Grouping Contract

Every bundle line shares identical `_bundle_*` line-item properties:

| Property | Type | Description |
|---|---|---|
| `_bundle_type` | string | Always `"kit"` — the grouping marker. |
| `_bundle_ids` | string | Comma-joined variant IDs for ALL lines in the bundle — the grouping key. |
| `_bundle_title` | string | Bundle name shown in the cart row. |
| `_bundle_discount_percentage` | number | Discount % (matches the block setting). |
| `_bundle_regular_price` | integer | Sum of selected variant prices in **cents**. |
| `_bundle_discounted_price` | integer | `Math.floor(regular × (100 − pct) / 100)` in **cents**. |
| `_bundle_image` | string | CDN URL for the cart row image (from block setting). |
| `_bundle_link` | string | Path back to the builder for the "Edit bundle" link. |

Properties prefixed `_` are hidden from the default Shopify line-item display.

Grouping is keyed on `_bundle_ids`. Two bundles added with identical variant
selections share the same `_bundle_ids` and appear as one cart row at a higher
quantity. Use a per-bundle nonce appended to `_bundle_ids` if you need separate rows.

---

## JS Architecture

### `window.BundleBuilder` singleton

Initialized once via `||=` guard. Provides:
- `setSlot(id, item)` — called by each showcase on default-load and variant change.
- `subscribe(fn)` — called by the ATC; `fn` receives the current `items()` array immediately and on every change.
- `items()` — returns all slot selections.

### Custom elements (all extend `HTMLElement`, not the theme's `Component`)

| Element | File | Role |
|---|---|---|
| `bundle-showcase-component` | `assets/bundle-builder.js` | Seeds default selection; handles variant clicks; swaps products via Section Rendering API (morph from `@theme/morph`). |
| `bundle-collection-component` | `assets/bundle-builder.js` | Event delegation on `[data-handle]` thumbnails; dispatches `bundle:product-selected`. |
| `bundle-add-to-cart-component` | `assets/bundle-builder.js` | Subscribes to singleton; renders live price; POSTs one `/cart/add.js` with all slots when complete. |
| `bundle-qty-component` | `assets/bundle-builder.js` | Cart-side stepper; updates all bundle lines atomically via `/cart/update.js`. |

### Section Rendering API product swap

When the shopper clicks a different product thumbnail:
1. `bundle-collection-component` dispatches `bundle:product-selected` (bubbles).
2. `bundle-showcase-component` catches it and fetches `products/{handle}?section_id={sectionId}`.
3. The returned HTML is morphed into the slot's product-specific roles (`[data-role="product-media"]`, `[data-role="product-title"]`, etc.) — the picker subtree (`[data-skip-subtree-update]`) is preserved.
4. The slot re-seeds its default selection from the updated inline JSON.

---

## Discount Enforcement Caveat

**The discounted price shown in the builder and cart is display-only.**
`_bundle_regular_price` and `_bundle_discounted_price` are integer-cent values stored
in line-item properties; Shopify's checkout engine ignores them and charges the
variant's actual price. The merchant MUST set up Option A or Option B above for
shoppers to actually receive the discount at checkout.
