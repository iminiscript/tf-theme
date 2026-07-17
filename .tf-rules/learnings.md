## Consolidated

## Recent
[chat] Horizon uses CartLinesUpdateEvent (StandardEvents.cartLinesUpdate from @shopify/events), NOT cart:update — listening to cart:update means reconcile never fires live
[chat] Horizon morphs the cart section inside the same /cart/change.js request (sections param) — fetch patching re-evaluates AFTER the morph, getting a stale DOM; use CartLinesUpdateEvent + event.promise instead
[chat] After any GWP cart mutation on Horizon, sectionRenderer.renderSection(id, {cache:false, mode:'hydration'}) MUST be called or the gift exists in Shopify's cart but never appears in the drawer DOM
[chat] Cart drawer re-render: mode:'hydration' for drawer (preserves open state), mode:'full' for cart page — check 'drawer' in el.dataset on cart-items-component
[chat] Horizon confirmed cart row selectors from snippets/cart-products.liquid: data-key on <tr>, quantity-selector custom element (not quantity-input), .cart-items__quantity-controls wrapper, .cart-items__remove button
[chat] gwp.js is loaded as type="module" so ES module imports work — can import from @shopify/events and @theme/section-renderer via importmap in snippets/scripts.liquid
[chat] blocks/_cart-products.liquid is a thin wrapper: only contains {% render 'cart-products' %} with no HTML — must follow to snippets/cart-products.liquid for actual cart row structure
