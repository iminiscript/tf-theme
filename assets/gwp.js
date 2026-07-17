/**
 * GWP (Gift With Purchase) — native auto-add / remove + progress bar.
 *
 * Exports nothing. Defines two custom elements:
 *  - <gwp-progress-bar>  — cart drawer / cart page bar + reconcile engine
 *  - <gwp-pdp-message>   — PDP spend-goal message (display only)
 *
 * Anti-loop guards:
 *  1. Mutation lock (_mutating)    — skip evaluate() while a cart mutation is in flight
 *  2. State memoization (_lastState{meets,has,qty,total}) — return early when nothing changed
 *  3. Transient-zero guard         — ignore a briefly-zero total_price during async refresh
 */

import { StandardEvents } from '@shopify/events';
import { formatMoney } from '@theme/money-formatting';

/* ── helpers ──────────────────────────────────────────────────────────────── */

/**
 * Returns the Shopify cart route root (locale-aware).
 * @returns {string}
 */
function cartRoot() {
  return (typeof Shopify !== 'undefined' && Shopify.routes && Shopify.routes.root)
    ? Shopify.routes.root
    : '/';
}

/**
 * Fetch the cart as JSON.
 * @returns {Promise<object>}
 */
async function fetchCart() {
  const res = await fetch(cartRoot() + 'cart.js', {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) throw new Error('[GWP] cart.js fetch failed: ' + res.status);
  return res.json();
}

/**
 * Sum final_line_price for all non-GWP items (integer cents).
 * @param {Array} items
 * @returns {number}
 */
function nonGwpSubtotal(items) {
  let total = 0;
  for (const item of items) {
    const isGwp = item.properties && String(item.properties._isGWP) === 'true';
    if (!isGwp) total += item.final_line_price;
  }
  return total;
}

/**
 * Find the managed gift line (variant id + _isGWP property).
 * @param {Array} items
 * @param {number} variantId
 * @returns {object|undefined}
 */
function findGiftLine(items, variantId) {
  return items.find(
    (item) => item.variant_id === variantId && item.properties && String(item.properties._isGWP) === 'true'
  );
}

/* ── GwpProgressBar ──────────────────────────────────────────────────────── */

if (!customElements.get('gwp-progress-bar')) {
  class GwpProgressBar extends HTMLElement {
    connectedCallback() {
      /** @type {number} Threshold in integer cents */
      this._threshold = parseInt(this.dataset.threshold || '0', 10);
      /** @type {number} Gift variant id */
      this._variantId = parseInt(this.dataset.variantId || '0', 10);
      /** @type {string} Shopify money format string */
      this._moneyFormat = this.dataset.moneyFormat || '${{amount}}';
      /** @type {string} ISO currency code */
      this._currency = this.dataset.currency || 'USD';

      // Anti-loop: mutation lock
      this._mutating = false;
      // Anti-loop: state memoization
      this._lastState = null;
      // Transient-zero guard
      this._lastKnownTotal = 0;
      this._lastFetchTime = 0;

      if (!this._variantId) {
        console.warn('[GWP] No gift product configured — set gwp_product in Theme Editor > Gift with purchase.');
        return;
      }

      if (!this._threshold) {
        console.warn('[GWP] Spend threshold is 0 — set gwp_threshold in Theme Editor > Gift with purchase.');
        return;
      }

      // Evaluate on initial load
      this._evaluate();

      // React to cart mutations (user add-to-cart, etc.)
      this._onCartUpdate = () => this._evaluate();
      document.addEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);

      // Re-init after Section Rendering API morphs (cart drawer re-render)
      this._onSectionLoad = () => this._evaluate();
      document.addEventListener('shopify:section:load', this._onSectionLoad);
      document.addEventListener('section:updated', this._onSectionLoad);
    }

    disconnectedCallback() {
      document.removeEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);
      document.removeEventListener('shopify:section:load', this._onSectionLoad);
      document.removeEventListener('section:updated', this._onSectionLoad);
    }

    async _evaluate() {
      // Anti-loop guard #1: skip while a mutation is in flight
      if (this._mutating) return;

      let cart;
      try {
        cart = await fetchCart();
      } catch (err) {
        console.warn('[GWP] Could not read cart:', err);
        return;
      }

      const now = Date.now();

      // Anti-loop guard #3: transient-zero guard
      // During an async cart refresh total_price can briefly read 0.
      // Ignore if the last known total was > 0 and less than 400ms have elapsed.
      if (cart.total_price === 0 && this._lastKnownTotal > 0 && (now - this._lastFetchTime) < 400) {
        return;
      }
      this._lastFetchTime = now;

      // Compute non-GWP subtotal in integer cents
      const subtotal = nonGwpSubtotal(cart.items);
      if (subtotal > 0) this._lastKnownTotal = subtotal;

      const threshold = this._threshold;
      const meets = subtotal >= threshold;

      // Identify managed gift line by variant id + _isGWP property
      const giftLine = findGiftLine(cart.items, this._variantId);
      const has = Boolean(giftLine);
      const qty = giftLine ? giftLine.quantity : 0;

      // Anti-loop guard #2: state memoization
      // Return early (but still repaint) when nothing actionable changed.
      const newState = { meets, has, qty, total: subtotal };
      if (
        this._lastState &&
        this._lastState.meets === meets &&
        this._lastState.has === has &&
        this._lastState.qty === qty &&
        this._lastState.total === subtotal
      ) {
        this._paintBar(subtotal, threshold);
        return;
      }
      this._lastState = newState;

      // Update visual
      this._paintBar(subtotal, threshold);

      // Reconcile cart state
      if (meets && !has) {
        await this._addGift();
      } else if (!meets && has) {
        await this._removeGift(cart, giftLine);
      } else if (meets && has && qty !== 1) {
        await this._fixQty(cart, giftLine);
      }
    }

    /**
     * Update fill width and messaging.
     * @param {number} subtotal  Non-GWP subtotal in cents
     * @param {number} threshold Threshold in cents
     */
    _paintBar(subtotal, threshold) {
      const fill = this.querySelector('[data-gwp="fill"]');
      if (!fill) return;

      const pct = threshold > 0 ? Math.min(100, (subtotal / threshold) * 100) : 0;
      // Width MUST be set via inline style — not a CSS custom property
      fill.style.width = pct + '%';

      const meets = subtotal >= threshold;

      if (meets) {
        this.dataset.unlocked = '';
      } else {
        delete this.dataset.unlocked;
        const amountEl = this.querySelector('[data-gwp="amount"]');
        if (amountEl) {
          const remaining = Math.max(0, threshold - subtotal);
          amountEl.textContent = formatMoney(remaining, this._moneyFormat, this._currency);
        }
      }
    }

    async _addGift() {
      this._mutating = true;
      try {
        const res = await fetch(cartRoot() + 'cart/add.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            items: [{ id: this._variantId, quantity: 1, properties: { _isGWP: 'true' } }]
          })
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          console.warn('[GWP] Add gift failed:', body.description || res.status);
        }
        // Reset state cache so next evaluate re-reads fresh cart
        this._lastState = null;
        this._lastKnownTotal = 0;
      } catch (err) {
        console.warn('[GWP] Add gift error:', err);
      } finally {
        this._mutating = false;
      }
      // Re-evaluate now that lock is cleared (no await — fire-and-forget)
      this._evaluate();
    }

    async _removeGift(cart, giftLine) {
      this._mutating = true;
      try {
        // Re-derive 1-based line index at mutation time (lines can shift)
        const lineIndex = cart.items.findIndex(
          (item) => item.variant_id === this._variantId && item.properties && String(item.properties._isGWP) === 'true'
        ) + 1;
        if (lineIndex < 1) return;

        await fetch(cartRoot() + 'cart/change.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ line: lineIndex, quantity: 0 })
        });
        this._lastState = null;
        this._lastKnownTotal = 0;
      } catch (err) {
        console.warn('[GWP] Remove gift error:', err);
      } finally {
        this._mutating = false;
      }
      this._evaluate();
    }

    async _fixQty(cart, giftLine) {
      this._mutating = true;
      try {
        const lineIndex = cart.items.findIndex(
          (item) => item.variant_id === this._variantId && item.properties && String(item.properties._isGWP) === 'true'
        ) + 1;
        if (lineIndex < 1) return;

        await fetch(cartRoot() + 'cart/change.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ line: lineIndex, quantity: 1 })
        });
        this._lastState = null;
        this._lastKnownTotal = 0;
      } catch (err) {
        console.warn('[GWP] Fix gift quantity error:', err);
      } finally {
        this._mutating = false;
      }
      this._evaluate();
    }
  }

  customElements.define('gwp-progress-bar', GwpProgressBar);
}

/* ── GwpPdpMessage — display-only PDP spend-goal message ─────────────────── */

if (!customElements.get('gwp-pdp-message')) {
  class GwpPdpMessage extends HTMLElement {
    connectedCallback() {
      this._threshold = parseInt(this.dataset.threshold || '0', 10);
      this._moneyFormat = this.dataset.moneyFormat || '${{amount}}';
      this._currency = this.dataset.currency || 'USD';

      this._onCartUpdate = () => this._update();
      document.addEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);
      document.addEventListener('shopify:section:load', this._onCartUpdate);
      document.addEventListener('section:updated', this._onCartUpdate);

      this._update();
    }

    disconnectedCallback() {
      document.removeEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);
      document.removeEventListener('shopify:section:load', this._onCartUpdate);
      document.removeEventListener('section:updated', this._onCartUpdate);
    }

    async _update() {
      if (!this._threshold) return;
      try {
        const cart = await fetchCart();
        const subtotal = nonGwpSubtotal(cart.items);
        const meets = subtotal >= this._threshold;

        const messageEl = this.querySelector('.gwp-pdp__message');
        const successEl = this.querySelector('.gwp-pdp__success');
        const amountEl = this.querySelector('[data-gwp-pdp="amount"]');

        if (meets) {
          if (messageEl) messageEl.style.display = 'none';
          if (successEl) successEl.style.display = '';
        } else {
          if (messageEl) messageEl.style.display = '';
          if (successEl) successEl.style.display = 'none';
          if (amountEl) {
            const remaining = Math.max(0, this._threshold - subtotal);
            amountEl.textContent = formatMoney(remaining, this._moneyFormat, this._currency);
          }
        }
      } catch (err) {
        console.warn('[GWP] PDP message update failed:', err);
      }
    }
  }

  customElements.define('gwp-pdp-message', GwpPdpMessage);
}
