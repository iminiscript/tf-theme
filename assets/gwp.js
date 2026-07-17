/**
 * Gift-with-purchase (GWP) — auto-add/remove and progress bar.
 *
 * Defines two custom elements:
 *   <gwp-progress-bar> — rendered in the cart drawer and cart page.
 *   <gwp-pdp-message>  — optional PDP "spend $X for your free gift" line.
 *
 * Key behaviors:
 *   • Intercepts window.fetch and XMLHttpRequest to catch all /cart/* writes
 *     and re-evaluate gift eligibility live (no page refresh).
 *   • Reconcile is protected by a mutex lock + state memoization to prevent
 *     infinite loops.
 *   • Transient zero-total carts (< 400 ms since last non-zero) are ignored
 *     to avoid removing the gift during brief async fetch gaps.
 *   • Threshold comparison is always in INTEGER CENTS.
 *   • The managed gift is identified by BOTH variant id AND _isGWP property —
 *     a shopper's own manual add of the same product is never touched.
 *   • Gift quantity is always exactly 1.
 *
 * Network patching is guarded by window.__gwpFetchWrapped so it runs only
 * once per page even if the snippet is included multiple times.
 */

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Sum final_line_price for all non-GWP items.
 * @param {Array} items - cart.items array from /cart.js
 * @returns {number} subtotal in cents
 */
function nonGwpSubtotal(items) {
  return items.reduce((sum, item) => {
    return isGwpItem(item) ? sum : sum + item.final_line_price;
  }, 0);
}

/**
 * Return true if a cart item carries the _isGWP property.
 * @param {Object} item - single cart item from /cart.js
 * @returns {boolean}
 */
function isGwpItem(item) {
  const v = (item.properties || {})._isGWP;
  return v === 'true' || v === true || v === '1' || v === 1;
}

/**
 * Find the managed gift line: matching variant id AND _isGWP property.
 * @param {Array} items
 * @param {number} variantId
 * @returns {Object|null}
 */
function findGift(items, variantId) {
  return items.find(
    (item) => item.variant_id === variantId && isGwpItem(item)
  ) || null;
}

/**
 * Format an integer cents value as a money string.
 * Uses Shopify.formatMoney when available; falls back to simple $ formatter.
 * @param {number} cents
 * @returns {string}
 */
function formatMoney(cents) {
  if (window.Shopify?.formatMoney && window.Shopify.money_format) {
    return window.Shopify.formatMoney(cents, window.Shopify.money_format);
  }
  return '$' + (cents / 100).toFixed(2);
}

/**
 * Notify all GWP custom elements on the page that the cart has changed.
 */
function notifyAll() {
  document.querySelectorAll('gwp-progress-bar').forEach((el) => {
    if (typeof el._evaluate === 'function') el._evaluate();
  });
  document.querySelectorAll('gwp-pdp-message').forEach((el) => {
    if (typeof el._refresh === 'function') el._refresh();
  });
}

/**
 * Patch window.fetch to intercept cart writes. Runs once per page.
 */
function patchFetch() {
  const original = window.fetch;
  const cartPaths = ['/cart/add', '/cart/change', '/cart/update', '/cart/clear'];

  window.fetch = async function (...args) {
    const response = await original.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
      const method = ((args[1]?.method) || 'GET').toUpperCase();
      if (method === 'POST' && cartPaths.some((p) => url.includes(p))) {
        if (response.ok) {
          notifyAll();
        }
      }
    } catch (_) { /* silent — never break fetch */ }
    return response;
  };
}

/**
 * Patch XMLHttpRequest.prototype to intercept cart writes. Runs once per page.
 */
function patchXhr() {
  const cartPaths = ['/cart/add', '/cart/change', '/cart/update', '/cart/clear'];
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__gwpMethod = (method || '').toUpperCase();
    this.__gwpUrl = url || '';
    return origOpen.apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (
        this.__gwpMethod === 'POST' &&
        this.status >= 200 &&
        this.status < 300 &&
        cartPaths.some((p) => this.__gwpUrl.includes(p))
      ) {
        notifyAll();
      }
    }, { once: true });
    return origSend.apply(this, args);
  };
}

// ---------------------------------------------------------------------------
// GwpProgressBar — cart drawer + cart page
// ---------------------------------------------------------------------------

class GwpProgressBar extends HTMLElement {
  // Class field initializers (ES2022 — supported by all modern browsers)
  _lock = false;
  _memo = null;
  _lastNonZeroTotal = 0;
  _lastNonZeroAt = 0;
  _abortController = null;

  connectedCallback() {
    // Read data attributes set by Liquid
    this._variantId = parseInt(this.dataset.variantId, 10);
    this._threshold = parseInt(this.dataset.threshold, 10);

    // Gather role-hooked elements
    this._fill = this.querySelector('[data-gwp="fill"]');
    this._amountEl = this.querySelector('[data-gwp="amount"]');
    this._nextText = this.querySelector('[data-gwp="nextText"]');
    this._successMsg = this.querySelector('[data-gwp="successMessage"]');

    // AbortController cleans up listeners when the element leaves the DOM
    this._abortController = new AbortController();
    const { signal } = this._abortController;

    document.addEventListener('cart:update', () => this._evaluate(), { signal });
    document.addEventListener('shopify:section:load', () => this._evaluate(), { signal });

    // Paint initial state immediately from Liquid-computed subtotal (no flash)
    const initialSubtotal = parseInt(this.dataset.subtotal, 10) || 0;
    this._paintBar(initialSubtotal);

    // Patch network calls once per page
    if (!window.__gwpFetchWrapped) {
      window.__gwpFetchWrapped = true;
      patchFetch();
      patchXhr();
    }

    // Full reconcile on load (handles returning shopper already over threshold)
    this._evaluate();
  }

  disconnectedCallback() {
    this._abortController?.abort();
  }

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

    // Ignore transient zero totals (< 400 ms since last non-zero cart total)
    if (total === 0 && this._lastNonZeroTotal > 0) {
      if (Date.now() - this._lastNonZeroAt < 400) return;
    }
    if (total > 0) {
      this._lastNonZeroTotal = total;
      this._lastNonZeroAt = Date.now();
    }

    // Compute non-GWP subtotal (integer cents)
    const subtotal = nonGwpSubtotal(cart.items);
    const meets = this._threshold > 0 && subtotal >= this._threshold;
    const gift = findGift(cart.items, this._variantId);
    const has = !!gift;
    const qty = gift ? gift.quantity : 0;

    // State memoization — skip work if nothing changed
    const stateKey = JSON.stringify({ meets, has, qty, total: subtotal });
    const changed = stateKey !== this._memo;
    this._memo = stateKey;

    // Always paint the bar with latest subtotal (handles partial progress)
    this._paintBar(subtotal);
    // Mark GWP line items as locked in the DOM
    this._lockGiftLines(cart.items);

    if (!changed) return;

    // Reconcile cart via mutex
    this._lock = true;
    try {
      if (meets && !has) {
        // Add gift (quantity hardcoded to 1; idempotent: only when absent)
        await this._addGift();
      } else if (!meets && has) {
        // Remove gift when subtotal drops below threshold
        await this._removeGift(gift);
      } else if (meets && has && qty !== 1) {
        // Correct quantity if shopper somehow changed it to ≠ 1
        await this._setGiftQty(gift, 1);
      }
    } finally {
      this._lock = false;
    }
  }

  // -------------------------------------------------------------------------
  // Cart API
  // -------------------------------------------------------------------------

  /**
   * Add the gift with quantity:1 and _isGWP:'true' property.
   */
  async _addGift() {
    await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            id: this._variantId,
            quantity: 1,
            properties: { _isGWP: 'true' },
          },
        ],
      }),
    });
  }

  /**
   * Remove the gift line (set quantity to 0).
   * @param {Object} gift - cart item object from /cart.js
   */
  async _removeGift(gift) {
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: gift.key, quantity: 0 }),
    });
  }

  /**
   * Force the gift quantity back to 1.
   * @param {Object} gift - cart item object from /cart.js
   * @param {number} qty  - desired quantity (always 1)
   */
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

  /**
   * Update the progress bar fill and messaging based on current subtotal.
   * Fill width is set exclusively via inline style — never via CSS.
   * @param {number} subtotal - non-GWP subtotal in cents
   */
  _paintBar(subtotal) {
    if (!this._fill) return;

    const pct =
      this._threshold > 0
        ? Math.min(100, (subtotal / this._threshold) * 100)
        : 0;

    // Fill width set by JS only (gwp.css gives width:0 baseline + transition)
    this._fill.style.width = pct + '%';

    const meets = this._threshold > 0 && subtotal >= this._threshold;
    const remaining = Math.max(0, this._threshold - subtotal);

    // Update the amount span inside the progress message
    if (this._amountEl) {
      this._amountEl.textContent = formatMoney(remaining);
    }

    // Toggle progress message vs success message
    if (this._nextText) {
      meets
        ? this._nextText.setAttribute('data-hidden', '')
        : this._nextText.removeAttribute('data-hidden');
    }
    if (this._successMsg) {
      meets
        ? this._successMsg.setAttribute('data-visible', '')
        : this._successMsg.removeAttribute('data-visible');
    }
  }

  /**
   * Add data-is-gwp='true' to cart line item DOM rows for GWP items,
   * so gwp.css can hide their quantity steppers and remove buttons.
   * @param {Array} items - cart.items from /cart.js
   */
  _lockGiftLines(items) {
    items.forEach((item) => {
      if (!isGwpItem(item)) return;
      const lineKey = item.key;
      // Try common Horizon cart row selectors
      const selectors = [
        `[data-line-item-key="${lineKey}"]`,
        `[data-cart-item-key="${lineKey}"]`,
        `[data-key="${lineKey}"]`,
      ];
      selectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => {
          el.setAttribute('data-is-gwp', 'true');
        });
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

    document.addEventListener('cart:update', () => this._refresh(), { signal });

    this._refresh();
  }

  disconnectedCallback() {
    this._abortController?.abort();
  }

  /**
   * Fetch current cart and update the PDP message with remaining amount.
   */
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

    if (this._amountEl) {
      this._amountEl.textContent = formatMoney(remaining);
    }

    // Hide the message once the threshold is met
    if (this._msgEl) {
      meets
        ? this._msgEl.setAttribute('hidden', '')
        : this._msgEl.removeAttribute('hidden');
    }
  }
}

// ---------------------------------------------------------------------------
// Register custom elements (guarded against double-registration)
// ---------------------------------------------------------------------------

if (!customElements.get('gwp-progress-bar')) {
  customElements.define('gwp-progress-bar', GwpProgressBar);
}

if (!customElements.get('gwp-pdp-message')) {
  customElements.define('gwp-pdp-message', GwpPdpMessage);
}
