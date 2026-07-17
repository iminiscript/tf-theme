/**
 * Gift-with-purchase (GWP) — auto-add/remove and progress bar.
 *
 * Defines two custom elements:
 *   <gwp-progress-bar> — rendered in the cart drawer and cart page.
 *   <gwp-pdp-message>  — optional PDP "spend $X for your free gift" line.
 *
 * Key behaviors:
 *   • Listens to CartLinesUpdateEvent (Horizon's native cart event) via
 *     StandardEvents.cartLinesUpdate so every mutation — qty change, add-to-cart,
 *     remove — triggers the gift reconcile without any fetch/XHR patching.
 *   • After adding/removing the gift, calls sectionRenderer.renderSection()
 *     so the cart drawer/page re-renders and shows the updated gift row.
 *     Without this re-render the gift exists in Shopify's cart but never
 *     appears in the DOM.
 *   • Shows a [data-processing] loading state on the bar (pulsing fill +
 *     dimmed text) and cart-items-disabled on cart components while the
 *     GWP mutation is in flight.
 *   • Reconcile is protected by a mutex lock + state memoization.
 *   • Transient zero-total guard ignores brief zero carts (< 400 ms since
 *     last non-zero) to avoid removing the gift during async gaps.
 *   • Threshold is always in INTEGER CENTS on the non-GWP subtotal.
 *   • Gift identified by variant id AND _isGWP property — a shopper's own
 *     manual add of the same product is never touched.
 *   • Gift quantity is always exactly 1.
 */

import { StandardEvents } from '@shopify/events';
import { sectionRenderer } from '@theme/section-renderer';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function nonGwpSubtotal(items) {
  return items.reduce((sum, item) => (isGwpItem(item) ? sum : sum + item.final_line_price), 0);
}

function isGwpItem(item) {
  const v = (item.properties || {})._isGWP;
  return v === 'true' || v === true || v === '1' || v === 1;
}

function findGift(items, variantId) {
  return items.find((item) => item.variant_id === variantId && isGwpItem(item)) || null;
}

function formatMoney(cents) {
  if (window.Shopify?.formatMoney && window.Shopify.money_format) {
    return window.Shopify.formatMoney(cents, window.Shopify.money_format);
  }
  return '$' + (cents / 100).toFixed(2);
}

// ---------------------------------------------------------------------------
// GwpProgressBar — cart drawer + cart page
// ---------------------------------------------------------------------------

class GwpProgressBar extends HTMLElement {
  _lock = false;
  _memo = null;
  _lastNonZeroTotal = 0;
  _lastNonZeroAt = 0;
  _abortController = null;

  connectedCallback() {
    this._variantId = parseInt(this.dataset.variantId, 10);
    this._threshold = parseInt(this.dataset.threshold, 10);

    this._fill = this.querySelector('[data-gwp="fill"]');
    this._amountEl = this.querySelector('[data-gwp="amount"]');
    this._nextText = this.querySelector('[data-gwp="nextText"]');
    this._successMsg = this.querySelector('[data-gwp="successMessage"]');

    this._abortController = new AbortController();
    const { signal } = this._abortController;

    // Horizon's native cart event — fires on every mutation (qty change, add, remove)
    document.addEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate, { signal });
    document.addEventListener('shopify:section:load', () => this._evaluate(), { signal });

    // Paint initial state immediately from Liquid-computed subtotal (avoids flash)
    const initialSubtotal = parseInt(this.dataset.subtotal, 10) || 0;
    this._paintBar(initialSubtotal);

    // Full reconcile on load (handles returning shopper already over threshold)
    this._evaluate();
  }

  disconnectedCallback() {
    this._abortController?.abort();
  }

  // Wait for Horizon's mutation promise to resolve, then evaluate.
  // The promise resolves after the cart change is persisted and Horizon has
  // already morphed the section — so the cart DOM is stable when we run.
  _onCartUpdate = (event) => {
    if (this._lock) return;
    event.promise?.then(() => this._evaluate()).catch(() => {});
  };

  // -------------------------------------------------------------------------
  // Core reconcile — mutex-guarded, state-memoized
  // -------------------------------------------------------------------------

  async _evaluate() {
    if (this._lock) return;

    let cart;
    try {
      const res = await fetch('/cart.js');
      cart = await res.json();
    } catch (_) {
      return;
    }

    const total = cart.total_price;

    // Ignore transient zero totals during brief async gaps
    if (total === 0 && this._lastNonZeroTotal > 0) {
      if (Date.now() - this._lastNonZeroAt < 400) return;
    }
    if (total > 0) {
      this._lastNonZeroTotal = total;
      this._lastNonZeroAt = Date.now();
    }

    const subtotal = nonGwpSubtotal(cart.items);
    const meets = this._threshold > 0 && subtotal >= this._threshold;
    const gift = findGift(cart.items, this._variantId);
    const has = !!gift;
    const qty = gift ? gift.quantity : 0;

    // Always paint bar and lock gift rows first (visual update, no API call)
    this._paintBar(subtotal);
    this._lockGiftLines(cart.items);

    // State memoization — skip cart mutation if nothing changed
    const stateKey = JSON.stringify({ meets, has, qty, total: subtotal });
    if (stateKey === this._memo) return;
    this._memo = stateKey;

    // Nothing to reconcile
    if (meets && has && qty === 1) return;
    if (!meets && !has) return;

    // Perform cart mutation under the mutex lock with a loading state
    this._lock = true;
    this._setProcessing(true);

    try {
      if (meets && !has) {
        await this._addGift();
      } else if (!meets && has) {
        await this._removeGift(gift);
      } else if (meets && has && qty !== 1) {
        await this._setGiftQty(gift, 1);
      }

      // Re-render cart sections so the gift row appears/disappears in the DOM.
      // Without this step the gift is in Shopify's cart but the drawer never updates.
      await this._rerenderCartSections();
    } finally {
      this._lock = false;
      this._setProcessing(false);
    }
  }

  // -------------------------------------------------------------------------
  // Loading state — visible feedback while GWP mutation is in flight
  // -------------------------------------------------------------------------

  _setProcessing(active) {
    // Adds [data-processing] → CSS pulses the bar fill and dims text
    this.toggleAttribute('data-processing', active);
    // cart-items-disabled → pointer-events:none on cart item rows (Horizon-native class)
    document.querySelectorAll('cart-items-component').forEach((el) => {
      el.classList.toggle('cart-items-disabled', active);
    });
  }

  // -------------------------------------------------------------------------
  // Section re-render after GWP mutation
  // -------------------------------------------------------------------------

  async _rerenderCartSections() {
    const sections = new Map();
    document.querySelectorAll('cart-items-component[data-section-id]').forEach((el) => {
      const id = el.dataset.sectionId;
      if (!sections.has(id)) {
        // Drawer uses hydration mode to preserve open state; page uses full
        sections.set(id, { isDrawer: 'drawer' in el.dataset });
      }
    });
    if (!sections.size) return;
    await Promise.all(
      [...sections.entries()].map(([id, { isDrawer }]) =>
        sectionRenderer
          .renderSection(id, { cache: false, mode: isDrawer ? 'hydration' : 'full' })
          .catch(() => {})
      )
    );
  }

  // -------------------------------------------------------------------------
  // Cart API
  // -------------------------------------------------------------------------

  async _addGift() {
    await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ id: this._variantId, quantity: 1, properties: { _isGWP: 'true' } }],
      }),
    });
  }

  async _removeGift(gift) {
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: gift.key, quantity: 0 }),
    });
  }

  async _setGiftQty(gift, qty) {
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: gift.key, quantity: qty }),
    });
  }

  // -------------------------------------------------------------------------
  // UI updates
  // -------------------------------------------------------------------------

  _paintBar(subtotal) {
    if (!this._fill) return;
    const pct = this._threshold > 0 ? Math.min(100, (subtotal / this._threshold) * 100) : 0;
    this._fill.style.width = pct + '%';

    const meets = this._threshold > 0 && subtotal >= this._threshold;
    const remaining = Math.max(0, this._threshold - subtotal);

    if (this._amountEl) this._amountEl.textContent = formatMoney(remaining);
    if (this._nextText) {
      meets ? this._nextText.setAttribute('data-hidden', '') : this._nextText.removeAttribute('data-hidden');
    }
    if (this._successMsg) {
      meets ? this._successMsg.setAttribute('data-visible', '') : this._successMsg.removeAttribute('data-visible');
    }
  }

  // Mark GWP cart rows with data-is-gwp='true' so gwp.css can hide their controls.
  // Uses [data-key] confirmed from snippets/cart-products.liquid (<tr data-key="{{ item.key }}">)
  _lockGiftLines(items) {
    items.forEach((item) => {
      if (!isGwpItem(item)) return;
      document.querySelectorAll(`[data-key="${item.key}"]`).forEach((el) => {
        el.setAttribute('data-is-gwp', 'true');
      });
    });
  }
}

// ---------------------------------------------------------------------------
// GwpPdpMessage — optional product page spend-goal message
// ---------------------------------------------------------------------------

class GwpPdpMessage extends HTMLElement {
  _abortController = null;

  connectedCallback() {
    this._threshold = parseInt(this.dataset.threshold, 10);
    this._msgEl = this.querySelector('[data-gwp-pdp="message"]');
    this._amountEl = this.querySelector('[data-gwp-pdp="amount"]');

    this._abortController = new AbortController();
    const { signal } = this._abortController;

    // Horizon fires CartLinesUpdateEvent after add-to-cart on PDP
    document.addEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate, { signal });

    this._refresh();
  }

  disconnectedCallback() {
    this._abortController?.abort();
  }

  _onCartUpdate = (event) => {
    event.promise?.then(() => this._refresh()).catch(() => {});
  };

  async _refresh() {
    let cart;
    try {
      const res = await fetch('/cart.js');
      cart = await res.json();
    } catch (_) {
      return;
    }

    const subtotal = nonGwpSubtotal(cart.items);
    const remaining = Math.max(0, this._threshold - subtotal);
    const meets = this._threshold > 0 && subtotal >= this._threshold;

    if (this._amountEl) this._amountEl.textContent = formatMoney(remaining);
    if (this._msgEl) {
      meets ? this._msgEl.setAttribute('hidden', '') : this._msgEl.removeAttribute('hidden');
    }
  }
}

// ---------------------------------------------------------------------------
// Register custom elements
// ---------------------------------------------------------------------------

if (!customElements.get('gwp-progress-bar')) {
  customElements.define('gwp-progress-bar', GwpProgressBar);
}

if (!customElements.get('gwp-pdp-message')) {
  customElements.define('gwp-pdp-message', GwpPdpMessage);
}
