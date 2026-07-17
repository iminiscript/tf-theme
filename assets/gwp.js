/**
 * Native Gift-With-Purchase progress bar + gift manager.
 *
 * Architecture:
 *  - GwpProgressBar: custom element that renders the progress bar and wires
 *    to the page-level GwpManager singleton.
 *  - GwpManager: singleton (created once per page) that owns the cart-mutation
 *    loop with an anti-loop guard (mutation lock + state memoization +
 *    transient-zero protection).
 *
 * The _isGWP line-item property contract:
 *  - Gift lines are identified by variant id AND properties._isGWP === 'true'.
 *  - A shopper's own manual add of the same product is never auto-managed.
 *
 * Making the gift FREE is the merchant's responsibility:
 *  - Set the gift product/variant to $0, OR
 *  - Back it with a Shopify automatic "free gift" discount.
 *  - This module NEVER manipulates prices.
 */

import { Component } from '@theme/component';
import { StandardEvents } from '@shopify/events';

// ─── Money formatting ──────────────────────────────────────────────────────

/**
 * Format an integer cent value as a money string matching the store's currency.
 * Falls back to a simple "$X.XX" format.
 * @param {number} cents - Integer cents
 * @returns {string}
 */
function formatMoney(cents) {
  if (typeof Shopify !== 'undefined' && Shopify.formatMoney) {
    return Shopify.formatMoney(cents);
  }
  const dollars = (cents / 100).toFixed(2);
  return `$${dollars}`;
}

// ─── GwpManager singleton ─────────────────────────────────────────────────

/**
 * @typedef {{ meets: boolean, has: boolean, qty: number, total: number }} GwpState
 */

class GwpManager {
  constructor() {
    /** @type {boolean} Mutation lock — prevents concurrent reconcile loops. */
    this._mutating = false;

    /** @type {GwpState | null} Last memoized state. */
    this._lastState = null;

    /** @type {number} Timestamp of the last non-zero total we observed. */
    this._lastNonZeroAt = 0;

    /** @type {number} Last known non-zero total_price in cents. */
    this._lastNonZeroTotal = 0;

    /** @type {Set<GwpProgressBar>} Registered progress bar elements. */
    this._bars = new Set();

    /** @type {Set<GwpPdpMessage>} Registered PDP message elements. */
    this._pdpMessages = new Set();

    // Listen for cart changes from the theme's standard events.
    document.addEventListener(StandardEvents.cartLinesUpdate, () => {
      this.evaluate();
    });

    // Re-evaluate after section morphs (theme editor / Section Rendering API).
    document.addEventListener('shopify:section:load', () => {
      this.evaluate();
    });
  }

  /**
   * Register a progress bar element. Called from GwpProgressBar.connectedCallback.
   * @param {GwpProgressBar} bar
   */
  registerBar(bar) {
    this._bars.add(bar);
    // Trigger an evaluate so the bar reflects the current cart immediately.
    this.evaluate();
  }

  /**
   * Unregister a progress bar element. Called from GwpProgressBar.disconnectedCallback.
   * @param {GwpProgressBar} bar
   */
  unregisterBar(bar) {
    this._bars.delete(bar);
  }

  /**
   * Register a PDP message element.
   * @param {GwpPdpMessage} el
   */
  registerPdp(el) {
    this._pdpMessages.add(el);
    this.evaluate();
  }

  /**
   * Unregister a PDP message element.
   * @param {GwpPdpMessage} el
   */
  unregisterPdp(el) {
    this._pdpMessages.delete(el);
  }

  /**
   * Fetch the current cart and reconcile the managed gift.
   * Protected by a mutation lock and state memoization.
   */
  async evaluate() {
    if (this._mutating) return;

    let cart;
    try {
      const res = await fetch(`${Shopify.routes.root}cart.js`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        console.warn('[GWP] Failed to fetch cart.js:', res.status);
        return;
      }
      cart = await res.json();
    } catch (err) {
      console.warn('[GWP] Error fetching cart.js:', err);
      return;
    }

    const rawTotal = cart.total_price;

    // Transient zero guard: if total is 0 but we recently saw a non-zero total,
    // skip this update to avoid wrongly removing the gift.
    if (rawTotal === 0 && this._lastNonZeroTotal > 0) {
      const elapsed = Date.now() - this._lastNonZeroAt;
      if (elapsed < 400) return;
    }
    if (rawTotal > 0) {
      this._lastNonZeroTotal = rawTotal;
      this._lastNonZeroAt = Date.now();
    }

    // Determine the active threshold and variant id from the first registered bar.
    // All bars share the same store-wide settings.
    const firstBar = [...this._bars][0];
    const threshold = firstBar ? firstBar.threshold : 0;
    const giftVariantId = firstBar ? firstBar.giftVariantId : 0;

    if (!threshold || !giftVariantId) {
      this._updateBars(cart, 0, threshold);
      this._updatePdp(0, threshold);
      return;
    }

    // Compute the non-GWP subtotal in cents.
    const subtotal = this._nonGwpSubtotal(cart);

    // Find the managed gift line (variant id + _isGWP).
    const managedGift = this._findManagedGift(cart, giftVariantId);

    const meets = subtotal >= threshold;
    const has = !!managedGift;
    const qty = managedGift ? managedGift.quantity : 0;
    const total = rawTotal;

    // State memoization — skip if nothing changed.
    const prev = this._lastState;
    if (
      prev &&
      prev.meets === meets &&
      prev.has === has &&
      prev.qty === qty &&
      prev.total === total
    ) {
      // State unchanged — still update bar display in case bars were re-mounted.
      this._updateBars(cart, subtotal, threshold);
      this._updatePdp(subtotal, threshold);
      return;
    }
    this._lastState = { meets, has, qty, total };

    // Update all progress bars with the current subtotal.
    this._updateBars(cart, subtotal, threshold);
    this._updatePdp(subtotal, threshold);

    // Reconcile.
    if (meets && !has) {
      await this._addGift(giftVariantId, cart);
    } else if (!meets && has) {
      await this._removeGift(managedGift, cart);
    } else if (meets && has && qty !== 1) {
      await this._fixQty(managedGift, cart);
    }
  }

  /**
   * Compute non-GWP subtotal in cents.
   * Excludes any line whose properties._isGWP is truthy.
   * @param {object} cart
   * @returns {number} cents
   */
  _nonGwpSubtotal(cart) {
    let sum = 0;
    for (const item of cart.items) {
      const isGwp = this._isGwpLine(item);
      if (!isGwp) {
        sum += item.final_line_price;
      }
    }
    return sum;
  }

  /**
   * Check if a cart line is the managed GWP line.
   * @param {object} item
   * @returns {boolean}
   */
  _isGwpLine(item) {
    const prop = item.properties && item.properties._isGWP;
    return prop === 'true' || prop === true || prop === '1' || prop === 1;
  }

  /**
   * Find the managed gift line by variant id AND _isGWP property.
   * @param {object} cart
   * @param {number} variantId
   * @returns {object | null}
   */
  _findManagedGift(cart, variantId) {
    for (const item of cart.items) {
      if (item.variant_id === variantId && this._isGwpLine(item)) {
        return item;
      }
    }
    return null;
  }

  /**
   * Add the gift to the cart via /cart/add.js.
   * @param {number} variantId
   * @param {object} cart - Current cart for Section Rendering sections list.
   */
  async _addGift(variantId, cart) {
    this._mutating = true;
    try {
      const sections = this._getSections();
      const body = {
        items: [{ id: variantId, quantity: 1, properties: { _isGWP: 'true' } }],
      };
      if (sections.length) body.sections = sections;

      const res = await fetch(`${Shopify.routes.root}cart/add.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        if (errBody.status === 422 || (errBody.description && /unavailable/i.test(errBody.description))) {
          console.warn('[GWP] Gift variant unavailable — suppressing add.');
        } else {
          console.warn('[GWP] Failed to add gift:', res.status, errBody);
        }
        return;
      }
      // Reset memoization so the next evaluate sees the new cart state.
      this._lastState = null;
    } catch (err) {
      console.warn('[GWP] Error adding gift:', err);
    } finally {
      this._mutating = false;
    }
  }

  /**
   * Remove the gift from the cart via /cart/change.js.
   * Recomputes the 1-based line index at mutation time.
   * @param {object} managedGift - The gift line item from the cart.
   * @param {object} cart - Current cart snapshot.
   */
  async _removeGift(managedGift, cart) {
    this._mutating = true;
    try {
      // Recompute 1-based line index.
      const lineIndex = cart.items.findIndex(
        (item) => item.key === managedGift.key
      );
      if (lineIndex === -1) return;

      const res = await fetch(`${Shopify.routes.root}cart/change.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ line: lineIndex + 1, quantity: 0 }),
      });
      if (!res.ok) {
        console.warn('[GWP] Failed to remove gift:', res.status);
        return;
      }
      this._lastState = null;
    } catch (err) {
      console.warn('[GWP] Error removing gift:', err);
    } finally {
      this._mutating = false;
    }
  }

  /**
   * Fix the gift quantity to 1 via /cart/change.js.
   * @param {object} managedGift
   * @param {object} cart
   */
  async _fixQty(managedGift, cart) {
    this._mutating = true;
    try {
      const lineIndex = cart.items.findIndex(
        (item) => item.key === managedGift.key
      );
      if (lineIndex === -1) return;

      const res = await fetch(`${Shopify.routes.root}cart/change.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ line: lineIndex + 1, quantity: 1 }),
      });
      if (!res.ok) {
        console.warn('[GWP] Failed to fix gift quantity:', res.status);
        return;
      }
      this._lastState = null;
    } catch (err) {
      console.warn('[GWP] Error fixing gift quantity:', err);
    } finally {
      this._mutating = false;
    }
  }

  /**
   * Update all registered progress bar elements.
   * @param {object} cart
   * @param {number} subtotal - Non-GWP subtotal in cents.
   * @param {number} threshold - Threshold in cents.
   */
  _updateBars(cart, subtotal, threshold) {
    for (const bar of this._bars) {
      bar.update(subtotal, threshold);
    }
  }

  /**
   * Update all registered PDP message elements.
   * @param {number} subtotal - Non-GWP subtotal in cents.
   * @param {number} threshold - Threshold in cents.
   */
  _updatePdp(subtotal, threshold) {
    for (const el of this._pdpMessages) {
      el.update(subtotal, threshold);
    }
  }

  /**
   * Get section IDs for Section Rendering API (used in add request to morph cart).
   * @returns {string[]}
   */
  _getSections() {
    const sections = [];
    // Collect data-section-id from any cart-items-component on the page.
    document.querySelectorAll('[data-section-id]').forEach((el) => {
      const id = el.dataset.sectionId;
      if (id && !sections.includes(id)) sections.push(id);
    });
    return sections;
  }
}

// Page-level singleton — survives custom element re-connects.
let _manager = null;
function getManager() {
  if (!_manager) _manager = new GwpManager();
  return _manager;
}

// ─── GwpProgressBar custom element ───────────────────────────────────────

class GwpProgressBar extends Component {
  connectedCallback() {
    super.connectedCallback();

    /** @type {number} Spend threshold in cents (from data attribute). */
    this.threshold = parseInt(this.dataset.gwpThreshold || '0', 10);

    /** @type {number} Gift variant id (from data attribute). */
    this.giftVariantId = parseInt(this.dataset.gwpVariantId || '0', 10);

    if (!this.giftVariantId) {
      console.warn('[GWP] gwp-progress-bar: no gift variant id configured — bar rendered without auto-add.');
    }

    // Register with the singleton manager.
    getManager().registerBar(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    getManager().unregisterBar(this);
  }

  /**
   * Update the progress bar visual state.
   * Called by GwpManager after every cart evaluation.
   * @param {number} subtotal - Non-GWP subtotal in cents.
   * @param {number} threshold - Threshold in cents.
   */
  update(subtotal, threshold) {
    const fill = this.querySelector('.gwp__fill');
    const nextText = this.querySelector('[data-gwp="nextText"]');
    const successMsg = this.querySelector('[data-gwp="successMessage"]');
    const amountEl = this.querySelector('[data-gwp="amount"]');

    const meets = threshold > 0 && subtotal >= threshold;
    const pct = threshold > 0 ? Math.min(100, (subtotal / threshold) * 100) : 0;

    if (fill) {
      fill.style.width = pct + '%';
    }

    if (nextText) {
      nextText.style.display = meets ? 'none' : '';
    }
    if (successMsg) {
      successMsg.style.display = meets ? '' : 'none';
    }

    if (amountEl && !meets && threshold > 0) {
      const remaining = Math.max(0, threshold - subtotal);
      amountEl.textContent = formatMoney(remaining);
    }
  }
}

customElements.define('gwp-progress-bar', GwpProgressBar);

// ─── GwpPdpMessage custom element ────────────────────────────────────────

class GwpPdpMessage extends Component {
  connectedCallback() {
    super.connectedCallback();

    this.threshold = parseInt(this.dataset.gwpThreshold || '0', 10);
    this.giftVariantId = parseInt(this.dataset.gwpVariantId || '0', 10);

    getManager().registerPdp(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    getManager().unregisterPdp(this);
  }

  /**
   * Update the PDP message.
   * @param {number} subtotal - Non-GWP subtotal in cents.
   * @param {number} threshold - Threshold in cents.
   */
  update(subtotal, threshold) {
    const amountEl = this.querySelector('[data-gwp="amount"]');
    const msgEl = this.querySelector('[data-gwp="pdpMessage"]');
    const successEl = this.querySelector('[data-gwp="pdpSuccess"]');

    const meets = threshold > 0 && subtotal >= threshold;

    if (msgEl) msgEl.style.display = meets ? 'none' : '';
    if (successEl) successEl.style.display = meets ? '' : 'none';

    if (amountEl && !meets && threshold > 0) {
      const remaining = Math.max(0, threshold - subtotal);
      amountEl.textContent = formatMoney(remaining);
    }
  }
}

customElements.define('gwp-pdp-message', GwpPdpMessage);
