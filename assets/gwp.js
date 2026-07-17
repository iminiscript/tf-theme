import { StandardEvents } from '@shopify/events';
import { sectionRenderer } from '@theme/section-renderer';

/**
 * Format an amount in cents as a currency string.
 * Uses Shopify.formatMoney when available, falls back to Intl.
 * @param {number} cents
 * @returns {string}
 */
function formatMoney(cents) {
  if (window.Shopify && typeof window.Shopify.formatMoney === 'function') {
    const fmt = window.Shopify.money_format || '${{amount}}';
    return window.Shopify.formatMoney(cents, fmt);
  }
  const amount = cents / 100;
  const currency =
    (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || 'USD';
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
}

/**
 * GwpProgressBar — custom element that updates the progress bar UI from cart state.
 */
class GwpProgressBar extends HTMLElement {
  connectedCallback() {
    this._variantId = parseInt(this.dataset.variantId, 10) || null;
    this._threshold = parseInt(this.dataset.threshold, 10) || 0;
  }

  /**
   * Update the progress bar UI to reflect the provided cart state.
   * @param {Object} cart - Cart object from /cart.js
   */
  update(cart) {
    const threshold = this._threshold || parseInt(this.dataset.threshold, 10) || 0;
    if (!threshold) return;

    // Compute non-GWP subtotal
    let subtotal = 0;
    for (const item of cart.items) {
      if (!GwpManager.isGwpItem(item)) {
        subtotal += item.final_line_price;
      }
    }

    const meets = subtotal >= threshold;
    const pct = threshold > 0 ? Math.min(100, (subtotal / threshold) * 100) : 0;

    // Update fill width (JS-driven, not via CSS variable)
    const fill = this.querySelector('[data-gwp="fill"]');
    if (fill) fill.style.width = pct + '%';

    // Update remaining amount text
    if (!meets) {
      const amountEl = this.querySelector('[data-gwp="amount"]');
      if (amountEl) {
        const remaining = Math.max(0, threshold - subtotal);
        amountEl.textContent = formatMoney(remaining);
      }
    }

    // Toggle next-text vs success-text visibility
    const nextText = this.querySelector('[data-gwp="next-text"]');
    const successText = this.querySelector('[data-gwp="success-text"]');
    if (nextText) nextText.hidden = meets;
    if (successText) successText.hidden = !meets;
  }
}

customElements.define('gwp-progress-bar', GwpProgressBar);

/**
 * GwpManager — singleton that manages auto-add/remove of the gift line.
 * Implements lock + state memoization anti-loop guard.
 */
class GwpManager {
  constructor() {
    /** @type {boolean} Mutation lock — prevents overlapping reconcile calls */
    this._lock = false;
    /** @type {string|null} Last evaluated state key — prevents redundant mutations */
    this._memo = null;
    /** @type {number} Last non-zero subtotal (cents) — for transient-zero guard */
    this._lastTotal = 0;
    /** @type {number} Timestamp of last non-zero subtotal record */
    this._lastTotalTimestamp = 0;
  }

  /**
   * Determine whether a cart item is a GWP-managed line.
   * @param {Object} item
   * @returns {boolean}
   */
  static isGwpItem(item) {
    if (!item.properties) return false;
    const v = item.properties._isGWP;
    return v === 'true' || v === '1' || v === true;
  }

  /**
   * Get the gift variant ID from the first gwp-progress-bar on the page.
   * @returns {number|null}
   */
  _getVariantId() {
    const el = document.querySelector('gwp-progress-bar');
    if (!el) return null;
    const id = parseInt(el.dataset.variantId, 10);
    return isNaN(id) || id === 0 ? null : id;
  }

  /**
   * Get the spend threshold in cents from the first gwp-progress-bar.
   * @returns {number}
   */
  _getThreshold() {
    const el = document.querySelector('gwp-progress-bar');
    if (!el) return 0;
    return parseInt(el.dataset.threshold, 10) || 0;
  }

  /**
   * Find the GWP-managed line in the cart by variant ID + _isGWP property.
   * A manually added same-product line without _isGWP is never matched.
   * @param {Object} cart
   * @param {number} variantId
   * @returns {{ item: Object, lineNumber: number }|null}
   */
  _findGwpLine(cart, variantId) {
    for (let i = 0; i < cart.items.length; i++) {
      const item = cart.items[i];
      if (item.variant_id === variantId && GwpManager.isGwpItem(item)) {
        return { item, lineNumber: i + 1 };
      }
    }
    return null;
  }

  /**
   * Fetch the current cart state.
   * @returns {Promise<Object>}
   */
  async _fetchCart() {
    const resp = await fetch('/cart.js');
    if (!resp.ok) throw new Error('cart fetch failed');
    return resp.json();
  }

  /**
   * Re-render all cart-items-component sections using sectionRenderer.
   * Uses 'hydration' mode for the drawer (preserves open state) and
   * 'full' mode for the cart page.
   */
  async rerenderCartSections() {
    const sections = new Map();
    document.querySelectorAll('cart-items-component[data-section-id]').forEach((el) => {
      const id = el.dataset.sectionId;
      if (id && !sections.has(id)) {
        sections.set(id, { isDrawer: 'drawer' in el.dataset });
      }
    });

    await Promise.all(
      [...sections.entries()].map(([id, { isDrawer }]) =>
        sectionRenderer
          .renderSection(id, { cache: false, mode: isDrawer ? 'hydration' : 'full' })
          .catch(() => {})
      )
    );
  }

  /**
   * Update all gwp-progress-bar elements on the page.
   * @param {Object} cart
   */
  _updateBars(cart) {
    document.querySelectorAll('gwp-progress-bar').forEach((el) => el.update(cart));
  }

  /**
   * Add the gift product to the cart with quantity 1 and the _isGWP marker.
   * @param {number} variantId
   */
  async _addGift(variantId) {
    await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ id: variantId, quantity: 1, properties: { _isGWP: 'true' } }],
      }),
    });
  }

  /**
   * Remove the managed gift line from the cart.
   * @param {{ item: Object, lineNumber: number }} gwpLine
   */
  async _removeGift(gwpLine) {
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: gwpLine.lineNumber, quantity: 0 }),
    });
  }

  /**
   * Reset the managed gift line's quantity to exactly 1.
   * @param {{ item: Object, lineNumber: number }} gwpLine
   */
  async _setGiftQty(gwpLine) {
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: gwpLine.lineNumber, quantity: 1 }),
    });
  }

  /**
   * Execute a cart mutation, then re-render cart sections and update bars.
   * @param {Function} mutationFn - async function that performs the cart API call
   */
  async _doMutation(mutationFn) {
    await mutationFn();
    await this.rerenderCartSections();
    try {
      const freshCart = await this._fetchCart();
      this._updateBars(freshCart);
    } catch (_) {}
  }

  /**
   * Evaluate the current cart state and add/remove/fix the gift line as needed.
   * Implements lock + state memoization + transient-zero guard.
   */
  async evaluate() {
    if (this._lock) return;

    const variantId = this._getVariantId();
    const threshold = this._getThreshold();

    // No GWP bar on page or threshold not configured — just update bars
    if (!variantId || !threshold) {
      try {
        const cart = await this._fetchCart();
        this._updateBars(cart);
      } catch (_) {}
      return;
    }

    this._lock = true;
    try {
      const cart = await this._fetchCart();

      // Compute non-GWP subtotal (cents)
      let subtotal = 0;
      for (const item of cart.items) {
        if (!GwpManager.isGwpItem(item)) {
          subtotal += item.final_line_price;
        }
      }

      // Transient-zero guard: ignore brief zeros during Horizon's cart morph
      const now = Date.now();
      if (subtotal === 0 && this._lastTotal > 0 && now - this._lastTotalTimestamp < 400) {
        this._updateBars(cart);
        return;
      }
      if (subtotal > 0) {
        this._lastTotal = subtotal;
        this._lastTotalTimestamp = now;
      }

      const gwpLine = this._findGwpLine(cart, variantId);
      const has = !!gwpLine;
      const qty = gwpLine ? gwpLine.item.quantity : 0;
      const meets = subtotal >= threshold;

      // State memoization guard — skip mutation if nothing changed
      const stateKey = JSON.stringify({ meets, has, qty, total: subtotal });
      if (stateKey === this._memo) {
        this._updateBars(cart);
        return;
      }
      this._memo = stateKey;

      if (meets && !has) {
        // Threshold met, gift absent — add gift (quantity always 1, only when absent)
        await this._doMutation(() => this._addGift(variantId));
      } else if (!meets && has) {
        // Below threshold, gift present — remove gift
        await this._doMutation(() => this._removeGift(gwpLine));
      } else if (meets && has && qty !== 1) {
        // Gift is present but wrong quantity — reset to 1
        await this._doMutation(() => this._setGiftQty(gwpLine));
      } else {
        // No mutation needed — update bars with current cart
        this._updateBars(cart);
      }
    } catch (_) {
      // Silently fail on network errors; reset memo so the next evaluate can retry
      this._memo = null;
    } finally {
      this._lock = false;
    }
  }

  /** @returns {GwpManager} */
  static get instance() {
    if (!GwpManager._instance) {
      GwpManager._instance = new GwpManager();
    }
    return GwpManager._instance;
  }
}

// ── Event wiring ─────────────────────────────────────────────────────────────

// Horizon-specific: listen to CartLinesUpdateEvent, wait for morph to settle
document.addEventListener(StandardEvents.cartLinesUpdate, (event) => {
  if (event.promise) {
    event.promise.then(() => GwpManager.instance.evaluate()).catch(() => {});
  } else {
    GwpManager.instance.evaluate();
  }
});

// Evaluate on initial page load
document.addEventListener('DOMContentLoaded', () => {
  GwpManager.instance.evaluate();
});

// Re-evaluate when a section is loaded in the theme editor
document.addEventListener('shopify:section:load', () => {
  GwpManager.instance.evaluate();
});
