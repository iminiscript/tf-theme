import { Component } from '@theme/component';
import { CartLinesUpdateEvent, StandardEvents } from '@shopify/events';
import { fetchConfig } from '@theme/utilities';
import { formatMoney } from '@theme/money-formatting';
import { morphSection } from '@theme/section-renderer';

// ── Module-level anti-loop guards ──────────────────────────────────────────
/** @type {boolean} */
let _mutationLock = false;

/** @type {number} */
let _lastKnownTotal = 0;

/** @type {number} */
let _lastTotalTimestamp = 0;

/** @type {{ meets: boolean|null, has: boolean|null, qty: number|null, total: number }} */
const _memo = { meets: null, has: null, qty: null, total: -1 };

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Returns true if the cart line is a GWP-managed line.
 * Accepts _isGWP values: 'true', true, 1, '1'.
 * @param {{ properties?: Record<string, unknown> }} item
 * @returns {boolean}
 */
function isGwpLine(item) {
  const v = item.properties?._isGWP;
  return v === 'true' || v === true || v === 1 || v === '1';
}

/**
 * Sums final_line_price for all non-GWP cart lines, in cents.
 * @param {Array<{ final_line_price: number, properties?: Record<string, unknown> }>} items
 * @returns {number}
 */
function nonGiftSubtotal(items) {
  return items.reduce((acc, item) => (isGwpLine(item) ? acc : acc + item.final_line_price), 0);
}

/**
 * Collects data-section-id values from all cart-items-component elements.
 * @returns {string[]}
 */
function getCartSectionIds() {
  return Array.from(document.querySelectorAll('cart-items-component'))
    .map((el) => /** @type {HTMLElement} */ (el).dataset.sectionId)
    .filter(Boolean);
}

// ── GwpProgressBar ─────────────────────────────────────────────────────────

/**
 * @typedef {object} Refs
 * @property {HTMLElement} [gwpFill]
 * @property {HTMLElement} [gwpMessage]
 * @property {HTMLElement} [gwpSuccess]
 */

/**
 * GwpProgressBar custom element.
 * Renders a tiered progress bar toward a spend threshold, auto-adds and
 * auto-removes the configured gift product, and keeps the gift quantity at 1.
 *
 * Anti-loop design:
 *  - Module-level _mutationLock: returned early from evaluate() while a mutation is in flight.
 *  - Module-level _memo: returned early from evaluate() when state hasn't changed.
 *  - Transient-zero guard: ignores cart.total_price === 0 blips within 400ms of last non-zero total.
 *
 * @extends {Component<Refs>}
 */
class GwpProgressBar extends Component {
  /** @type {number[]} Threshold cents values sorted ascending */
  _thresholds = [];

  /** @type {number} Variant id of the gift product */
  _giftVariantId = 0;

  /** @type {number} Which tier triggers the auto-add (1-based) */
  _addTier = 1;

  /** @type {string} Shopify money format string */
  _moneyFormat = '{{amount}}';

  /** @type {((event: Event) => void) | null} */
  _onCartUpdate = null;

  connectedCallback() {
    super.connectedCallback();
    this._readDataAttrs();

    this._onCartUpdate = async (event) => {
      if (_mutationLock) return;
      try {
        // Await the event promise if present (ensures we see the post-mutation cart)
        if (/** @type {any} */ (event).promise) {
          await /** @type {any} */ (event).promise;
        }
        const cart = await fetch('/cart.js').then((r) => r.json());
        this._evaluate(cart);
      } catch (err) {
        console.warn('[GWP]', err);
      }
    };

    document.addEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);

    // Initial paint from Liquid-rendered cart total
    this._paint(parseInt(this.dataset.gwpTotal || '0', 10));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._onCartUpdate) {
      document.removeEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);
    }
  }

  /** Re-reads data attributes and repaints after Section Rendering API morphs. */
  updatedCallback() {
    this._readDataAttrs();
    this._paint(parseInt(this.dataset.gwpTotal || '0', 10));
  }

  /** Reads all data attributes from the element. */
  _readDataAttrs() {
    this._thresholds = this._parseThresholds();
    this._giftVariantId = parseInt(this.dataset.gwpGiftVariant || '0', 10);
    this._addTier = parseInt(this.dataset.gwpAddTier || '1', 10);
    this._moneyFormat = this.dataset.gwpMoneyFormat || '{{amount}}';
  }

  /**
   * Parses the comma-separated threshold cents from data-gwp-thresholds.
   * @returns {number[]}
   */
  _parseThresholds() {
    const raw = this.dataset.gwpThresholds || '';
    return raw
      .split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !isNaN(n) && n > 0)
      .sort((a, b) => a - b);
  }

  /**
   * Returns the label for a given tier index (1-based for tiers 1–5, 0 for start).
   * @param {number} tierIndex
   * @returns {string}
   */
  _getLabelForTier(tierIndex) {
    if (tierIndex === 0) return this.dataset.gwpLabelZero || 'Start';
    return this.dataset[`gwpLabel${tierIndex}`] || '';
  }

  /**
   * Repaints the progress bar for the given cart subtotal (cents, non-gift only).
   * @param {number} totalCents
   */
  _paint(totalCents) {
    const thresholds = this._thresholds;
    if (!thresholds.length) return;

    const maxThreshold = thresholds[thresholds.length - 1];

    // ── Fill ──
    const fillEl = this.querySelector('[data-gwp-fill]');
    if (fillEl instanceof HTMLElement) {
      const fillPct = Math.min(100, (totalCents / maxThreshold) * 100);
      fillEl.style.width = fillPct + '%';
    }

    // ── Markers ──
    const markers = this.querySelectorAll('[data-gwp-marker]');
    markers.forEach((marker, i) => {
      const markerThreshold = thresholds[i];
      if (markerThreshold !== undefined) {
        marker.classList.toggle('gwp__marker--reached', totalCents >= markerThreshold);
      }
    });

    // ── Success / progress message ──
    const atMax = totalCents >= maxThreshold;
    this.classList.toggle('gwp--success', atMax);

    const msgEl = this.querySelector('[data-gwp-message]');
    const successEl = this.querySelector('[data-gwp-success]');

    if (atMax) {
      if (msgEl instanceof HTMLElement) msgEl.hidden = true;
      if (successEl instanceof HTMLElement) successEl.hidden = false;
    } else {
      if (successEl instanceof HTMLElement) successEl.hidden = true;
      if (msgEl instanceof HTMLElement) {
        msgEl.hidden = false;
        const nextThreshold = thresholds.find((t) => t > totalCents) ?? maxThreshold;
        const nextTierIndex = thresholds.indexOf(nextThreshold) + 1;
        const nextLabel = this._getLabelForTier(nextTierIndex);
        const amountAway = nextThreshold - totalCents;
        const formatted = formatMoney(amountAway, this._moneyFormat);
        const template = this.dataset.gwpProgressText || 'Spend {{ amount_away }} more for {{ next_tier }}';
        msgEl.textContent = template
          .replace('{{ amount_away }}', formatted)
          .replace('{{ next_tier }}', nextLabel);
      }
    }
  }

  /**
   * Evaluates cart state and reconciles the gift line (add / remove / fix qty).
   * Protected by mutation lock + state memoization + transient-zero guard.
   * @param {{ items: Array<any>, total_price: number }} cart
   */
  async _evaluate(cart) {
    if (_mutationLock) return;

    const thresholds = this._thresholds;
    const giftVariantId = this._giftVariantId;
    if (!thresholds.length || !giftVariantId) return;

    const items = cart.items || [];
    const nonGiftTotal = nonGiftSubtotal(items);

    // ── Transient-zero guard ──
    // Ignore brief total_price === 0 blips that occur during async refreshes.
    if (cart.total_price === 0 && _lastKnownTotal > 0 && Date.now() - _lastTotalTimestamp < 400) {
      this._paint(nonGiftTotal);
      return;
    }

    // Trigger threshold for the configured tier
    const tierIndex = Math.min(this._addTier, thresholds.length) - 1;
    const triggerThreshold = thresholds[tierIndex];

    const meets = nonGiftTotal >= triggerThreshold;

    // Find the managed gift line (variant id + _isGWP)
    const managedGift = items.find(
      (item) => item.variant_id === giftVariantId && isGwpLine(item)
    );
    const has = !!managedGift;
    const qty = managedGift?.quantity ?? 0;

    // ── State memoization ──
    if (
      meets === _memo.meets &&
      has === _memo.has &&
      qty === _memo.qty &&
      nonGiftTotal === _memo.total
    ) {
      this._paint(nonGiftTotal);
      return;
    }

    // Update memo and timestamps
    _memo.meets = meets;
    _memo.has = has;
    _memo.qty = qty;
    _memo.total = nonGiftTotal;
    _lastKnownTotal = cart.total_price;
    _lastTotalTimestamp = Date.now();

    this._paint(nonGiftTotal);

    // ── Reconcile ──
    _mutationLock = true;
    try {
      if (meets && !has) {
        await this._addGift();
      } else if (!meets && has) {
        // Recompute line index at mutation time
        const freshItems = await fetch('/cart.js').then((r) => r.json()).then((c) => c.items);
        const freshGift = freshItems.find(
          (item) => item.variant_id === giftVariantId && isGwpLine(item)
        );
        if (freshGift) {
          const line = freshItems.indexOf(freshGift) + 1;
          await this._removeGift(line);
        }
      } else if (meets && has && qty !== 1) {
        const freshItems = await fetch('/cart.js').then((r) => r.json()).then((c) => c.items);
        const freshGift = freshItems.find(
          (item) => item.variant_id === giftVariantId && isGwpLine(item)
        );
        if (freshGift) {
          const line = freshItems.indexOf(freshGift) + 1;
          await this._setGiftQty(line, 1);
        }
      }
    } catch (err) {
      if (/** @type {any} */ (err)?.status === 422) {
        console.warn('[GWP] Gift variant unavailable, skipping add');
      } else {
        console.error('[GWP] Cart mutation failed:', err);
      }
    } finally {
      _mutationLock = false;
    }
  }

  /**
   * Adds the gift line to the cart via /cart/add.js.
   */
  async _addGift() {
    const sectionIds = getCartSectionIds();
    const deferredEventPromise = CartLinesUpdateEvent.createPromise();

    document.dispatchEvent(
      new CartLinesUpdateEvent({
        action: 'add',
        context: 'gwp',
        lines: [{ id: String(this._giftVariantId), quantity: 1 }],
        promise: deferredEventPromise.promise,
      })
    );

    const body = JSON.stringify({
      items: [
        {
          id: this._giftVariantId,
          quantity: 1,
          properties: { _isGWP: 'true', _gwp_tier: String(this._addTier) },
        },
      ],
      sections: sectionIds.join(','),
    });

    const response = await fetch('/cart/add.js', fetchConfig('json', { body }));
    const data = await response.json();

    if (!response.ok) {
      const err = Object.assign(new Error(data.description || 'GWP add failed'), {
        status: response.status,
      });
      deferredEventPromise.reject(err);
      throw err;
    }

    await this._morphSections(data.sections || {});

    const updatedCart = await fetch('/cart.js').then((r) => r.json());
    deferredEventPromise.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(updatedCart),
      detail: {
        items: updatedCart.items,
        sections: data.sections,
        source: 'gwp-progress-bar',
        didError: false,
      },
    });

    this._paint(nonGiftSubtotal(updatedCart.items));
  }

  /**
   * Removes the gift line from the cart via /cart/change.js (quantity → 0).
   * @param {number} line 1-based line index
   */
  async _removeGift(line) {
    const sectionIds = getCartSectionIds();
    const deferredEventPromise = CartLinesUpdateEvent.createPromise();

    document.dispatchEvent(
      new CartLinesUpdateEvent({
        action: 'remove',
        context: 'gwp',
        lines: [{ id: String(this._giftVariantId), quantity: 0 }],
        promise: deferredEventPromise.promise,
      })
    );

    const body = JSON.stringify({
      line,
      quantity: 0,
      sections: sectionIds.join(','),
    });

    const response = await fetch('/cart/change.js', fetchConfig('json', { body }));
    const data = await response.json();

    if (!response.ok) {
      const err = Object.assign(new Error(data.description || 'GWP remove failed'), {
        status: response.status,
      });
      deferredEventPromise.reject(err);
      throw err;
    }

    await this._morphSections(data.sections || {});

    const updatedCart = await fetch('/cart.js').then((r) => r.json());
    deferredEventPromise.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(updatedCart),
      detail: {
        items: updatedCart.items,
        sections: data.sections,
        source: 'gwp-progress-bar',
        didError: false,
      },
    });

    this._paint(nonGiftSubtotal(updatedCart.items));
  }

  /**
   * Fixes the gift quantity to the specified value via /cart/change.js.
   * @param {number} line 1-based line index
   * @param {number} qty  desired quantity (always 1)
   */
  async _setGiftQty(line, qty) {
    const sectionIds = getCartSectionIds();
    const body = JSON.stringify({
      line,
      quantity: qty,
      sections: sectionIds.join(','),
    });

    const response = await fetch('/cart/change.js', fetchConfig('json', { body }));
    const data = await response.json();

    if (!response.ok) {
      throw Object.assign(new Error(data.description || 'GWP qty fix failed'), {
        status: response.status,
      });
    }

    await this._morphSections(data.sections || {});
  }

  /**
   * Morphs all returned section HTML fragments into the DOM.
   * @param {Record<string, string>} sections
   */
  async _morphSections(sections) {
    for (const [sectionId, html] of Object.entries(sections)) {
      if (sectionId && html) {
        await morphSection(sectionId, html, { mode: 'hydration' });
      }
    }
  }
}

customElements.define('gwp-progress-bar', GwpProgressBar);

// ── GwpPdpMessage ───────────────────────────────────────────────────────────

/**
 * Minimal inline PDP progress message.
 * Fetches /cart.js on connect, on window focus, and on cart updates to show
 * how far the shopper is from the next gift threshold.
 */
class GwpPdpMessage extends Component {
  /** @type {number[]} */
  _thresholds = [];

  /** @type {string} */
  _moneyFormat = '{{amount}}';

  /** @type {((event: Event) => void) | null} */
  _onCartUpdate = null;

  /** @type {(() => void) | null} */
  _onFocus = null;

  connectedCallback() {
    super.connectedCallback();
    this._thresholds = this._parseThresholds();
    this._moneyFormat = this.dataset.gwpMoneyFormat || '{{amount}}';

    this._onCartUpdate = async (event) => {
      try {
        if (/** @type {any} */ (event).promise) {
          await /** @type {any} */ (event).promise;
        }
        const cart = await fetch('/cart.js').then((r) => r.json());
        this._renderMessage(cart);
      } catch {
        // ignore network errors silently
      }
    };

    this._onFocus = async () => {
      try {
        const cart = await fetch('/cart.js').then((r) => r.json());
        this._renderMessage(cart);
      } catch {
        // ignore
      }
    };

    document.addEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);
    window.addEventListener('focus', this._onFocus);

    // Initial fetch
    fetch('/cart.js')
      .then((r) => r.json())
      .then((cart) => this._renderMessage(cart))
      .catch((err) => console.warn('[GWP PDP]', err));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._onCartUpdate) {
      document.removeEventListener(StandardEvents.cartLinesUpdate, this._onCartUpdate);
    }
    if (this._onFocus) {
      window.removeEventListener('focus', this._onFocus);
    }
  }

  /**
   * @returns {number[]}
   */
  _parseThresholds() {
    const raw = this.dataset.gwpThresholds || '';
    return raw
      .split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !isNaN(n) && n > 0)
      .sort((a, b) => a - b);
  }

  /**
   * Returns the label for a given tier index.
   * @param {number} tierIndex 1-based
   * @returns {string}
   */
  _getLabelForTier(tierIndex) {
    if (tierIndex === 0) return this.dataset.gwpLabelZero || 'Start';
    return this.dataset[`gwpLabel${tierIndex}`] || '';
  }

  /**
   * Re-renders the inline message from the current cart state.
   * @param {{ items: Array<any>, total_price: number }} cart
   */
  _renderMessage(cart) {
    const items = cart.items || [];
    const nonGiftTotal = nonGiftSubtotal(items);
    const thresholds = this._thresholds;
    if (!thresholds.length) return;

    const msgEl = this.querySelector('[data-gwp-pdp-message]');
    if (!(msgEl instanceof HTMLElement)) return;

    const maxThreshold = thresholds[thresholds.length - 1];

    if (nonGiftTotal >= maxThreshold) {
      msgEl.textContent = this.dataset.gwpSuccessText || "You've unlocked your free gift!";
    } else {
      const nextThreshold = thresholds.find((t) => t > nonGiftTotal) ?? maxThreshold;
      const nextTierIndex = thresholds.indexOf(nextThreshold) + 1;
      const nextLabel = this._getLabelForTier(nextTierIndex);
      const amountAway = nextThreshold - nonGiftTotal;
      const formatted = formatMoney(amountAway, this._moneyFormat);
      const template = this.dataset.gwpProgressText || 'Spend {{ amount_away }} more for {{ next_tier }}';
      msgEl.textContent = template
        .replace('{{ amount_away }}', formatted)
        .replace('{{ next_tier }}', nextLabel);
    }
  }
}

customElements.define('gwp-pdp-message', GwpPdpMessage);
