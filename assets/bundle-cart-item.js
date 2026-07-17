/**
 * Bundle Cart Item — quantity and remove for a grouped bundle row.
 *
 * Loaded lazily only from snippets/cart-bundle-item.liquid via asset_url.
 * Browsers deduplicate module scripts by URL, so multiple bundle rows
 * emit this tag safely — it executes only once.
 */

import { Component } from '@theme/component';

/**
 * BundleCartRowComponent  <bundle-cart-row>
 *
 * Wraps the quantity input and remove button for one bundle cart row.
 * Reads `data-bundle-ids` (comma-joined variant IDs) and `data-qty`
 * (current quantity) from its own dataset. Uses /cart/update.js keyed
 * by variant ID so all bundle lines change atomically.
 */
class BundleCartRowComponent extends Component {
  /** @type {AbortController|null} */
  #pending = null;

  connectedCallback() {
    super.connectedCallback();
  }

  // ── Increment quantity ─────────────────────────────────────────

  /**
   * Bound via on:click="/handleIncrement" on the + button.
   * @param {Event} event
   */
  async handleIncrement(event) {
    event.preventDefault();
    const current = this.#currentQty();
    await this.#updateQuantity(current + 1);
  }

  // ── Decrement quantity ─────────────────────────────────────────

  /**
   * Bound via on:click="/handleDecrement" on the − button.
   * @param {Event} event
   */
  async handleDecrement(event) {
    event.preventDefault();
    const current = this.#currentQty();
    if (current <= 1) {
      await this.#updateQuantity(0);
    } else {
      await this.#updateQuantity(current - 1);
    }
  }

  // ── Remove bundle ──────────────────────────────────────────────

  /**
   * Bound via on:click="/handleRemove" on the remove button.
   * @param {Event} event
   */
  async handleRemove(event) {
    event.preventDefault();
    await this.#updateQuantity(0);
  }

  // ── Input change ───────────────────────────────────────────────

  /**
   * Bound via on:change="/handleQtyChange" on the qty input.
   * @param {Event} event
   */
  async handleQtyChange(event) {
    const input = /** @type {HTMLInputElement} */ (event.target);
    const newQty = Math.max(0, parseInt(input.value || '0', 10));
    await this.#updateQuantity(newQty);
  }

  // ── Core update ───────────────────────────────────────────────

  /**
   * Sends /cart/update.js with all bundle variant IDs set to newQty.
   * @param {number} newQty
   */
  async #updateQuantity(newQty) {
    const bundleIds = (this.dataset.bundleIds || '').split(',').map((id) => id.trim()).filter(Boolean);
    if (!bundleIds.length) {
      console.warn('[BundleBuilder] bundle-cart-row missing data-bundle-ids');
      return;
    }

    // Validate: must be integer cents / quantity
    if (!Number.isInteger(newQty) || newQty < 0) {
      console.warn('[BundleBuilder] Invalid quantity', newQty);
      return;
    }

    /** @type {Record<string, number>} */
    const updates = {};
    for (const id of bundleIds) {
      updates[id] = newQty;
    }

    // Optimistic UI
    this.#setLoading(true);
    if (this.refs.qtyInput) {
      /** @type {HTMLInputElement} */ (this.refs.qtyInput).value = String(newQty);
    }

    if (this.#pending) this.#pending.abort();
    this.#pending = new AbortController();

    try {
      const res = await fetch(`${Shopify.routes.root}cart/update.js`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ updates }),
        signal: this.#pending.signal,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.description || `HTTP ${res.status}`);
      }

      // Trigger cart re-render via the theme's standard cart refresh mechanism
      document.dispatchEvent(new CustomEvent('cart:refresh', { bubbles: true }));
      this.dispatchEvent(
        new CustomEvent('cart:update', {
          bubbles: true,
          detail: { source: 'bundle-cart-row', bundleIds, newQty },
        })
      );
    } catch (err) {
      if (/** @type {any} */ (err).name === 'AbortError') return;
      console.warn('[BundleBuilder] Cart update failed', err);
      this.#setLoading(false);
    }
  }

  // ── Helpers ───────────────────────────────────────────────────

  /** @returns {number} */
  #currentQty() {
    if (this.refs.qtyInput) {
      return parseInt(/** @type {HTMLInputElement} */ (this.refs.qtyInput).value || '1', 10);
    }
    return parseInt(this.dataset.qty || '1', 10);
  }

  /** @param {boolean} loading */
  #setLoading(loading) {
    this.toggleAttribute('aria-busy', loading);
    const btn = /** @type {HTMLButtonElement|null} */ (this.refs.removeBtn);
    if (btn) btn.disabled = loading;
  }
}

customElements.define('bundle-cart-row', BundleCartRowComponent);
