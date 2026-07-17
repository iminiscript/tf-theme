/**
 * Cart Bundle Row — atomic qty/remove for bundle cart rows.
 * Loaded conditionally from snippets/cart-products.liquid only when
 * bundle items are present. Self-contained vanilla custom element.
 */

class BundleCartRowComponent extends HTMLElement {
  connectedCallback() {
    this._bundleIds = (this.dataset.bundleIds || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);

    // Qty stepper
    const qtyInput = this.querySelector('[data-role="bundle-qty-input"]');
    const qtyMinus = this.querySelector('[data-role="bundle-qty-minus"]');
    const qtyPlus = this.querySelector('[data-role="bundle-qty-plus"]');
    const removeBtn = this.querySelector('[data-role="bundle-remove"]');

    if (qtyMinus) {
      qtyMinus.addEventListener('click', (e) => {
        e.preventDefault();
        const current = parseInt(qtyInput ? qtyInput.value : '1', 10);
        if (current > 1) {
          this._updateQty(current - 1, qtyInput);
        }
      });
    }

    if (qtyPlus) {
      qtyPlus.addEventListener('click', (e) => {
        e.preventDefault();
        const current = parseInt(qtyInput ? qtyInput.value : '1', 10);
        this._updateQty(current + 1, qtyInput);
      });
    }

    if (qtyInput) {
      qtyInput.addEventListener('change', (e) => {
        const val = parseInt(e.target.value, 10);
        if (!isNaN(val) && val >= 0) {
          this._updateQty(val, qtyInput);
        }
      });
    }

    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this._removeBundle();
      });
    }
  }

  /**
   * Build updates map from all bundle variant IDs.
   * @param {number} qty
   * @returns {Object}
   */
  _buildUpdates(qty) {
    const updates = {};
    for (const id of this._bundleIds) {
      updates[id] = qty;
    }
    return updates;
  }

  async _updateQty(qty, qtyInput) {
    if (this._bundleIds.length === 0) return;

    // Optimistic UI update
    if (qtyInput) qtyInput.value = qty;

    if (qty === 0) {
      await this._removeBundle();
      return;
    }

    try {
      await this._postUpdate(this._buildUpdates(qty));
      this._refreshCart();
    } catch (err) {
      console.error('[cart-bundle] update failed:', err);
    }
  }

  async _removeBundle() {
    if (this._bundleIds.length === 0) return;

    try {
      await this._postUpdate(this._buildUpdates(0));
      this._refreshCart();
    } catch (err) {
      console.error('[cart-bundle] remove failed:', err);
    }
  }

  async _postUpdate(updates) {
    const cartUpdateUrl = (
      typeof Theme !== 'undefined' && Theme.routes && Theme.routes.cart_update_url
    )
      ? Theme.routes.cart_update_url
      : '/cart/update.js';

    const response = await fetch(cartUpdateUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ updates }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.description || err.message || 'Cart update failed');
    }

    return response.json();
  }

  _refreshCart() {
    // Dispatch the standard cart update event the theme listens to
    document.dispatchEvent(new CustomEvent('cart:refresh', { bubbles: true }));

    // Also try the Horizon-specific event
    document.dispatchEvent(new CustomEvent('dispatch:cart-drawer:refresh', { bubbles: true }));

    // Reload cart page if we're on the cart page
    if (window.location.pathname.includes('/cart')) {
      window.location.reload();
    }
  }
}

// Guard against double registration
if (!customElements.get('bundle-cart-row-component')) {
  customElements.define('bundle-cart-row-component', BundleCartRowComponent);
}
