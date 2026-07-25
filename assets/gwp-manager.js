/**
 * Gift-with-purchase manager custom element.
 *
 * Listens for CartLinesUpdateEvent (via StandardEvents.cartLinesUpdate), debounces
 * 400 ms, then decides whether to auto-add or auto-remove a configured gift variant
 * based on the non-gift cart subtotal vs the configured threshold.
 *
 * After any add/remove it re-renders the cart drawer (and /cart page if open) via the
 * Section Rendering API + morphSection, then calls _updateAllBars() to sync the
 * progress bar UI across all [data-gwp-progress-bar] elements without a page reload.
 *
 * Does NOT extend Component deliberately — gwp-manager is recreated on each cart
 * re-render (innerHTML replacement) so it must clean up via disconnectedCallback.
 */

import { StandardEvents } from '@shopify/events';
import { formatMoney } from '@theme/money-formatting';
import { morphSection } from '@theme/section-renderer';

class GwpManager extends HTMLElement {
  /** @type {boolean} */
  _enabled = false;

  /** @type {number} */
  _variantId = 0;

  /** @type {number} */
  _thresholdCents = 0;

  /** @type {string} */
  _messageProgress = '';

  /** @type {string} */
  _messageUnlocked = '';

  /** @type {string} */
  _moneyFormat = '{{amount}}';

  /** @type {string} */
  _currency = 'USD';

  /** @type {boolean} */
  _checking = false;

  /** @type {boolean} */
  _gwpOperation = false;

  /** @type {number | null} */
  _pendingTimer = null;

  /** @type {EventListener | null} */
  _boundHandler = null;

  connectedCallback() {
    this._enabled = this.dataset.enabled === 'true';
    this._variantId = parseInt(this.dataset.variantId || '0', 10);
    this._thresholdCents = parseInt(this.dataset.thresholdCents || '0', 10);
    this._messageProgress = this.dataset.messageProgress || "You're $AMOUNT away from a free gift!";
    this._messageUnlocked = this.dataset.messageUnlocked || "You've unlocked your free gift! 🎁";
    this._moneyFormat = this.dataset.moneyFormat || '{{amount}}';
    this._currency = this.dataset.currency || 'USD';

    if (!this._enabled || !this._variantId) return;

    this._checking = false;
    this._gwpOperation = false;
    this._pendingTimer = null;

    this._boundHandler = () => this._scheduleCheck();
    document.addEventListener(StandardEvents.cartLinesUpdate, this._boundHandler);

    this._scheduleCheck();
  }

  disconnectedCallback() {
    if (this._boundHandler) {
      document.removeEventListener(StandardEvents.cartLinesUpdate, this._boundHandler);
      this._boundHandler = null;
    }
    if (this._pendingTimer !== null) {
      clearTimeout(this._pendingTimer);
      this._pendingTimer = null;
    }
  }

  /**
   * Debounces a check by 400 ms. Skips scheduling if a GWP operation is in flight
   * to prevent re-entrant loops.
   */
  _scheduleCheck() {
    if (this._gwpOperation) return;
    if (this._pendingTimer !== null) clearTimeout(this._pendingTimer);
    this._pendingTimer = setTimeout(() => {
      this._pendingTimer = null;
      this._runCheck();
    }, 400);
  }

  /**
   * Guards against concurrent checks with the _checking flag.
   * Reschedules if already in progress.
   */
  async _runCheck() {
    if (this._checking) {
      this._scheduleCheck();
      return;
    }
    this._checking = true;
    try {
      await this._checkAndUpdateGift();
    } catch (err) {
      console.error('[gwp-manager] check failed:', err);
    } finally {
      this._checking = false;
    }
  }

  /**
   * Fetches the current cart, computes non-gift subtotal, updates bars,
   * then adds or removes the gift variant as needed.
   */
  async _checkAndUpdateGift() {
    const cart = await this._fetchCart();
    if (!cart) return;

    const giftLine = this._findGiftLine(cart);
    const subtotal = this._nonGiftSubtotal(cart, giftLine);

    this._updateAllBars(subtotal);

    const hasNonGiftItems = cart.item_count - (giftLine ? giftLine.quantity : 0) > 0;
    const shouldHaveGift = hasNonGiftItems && subtotal >= this._thresholdCents;
    const hasGift = !!giftLine;

    if (shouldHaveGift === hasGift) return;

    this._gwpOperation = true;
    try {
      if (shouldHaveGift) {
        await this._addGift();
      } else if (giftLine) {
        await this._removeGift(giftLine.key);
      }
      await this._rerenderSections();

      const updatedCart = await this._fetchCart();
      if (updatedCart) {
        const updatedGiftLine = this._findGiftLine(updatedCart);
        const updatedSubtotal = this._nonGiftSubtotal(updatedCart, updatedGiftLine);
        this._updateAllBars(updatedSubtotal);
      }
    } finally {
      this._gwpOperation = false;
    }
  }

  /**
   * Fetches /cart.js for authoritative cart state.
   * @returns {Promise<Object|null>}
   */
  async _fetchCart() {
    try {
      const response = await fetch('/cart.js', {
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  /**
   * Finds the gift line in the cart items array.
   * @param {Object} cart
   * @returns {Object|null}
   */
  _findGiftLine(cart) {
    if (!cart || !Array.isArray(cart.items)) return null;
    return cart.items.find((item) => item.variant_id === this._variantId) || null;
  }

  /**
   * Returns the cart total_price minus any gift line price.
   * @param {Object} cart
   * @param {Object|null} giftLine
   * @returns {number}
   */
  _nonGiftSubtotal(cart, giftLine) {
    const total = cart.total_price || 0;
    const giftPrice = giftLine ? giftLine.final_line_price : 0;
    return Math.max(total - giftPrice, 0);
  }

  /**
   * Adds the gift variant to the cart. Re-checks for existence immediately before
   * posting to prevent duplicates from rapid events.
   */
  async _addGift() {
    // Re-check right before posting to prevent a duplicate add race
    const preCheckCart = await this._fetchCart();
    if (preCheckCart && this._findGiftLine(preCheckCart)) return;

    await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: this._variantId, quantity: 1 }] }),
    });
  }

  /**
   * Removes the gift line from the cart.
   * @param {string} lineKey
   */
  async _removeGift(lineKey) {
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: lineKey, quantity: 0 }),
    });
  }

  /**
   * Re-renders cart sections via the Section Rendering API + morphSection.
   */
  async _rerenderSections() {
    const sectionIds = ['cart-drawer-section'];
    if (document.getElementById('shopify-section-main-cart')) {
      sectionIds.push('main-cart');
    }

    const params = sectionIds.join(',');
    let sectionsData = null;
    try {
      const response = await fetch(`/?sections=${encodeURIComponent(params)}`);
      if (!response.ok) return;
      sectionsData = await response.json();
    } catch {
      return;
    }

    for (const sectionId of sectionIds) {
      const html = sectionsData[sectionId];
      if (!html) continue;
      try {
        morphSection(sectionId, html, { mode: 'hydration' });
      } catch {
        // Fallback if morphSection throws
        const el = document.getElementById(`shopify-section-${sectionId}`);
        if (el) el.innerHTML = html;
      }
    }
  }

  /**
   * Updates all [data-gwp-progress-bar] elements on the page with the current
   * subtotal, adjusting the fill width and message text.
   * @param {number} subtotalCents
   */
  _updateAllBars(subtotalCents) {
    const isUnlocked = subtotalCents >= this._thresholdCents;
    const pct = this._thresholdCents > 0
      ? Math.min((subtotalCents / this._thresholdCents) * 100, 100)
      : 100;

    let msg;
    if (isUnlocked) {
      msg = this._messageUnlocked;
    } else {
      const remainCents = Math.max(this._thresholdCents - subtotalCents, 0);
      let formattedAmount;
      try {
        formattedAmount = formatMoney(remainCents, this._moneyFormat, this._currency);
      } catch {
        // Fallback formatting
        formattedAmount = (remainCents / 100).toFixed(2);
      }
      msg = this._messageProgress.replace('$AMOUNT', formattedAmount);
    }

    document.querySelectorAll('[data-gwp-progress-bar]').forEach((bar) => {
      const fill = bar.querySelector('.gwp-progress-bar__fill');
      const message = bar.querySelector('.gwp-progress-bar__message');
      if (fill instanceof HTMLElement) {
        fill.style.setProperty('--gwp-pct', `${pct}%`);
      }
      if (message instanceof HTMLElement) {
        message.textContent = msg;
      }
    });
  }
}

customElements.define('gwp-manager', GwpManager);
