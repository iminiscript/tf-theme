/**
 * bundle-builder.js
 * Native Build-Your-Own-Bundle (BYOB) page — self-contained vanilla custom elements.
 * Extends HTMLElement directly (NOT the theme's Component base class) so that
 * on:click / ref declarative bindings are avoided and Section Rendering API morphs
 * do not break event wiring.
 *
 * Exports: nothing (registers custom elements as side-effects).
 * Imports: @theme/morph for DOM morphing after product swaps.
 */

import { morph } from '@theme/morph';

/* ============================================================
   Page-level shared state singleton
   One instance per page, guarded by ||= to survive multiple
   <script type="module"> loads (ES module cache deduplicates).
   ============================================================ */

window.BundleBuilder ||= {
  /** @type {Map<string, Object>} sectionId → selected item */
  slots: new Map(),
  /** @type {Set<Function>} */
  subs: new Set(),

  /**
   * Register a slot's current selection and notify all subscribers.
   * @param {string} id - The section.id for this slot
   * @param {Object} item - Selected variant data
   */
  setSlot(id, item) {
    this.slots.set(id, item);
    this._emit();
  },

  /**
   * Subscribe to selection changes.
   * The callback is invoked immediately with the current items() array
   * and on every subsequent change.
   * @param {Function} fn - Receives items() array
   */
  subscribe(fn) {
    this.subs.add(fn);
    fn(this.items());
  },

  /** @returns {Object[]} All current slot selections (one per slot) */
  items() {
    return [...this.slots.values()];
  },

  _emit() {
    this.subs.forEach((fn) => fn(this.items()));
  },
};

/* ============================================================
   Money formatting helper
   Uses Shopify.formatMoney when available; plain dollar fallback.
   ============================================================ */

/**
 * Format integer cents as a money string.
 * @param {number} cents
 * @returns {string}
 */
function formatMoney(cents) {
  if (
    typeof window.Shopify !== 'undefined' &&
    typeof window.Shopify.formatMoney === 'function'
  ) {
    return window.Shopify.formatMoney(cents);
  }
  const amount = (cents / 100).toFixed(2);
  return `$${amount}`;
}

/* ============================================================
   BundleShowcaseComponent  (bundle-showcase-component)
   Manages one bundle slot:
   - Seeds default selection on connectedCallback
   - Handles variant-button clicks
   - Swaps products via Section Rendering API on bundle:product-selected
   ============================================================ */

class BundleShowcaseComponent extends HTMLElement {
  connectedCallback() {
    this._sectionId = this.dataset.sectionId;
    this._abortController = null;

    // Load initial data from inline JSON blobs
    this._variants = this._parseJSON(`variants-${this._sectionId}`);
    this._productData = this._parseJSON(`product-data-${this._sectionId}`);

    // Seed the default selection so the ATC enables on page load
    const defaultVariant = this._defaultVariant();
    if (defaultVariant) {
      this._registerSelection(defaultVariant);
    }

    // Variant button clicks (event delegation)
    this.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-variant-id]');
      if (btn && this.contains(btn)) {
        e.preventDefault();
        this._onVariantSelect(btn);
      }
    });

    // Product swap requested by the collection picker child
    this.addEventListener('bundle:product-selected', (e) => {
      if (this.contains(e.target) || e.composedPath().includes(this)) {
        this._swapProduct(e.detail.handle);
      }
    });
  }

  disconnectedCallback() {
    this._abortController?.abort();
  }

  /**
   * Parse JSON from a <script type="application/json"> element by id.
   * @param {string} id
   * @returns {any}
   */
  _parseJSON(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (err) {
      console.warn(`[BundleBuilder] Failed to parse JSON for #${id}`, err);
      return null;
    }
  }

  /**
   * First available variant, falling back to variants[0].
   * @returns {Object|null}
   */
  _defaultVariant() {
    if (!Array.isArray(this._variants) || !this._variants.length) return null;
    return this._variants.find((v) => v.available) || this._variants[0];
  }

  /**
   * Register the variant with the global singleton.
   * @param {Object} variant
   */
  _registerSelection(variant) {
    if (!variant || !this._sectionId) return;
    window.BundleBuilder.setSlot(this._sectionId, {
      _slot_id: this._sectionId,
      id: variant.id,
      title: variant.title || variant.name || '',
      product_title: (this._productData && this._productData.title) || '',
      price: variant.price || 0,
      compare_at_price: variant.compare_at_price || 0,
      available: variant.available !== false,
      inventory_policy: variant.inventory_policy || 'deny',
      requires_selling_plan: variant.requires_selling_plan || false,
      selling_plan: variant.selling_plan || null,
    });
  }

  /**
   * Handle variant button click.
   * @param {HTMLElement} btn
   */
  _onVariantSelect(btn) {
    const variantId = parseInt(btn.dataset.variantId, 10);
    if (isNaN(variantId)) return;

    const variant = Array.isArray(this._variants)
      ? this._variants.find((v) => v.id === variantId)
      : null;
    if (!variant) return;

    // Update active button state
    this.querySelectorAll('[data-variant-id]').forEach((b) => {
      const active = b === btn;
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.classList.toggle('bundle-showcase__variant-button--active', active);
    });

    // Update displayed price
    const priceEl = this.querySelector('[data-role="current-price"]');
    if (priceEl) {
      priceEl.textContent = formatMoney(variant.price || 0);
    }

    this._registerSelection(variant);
  }

  /**
   * Swap the product via the Section Rendering API.
   * Skips [data-skip-subtree-update] nodes (the collection picker).
   * @param {string} handle
   */
  async _swapProduct(handle) {
    if (!handle || !this._sectionId) return;

    this._abortController?.abort();
    this._abortController = new AbortController();

    try {
      const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      const url = `${root}products/${encodeURIComponent(handle)}?section_id=${encodeURIComponent(this._sectionId)}`;

      const response = await fetch(url, { signal: this._abortController.signal });
      if (!response.ok) {
        console.warn(`[BundleBuilder] Product swap HTTP ${response.status} for handle: ${handle}`);
        return;
      }

      const html = await response.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');

      // Locate the new component inside the Section Rendering wrapper
      const newWrapper = doc.querySelector(`#shopify-section-${this._sectionId}`);
      const newComponent = newWrapper
        ? newWrapper.querySelector('bundle-showcase-component')
        : doc.querySelector('bundle-showcase-component');

      if (!newComponent) {
        console.warn('[BundleBuilder] Section Rendering response missing bundle-showcase-component');
        return;
      }

      // Swap only product-specific roles; preserve picker (data-skip-subtree-update)
      const roles = ['product-media', 'product-title', 'current-price', 'variant-selectors'];
      for (const role of roles) {
        const oldEl = this.querySelector(`[data-role="${role}"]`);
        const newEl = newComponent.querySelector(`[data-role="${role}"]`);
        if (oldEl && newEl) {
          morph(oldEl, newEl);
        }
      }

      // Update inline JSON blobs
      const updateJsonBlob = (selector) => {
        const oldEl = this.querySelector(selector);
        const newEl = newComponent.querySelector(selector);
        if (oldEl && newEl) oldEl.textContent = newEl.textContent;
      };
      updateJsonBlob(`[id^="product-data-"]`);
      updateJsonBlob(`[id^="variants-"]`);

      // Reload variant data and seed new default
      this._variants = this._parseJSON(`variants-${this._sectionId}`);
      this._productData = this._parseJSON(`product-data-${this._sectionId}`);

      const defaultVariant = this._defaultVariant();
      if (defaultVariant) {
        this._registerSelection(defaultVariant);
      }

      // Notify picker to update active highlight
      this.dispatchEvent(
        new CustomEvent('bundle:product-changed', {
          bubbles: true,
          detail: { handle },
        })
      );
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('[BundleBuilder] Product swap error:', err);
      }
    }
  }
}

/* ============================================================
   BundleCollectionComponent  (bundle-collection-component)
   Renders the per-slot product picker. Event delegation on
   [data-handle] thumbnails dispatches bundle:product-selected.
   ============================================================ */

class BundleCollectionComponent extends HTMLElement {
  connectedCallback() {
    // Event delegation — survives Section Rendering morphs
    this.addEventListener('click', (e) => {
      const thumb = e.target.closest('[data-handle]');
      if (!thumb || !this.contains(thumb)) return;
      e.preventDefault();
      this._selectProduct(thumb);
    });

    // Respond to product changes (to update active highlight after morph)
    this.addEventListener('bundle:product-changed', (e) => {
      const thumb = this.querySelector(`[data-handle="${e.detail.handle}"]`);
      if (thumb) this._highlightThumb(thumb);
    });
  }

  /**
   * @param {HTMLElement} thumb
   */
  _selectProduct(thumb) {
    this._highlightThumb(thumb);
    this.dispatchEvent(
      new CustomEvent('bundle:product-selected', {
        bubbles: true,
        detail: {
          handle: thumb.dataset.handle,
          productId: thumb.dataset.productId,
        },
      })
    );
  }

  /**
   * @param {HTMLElement} activeThumb
   */
  _highlightThumb(activeThumb) {
    this.querySelectorAll('[data-handle]').forEach((btn) => {
      btn.classList.toggle('bundle-collection__thumb--active', btn === activeThumb);
    });
  }
}

/* ============================================================
   BundleAddToCartComponent  (bundle-add-to-cart-component)
   Subscribes to window.BundleBuilder, renders live prices,
   enables the ATC button, and POSTs all variants in one request.
   ============================================================ */

class BundleAddToCartComponent extends HTMLElement {
  connectedCallback() {
    this._button = this.querySelector('.bundle-atc__button');
    this._regularPriceEl = this.querySelector('[data-role="regular-price"]');
    this._discountedPriceEl = this.querySelector('[data-role="discounted-price"]');
    this._savingsEl = this.querySelector('[data-role="savings"]');

    this._discountPct = parseFloat(this.dataset.discountPct) || 0;
    this._bundleName = this.dataset.bundleName || 'Custom Bundle';
    this._buttonLabel = this.dataset.buttonLabel || 'Add bundle to cart';
    this._bundleImage = this.dataset.bundleImage || '';
    this._bundleLink = this.dataset.bundleLink || window.location.pathname;

    // Count slots at connection time; re-count in _render to handle late-hydrating sections
    this._expectedSlots = document.querySelectorAll('bundle-showcase-component').length;

    // Subscribe — callback fires immediately and on every change
    window.BundleBuilder.subscribe((items) => this._render(items));

    if (this._button) {
      this._button.addEventListener('click', () => {
        this._addToCart(window.BundleBuilder.items());
      });
    }
  }

  /**
   * Re-render price display and button state.
   * @param {Object[]} items
   */
  _render(items) {
    // Re-count showcases in case some connected after this component
    this._expectedSlots = Math.max(
      this._expectedSlots,
      document.querySelectorAll('bundle-showcase-component').length
    );

    const availableItems = items.filter((i) => i.available !== false);
    const complete = items.length === this._expectedSlots && availableItems.length === this._expectedSlots;

    if (this._button) {
      this._button.disabled = !complete;
      this._button.textContent = complete
        ? this._buttonLabel
        : `Select all ${this._expectedSlots} items`;
    }

    if (!items.length) return;

    const regularCents = items.reduce((sum, i) => sum + (i.price || 0), 0);
    const discountedCents = Math.floor((regularCents * (100 - this._discountPct)) / 100);
    const savingsCents = regularCents - discountedCents;

    if (this._regularPriceEl) {
      this._regularPriceEl.textContent = formatMoney(regularCents);
    }
    if (this._discountedPriceEl) {
      this._discountedPriceEl.textContent = formatMoney(discountedCents);
    }
    if (this._savingsEl) {
      if (savingsCents > 0) {
        this._savingsEl.textContent = `You save ${formatMoney(savingsCents)}`;
        this._savingsEl.hidden = false;
      } else {
        this._savingsEl.hidden = true;
      }
    }
  }

  /**
   * POST all slots as one /cart/add.js request with the full _bundle_* contract.
   * @param {Object[]} items
   */
  async _addToCart(items) {
    if (!this._button || this._button.disabled) return;

    // Re-validate before posting
    const complete =
      items.length === this._expectedSlots && items.every((i) => i.available !== false);
    if (!complete) {
      console.warn('[BundleBuilder] ATC fired but not all slots are filled/available.');
      return;
    }

    const regularCents = items.reduce((sum, i) => sum + (i.price || 0), 0);
    const discountedCents = Math.floor((regularCents * (100 - this._discountPct)) / 100);

    // Detect duplicate variant ids — switch to per-line _bundle_slot property
    const variantIds = items.map((i) => String(i.id));
    const hasDuplicates = new Set(variantIds).size !== variantIds.length;

    const bundleIds = variantIds.join(',');
    const bundleTitle =
      this._bundleName ||
      items
        .map((i) => i.product_title || i.title)
        .filter(Boolean)
        .join(' + ') ||
      'Custom Bundle';

    const bundleBaseProps = {
      _bundle_type: 'kit',
      _bundle_ids: bundleIds,
      _bundle_title: bundleTitle,
      _bundle_discount_percentage: this._discountPct,
      _bundle_regular_price: regularCents,
      _bundle_discounted_price: discountedCents,
      _bundle_image: this._bundleImage,
      _bundle_link: this._bundleLink,
    };

    const cartItems = items.map((item) => {
      const props = Object.assign({}, bundleBaseProps);
      // Per-line slot property when duplicate variant ids exist
      if (hasDuplicates) {
        props._bundle_slot = item._slot_id;
      }
      const lineItem = {
        id: item.id,
        quantity: 1,
        properties: props,
      };
      if (item.selling_plan) {
        lineItem.selling_plan = item.selling_plan;
      }
      return lineItem;
    });

    this._button.classList.add('bundle-atc__button--loading');
    this._button.disabled = true;
    this._clearError();

    try {
      const root =
        (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      const body = {
        items: cartItems,
        sections: ['cart-drawer-section'],
      };

      const response = await fetch(`${root}cart/add.js`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const msg = errorData.description || errorData.message || 'Failed to add bundle to cart.';
        this._showError(msg);
        return;
      }

      const data = await response.json();

      // Morph the cart drawer section(s) returned with the response
      if (data.sections) {
        Object.entries(data.sections).forEach(([sectionId, html]) => {
          const container = document.getElementById(`shopify-section-${sectionId}`);
          if (container) {
            const parser = new DOMParser();
            const doc = parser.parseFromString(html, 'text/html');
            const newContent = doc.querySelector(`#shopify-section-${sectionId}`);
            if (newContent) morph(container, newContent);
          }
        });
      }

      // Dispatch a cart:update event so the theme's cart drawer opens / re-renders
      document.dispatchEvent(
        new CustomEvent('cart:update', {
          bubbles: true,
          detail: { source: 'bundle', sections: data.sections },
        })
      );

      // Open the cart drawer if it exists
      const cartDrawer = document.getElementById('cart-drawer');
      if (cartDrawer) {
        cartDrawer.dispatchEvent(new CustomEvent('open', { bubbles: true }));
      }
    } catch (err) {
      console.error('[BundleBuilder] Add-to-cart error:', err);
      this._showError('Something went wrong. Please try again.');
    } finally {
      this._button.classList.remove('bundle-atc__button--loading');
      // Re-enable based on current state
      const currentItems = window.BundleBuilder.items();
      const stillComplete =
        currentItems.length === this._expectedSlots &&
        currentItems.every((i) => i.available !== false);
      this._button.disabled = !stillComplete;
    }
  }

  /**
   * @param {string} message
   */
  _showError(message) {
    let errorEl = this.querySelector('.bundle-atc__error');
    if (!errorEl) {
      errorEl = document.createElement('p');
      errorEl.className = 'bundle-atc__error';
      this._button && this._button.insertAdjacentElement('afterend', errorEl);
    }
    errorEl.textContent = message;
    clearTimeout(this._errorTimer);
    this._errorTimer = setTimeout(() => {
      if (errorEl) errorEl.textContent = '';
    }, 6000);
  }

  _clearError() {
    const errorEl = this.querySelector('.bundle-atc__error');
    if (errorEl) errorEl.textContent = '';
  }
}

/* ============================================================
   BundleCartQuantityComponent  (bundle-qty-component)
   Handles quantity change and remove for a grouped bundle row
   in the cart (page and drawer). Fired from cart-bundle-item.liquid.
   Updates all member lines atomically via /cart/update.js.
   ============================================================ */

class BundleCartQuantityComponent extends HTMLElement {
  connectedCallback() {
    this._bundleIds = this.dataset.bundleIds || '';
    // When _bundle_slot is present on any member line (duplicate variant ids),
    // the Liquid snippet sets data-has-slot="true" and data-line-keys with the
    // comma-joined Shopify line-item keys so we update by key — not variant id —
    // to avoid incorrectly changing non-bundle lines that share the same variant.
    this._hasSlot = this.dataset.hasSlot === 'true';
    this._lineKeys = this.dataset.lineKeys || '';
    this._qtyInput = this.querySelector('[data-role="qty-input"]');

    this.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn || !this.contains(btn)) return;

      const action = btn.dataset.action;
      const currentQty = parseInt((this._qtyInput && this._qtyInput.value) || '1', 10);

      if (action === 'decrease') {
        this._updateQty(Math.max(0, currentQty - 1));
      } else if (action === 'increase') {
        this._updateQty(currentQty + 1);
      } else if (action === 'remove') {
        this._updateQty(0);
      }
    });

    if (this._qtyInput) {
      this._qtyInput.addEventListener('change', (e) => {
        const val = parseInt(e.target.value, 10);
        this._updateQty(isNaN(val) ? 0 : Math.max(0, val));
      });
    }
  }

  /**
   * Set ALL bundle member lines to newQty atomically via /cart/update.js.
   *
   * Standard case (no duplicate variant ids):
   *   Uses variant IDs as keys — fast and correct when all selected variants
   *   are distinct.
   *
   * Duplicate-variant case (_bundle_slot present on member lines):
   *   Uses Shopify line-item keys emitted by snippets/bundle-cart-quantity.liquid
   *   via data-line-keys. This prevents the update from accidentally changing
   *   non-bundle lines that share the same variant id.
   *
   * @param {number} newQty
   */
  async _updateQty(newQty) {
    if (!this._bundleIds) return;

    const updates = {};

    if (this._hasSlot && this._lineKeys) {
      // Duplicate-variant bundle: address by Shopify line-item key
      const keys = this._lineKeys
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      if (!keys.length) return;
      keys.forEach((key) => {
        updates[key] = newQty;
      });
    } else {
      // Standard bundle: address by variant id
      const variantIds = this._bundleIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      if (!variantIds.length) return;
      variantIds.forEach((id) => {
        updates[id] = newQty;
      });
    }

    if (!Object.keys(updates).length) return;

    try {
      const root =
        (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';

      const response = await fetch(`${root}cart/update.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ updates, sections: ['cart-drawer-section'] }),
      });

      if (!response.ok) {
        console.error('[BundleBuilder] Cart update failed:', response.status);
        return;
      }

      const data = await response.json();

      // Morph cart drawer if present and returned
      if (data.sections && data.sections['cart-drawer-section']) {
        const drawerSection = document.getElementById('shopify-section-cart-drawer-section');
        if (drawerSection) {
          const parser = new DOMParser();
          const doc = parser.parseFromString(data.sections['cart-drawer-section'], 'text/html');
          const newSection = doc.querySelector('#shopify-section-cart-drawer-section');
          if (newSection) morph(drawerSection, newSection);
        }
      }

      // Reload the cart page to reflect updated line items
      if (window.location.pathname === '/cart' || window.location.pathname.endsWith('/cart')) {
        window.location.reload();
      }
    } catch (err) {
      console.error('[BundleBuilder] Bundle quantity update error:', err);
    }
  }
}

/* ============================================================
   Register custom elements — guard against double-registration
   ============================================================ */

if (!customElements.get('bundle-showcase-component')) {
  customElements.define('bundle-showcase-component', BundleShowcaseComponent);
}
if (!customElements.get('bundle-collection-component')) {
  customElements.define('bundle-collection-component', BundleCollectionComponent);
}
if (!customElements.get('bundle-add-to-cart-component')) {
  customElements.define('bundle-add-to-cart-component', BundleAddToCartComponent);
}
if (!customElements.get('bundle-qty-component')) {
  customElements.define('bundle-qty-component', BundleCartQuantityComponent);
}
