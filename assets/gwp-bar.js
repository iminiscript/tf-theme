import { Component } from '@theme/component';
import { morphSection } from '@theme/section-renderer';

/**
 * GwpBar custom element.
 *
 * Reads server-computed data attributes (set by snippets/gwp-bar.liquid) and
 * auto-adds or removes the configured gift variant as the cart eligible total
 * crosses the configured spend threshold.
 *
 * Data attributes expected on <gwp-bar>:
 *   data-threshold         {string} – threshold in cents (integer)
 *   data-cart-total        {string} – eligible cart total in cents (integer)
 *   data-gift-variant-id   {string} – numeric Shopify variant ID
 *   data-gift-in-cart      {string} – "true" or "false"
 *   data-gift-item-key     {string} – cart line key for the gift item (empty when not in cart)
 *   data-section-id        {string} – section ID to re-render after mutation (default: cart-drawer-section)
 */
class GwpBar extends Component {
  #syncing = false;

  connectedCallback() {
    super.connectedCallback();
    this.#maybeSync();
  }

  async #maybeSync() {
    if (this.#syncing) return;

    const threshold = parseInt(this.dataset.threshold, 10);
    const cartTotal = parseInt(this.dataset.cartTotal, 10);
    const giftVariantId = this.dataset.giftVariantId;
    const giftInCart = this.dataset.giftInCart === 'true';
    const giftItemKey = this.dataset.giftItemKey;
    const sectionId = this.dataset.sectionId || 'cart-drawer-section';

    // Guard: must have a valid variant ID and threshold
    if (!giftVariantId || isNaN(threshold) || threshold <= 0) return;

    const shouldHaveGift = cartTotal >= threshold;

    // Already in the correct state — nothing to do
    if (shouldHaveGift === giftInCart) return;

    this.#syncing = true;

    try {
      let response;

      if (shouldHaveGift && !giftInCart) {
        // Add the gift variant to the cart
        const res = await fetch('/cart/add.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [
              {
                id: parseInt(giftVariantId, 10),
                quantity: 1,
                properties: { _gwp_gift: '1' }
              }
            ],
            sections: [sectionId]
          })
        });
        response = await res.json();
      } else if (!shouldHaveGift && giftInCart) {
        // Remove the gift variant from the cart
        const res = await fetch('/cart/change.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: giftItemKey,
            quantity: 0,
            sections: [sectionId]
          })
        });
        response = await res.json();
      }

      // Re-render the cart drawer section with the updated state
      if (response?.sections?.[sectionId]) {
        morphSection(sectionId, response.sections[sectionId], { mode: 'hydration' });
      }
    } catch (err) {
      console.error('[gwp-bar] Cart mutation failed:', err);
    } finally {
      this.#syncing = false;
    }
  }
}

customElements.define('gwp-bar', GwpBar);
