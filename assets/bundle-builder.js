/**
 * Bundle Builder — slot orchestration, SRA product swap,
 * shared data-items state, live pricing, and add-to-cart.
 *
 * Loaded only from sections/bundle-hero.liquid and/or
 * sections/bundle-showcase.liquid — never from layout/theme.liquid.
 */

import { Component } from '@theme/component';
import { morph } from '@theme/morph';

/* ============================================================
   BundleShowcaseComponent  <bundle-showcase-component>
   Manages one bundle slot.
   ============================================================ */

class BundleShowcaseComponent extends Component {
  /** @type {Array<object>} */
  #variants = [];

  /** @type {object|null} */
  #selectedVariant = null;

  /** @type {string} */
  #sectionId = '';

  /** @type {string} */
  #slotKey = '';

  /** @type {boolean} */
  #initialized = false;

  connectedCallback() {
    super.connectedCallback();
    this.#sectionId = this.dataset.sectionId || this.id || '';
    this.#slotKey = `${this.#sectionId}:showcase`;
    this.#readVariants();
    this.#initialized = true;

    // Listen for product selection events bubbling up from the picker
    this.addEventListener('bundle:product-selected', (e) => this.#handleProductSelected(e));
  }

  // ── Variant data ────────────────────────────────────────────

  #readVariants() {
    const scriptEl = this.querySelector(`#variants-${this.#sectionId}`);
    if (!scriptEl) return;

    try {
      this.#variants = JSON.parse(scriptEl.textContent || '[]');
    } catch (err) {
      console.warn('[BundleBuilder] Failed to parse variants JSON for section', this.#sectionId, err);
      this.#variants = [];
    }

    // Auto-select first available variant (or first variant if none available)
    const firstAvailable = this.#variants.find((v) => v.available);
    this.#selectedVariant = firstAvailable || this.#variants[0] || null;

    this.#applySelectionToUI();
    this.#publishToAtc();
  }

  // ── Option button clicks ─────────────────────────────────────

  /**
   * Bound declaratively via on:click="/handleOptionClick/0" (optionIndex as trailing arg).
   * @param {string|number} optionIndex
   * @param {Event} event
   */
  handleOptionClick(optionIndex, event) {
    const btn = /** @type {HTMLElement} */ (event.target);
    const value = btn.dataset.value;
    if (!value) return;

    const idx = parseInt(String(optionIndex), 10);

    // Build current option selections from the selected variant (or defaults)
    const currentOptions = this.#selectedVariant
      ? [...this.#selectedVariant.options]
      : this.#variants[0]?.options?.map(() => '') || [];

    currentOptions[idx] = value;

    // Find the best-matching variant
    const matched = this.#findVariantByOptions(currentOptions);
    if (matched) {
      this.#selectedVariant = matched;
      this.#applySelectionToUI();
      this.#publishToAtc();
    }
  }

  /**
   * @param {string[]} options
   * @returns {object|null}
   */
  #findVariantByOptions(options) {
    // Exact match first
    const exact = this.#variants.find((v) =>
      options.every((o, i) => o === '' || v.options[i] === o)
    );
    if (exact) return exact;

    // Fallback: match just the changed option position
    return this.#variants.find((v) =>
      options.some((o, i) => o !== '' && v.options[i] === o)
    ) || null;
  }

  #applySelectionToUI() {
    if (!this.#selectedVariant) return;

    // Sync option button aria-pressed states
    const optionGroups = this.querySelectorAll('.bundle-showcase__option-group');
    optionGroups.forEach((group, idx) => {
      const selectedValue = this.#selectedVariant.options[idx];
      group.querySelectorAll('.bundle-showcase__option-btn').forEach((btn) => {
        const el = /** @type {HTMLElement} */ (btn);
        const isActive = el.dataset.value === selectedValue;
        el.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        el.classList.toggle('bundle-showcase__option-btn--selected', isActive);
      });
    });

    // Update displayed price
    const priceEl = /** @type {HTMLElement|null} */ (
      this.querySelector('[data-role="current-price"]')
    );
    if (priceEl) {
      priceEl.textContent = this.#formatMoney(this.#selectedVariant.price);
    }
  }

  #publishToAtc() {
    const atc = /** @type {BundleAddToCartComponent|null} */ (
      document.querySelector('bundle-add-to-cart-component')
    );
    if (atc && typeof atc.updateSlot === 'function') {
      atc.updateSlot(this.#slotKey, this.#selectedVariant);
    }

    // Dispatch for analytics listeners
    document.dispatchEvent(
      new CustomEvent('variant:changed', {
        bubbles: true,
        detail: {
          slotKey: this.#slotKey,
          sectionId: this.#sectionId,
          variant: this.#selectedVariant,
        },
      })
    );
  }

  // ── Section Rendering API — product swap ──────────────────────

  /**
   * @param {CustomEvent} event
   */
  async #handleProductSelected(event) {
    const { handle } = /** @type {any} */ (event.detail || {});
    if (!handle) return;

    const url = `${Shopify.routes.root}products/${encodeURIComponent(handle)}?section_id=${encodeURIComponent(this.#sectionId)}`;

    let html = '';
    try {
      const res = await fetch(url, { headers: { Accept: 'text/html' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      html = await res.text();
    } catch (err) {
      console.warn('[BundleBuilder] Product swap fetch failed', err);
      return;
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    const newRoot = doc.querySelector(
      `bundle-showcase-component[data-section-id="${this.#sectionId}"]`
    );
    if (!newRoot) {
      console.warn('[BundleBuilder] SRA response missing bundle-showcase-component for', this.#sectionId);
      return;
    }

    // Morph each direct child EXCEPT the collection picker (preserve scroll/active)
    const oldChildren = Array.from(this.children);
    const newChildren = Array.from(newRoot.children);

    for (const newChild of newChildren) {
      // Skip the collection picker subtree
      if (
        newChild.hasAttribute('data-bundle-collection') ||
        newChild.hasAttribute('data-skip-subtree-update')
      ) {
        continue;
      }

      // Match by a data-role or tag+class heuristic
      const role = newChild instanceof HTMLElement ? newChild.dataset.role : '';
      const oldChild = oldChildren.find((c) => {
        if (c.hasAttribute('data-bundle-collection')) return false;
        if (role) return /** @type {HTMLElement} */ (c).dataset.role === role;
        return c.tagName === newChild.tagName && c.className === newChild.className;
      });

      if (oldChild) {
        morph(oldChild, newChild);
      }
    }

    // Re-read variants from updated DOM
    this.#readVariants();

    // Signal picker to highlight new product
    const pickerEl = this.querySelector('[data-bundle-collection]');
    if (pickerEl) {
      pickerEl.dispatchEvent(
        new CustomEvent('bundle:product-changed', {
          bubbles: false,
          detail: { handle },
        })
      );
    }
  }

  // ── Utilities ─────────────────────────────────────────────────

  /**
   * @param {number} cents
   * @returns {string}
   */
  #formatMoney(cents) {
    if (typeof Shopify !== 'undefined' && typeof Shopify.formatMoney === 'function') {
      const fmt = (window.Shopify?.money_format) || '${{amount}}';
      return Shopify.formatMoney(cents, fmt);
    }
    return `$${(cents / 100).toFixed(2)}`;
  }
}

customElements.define('bundle-showcase-component', BundleShowcaseComponent);

/* ============================================================
   BundleAddToCartComponent  <bundle-add-to-cart-component>
   Holds shared data-items, computes live price, posts bundle.
   ============================================================ */

class BundleAddToCartComponent extends Component {
  /** @type {Map<string, object|null>} */
  #items = new Map();

  /** @type {number} */
  #discountPct = 0;

  /** @type {AbortController|null} */
  #pendingAdd = null;

  connectedCallback() {
    super.connectedCallback();
    this.#discountPct = parseInt(this.dataset.discountPct || '0', 10);
    this.#updateUI();
  }

  /**
   * Called by BundleShowcaseComponent when a slot's selection changes.
   * @param {string} slotKey - Unique key of the form "${sectionId}:showcase"
   * @param {object|null} variant - Full variant object or null
   */
  updateSlot(slotKey, variant) {
    this.#items.set(slotKey, variant);
    this.#updateUI();
  }

  // ── ATC button click ─────────────────────────────────────────

  /**
   * Bound declaratively via on:click="/handleAtcClick" in block Liquid.
   * @param {Event} event
   */
  async handleAtcClick(event) {
    event.preventDefault();

    const btn = /** @type {HTMLButtonElement|null} */ (this.refs.atcButton);
    if (!btn || btn.disabled) return;

    const selected = Array.from(this.#items.values()).filter(Boolean);
    const totalSlots = document.querySelectorAll('bundle-showcase-component').length;

    if (selected.length < totalSlots) {
      console.warn('[BundleBuilder] Not all slots filled, aborting add');
      return;
    }

    // Build the _bundle_* property contract
    const bundleIds = selected.map((v) => String(v.id)).join(',');
    const bundleTitle = selected.map((v) => v.title || '').join(' + ');
    const regularCents = selected.reduce((sum, v) => sum + (v.price || 0), 0);
    const discountedCents = Math.floor((regularCents * (100 - this.#discountPct)) / 100);

    const bundleImage = this.dataset.bundleImage || '';
    const bundleLink = this.dataset.bundleLink || window.location.pathname;

    const bundleProps = {
      _bundle_type: 'kit',
      _bundle_ids: bundleIds,
      _bundle_title: bundleTitle,
      _bundle_discount_percentage: this.#discountPct,
      _bundle_regular_price: regularCents,
      _bundle_discounted_price: discountedCents,
      _bundle_image: bundleImage,
      _bundle_link: bundleLink,
    };

    // Validate contract before posting
    if (bundleProps._bundle_type !== 'kit' || !bundleProps._bundle_ids) {
      console.warn('[BundleBuilder] Contract violation — aborting add', bundleProps);
      return;
    }

    // Ensure prices are integers (cents)
    if (!Number.isInteger(bundleProps._bundle_regular_price)) {
      console.warn('[BundleBuilder] _bundle_regular_price is not an integer:', bundleProps._bundle_regular_price);
    }

    const items = selected.map((v) => ({
      id: v.id,
      quantity: 1,
      properties: { ...bundleProps },
      ...(v.selling_plan ? { selling_plan: v.selling_plan } : {}),
    }));

    // Disable button during request
    const savedText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Adding…';

    if (this.#pendingAdd) this.#pendingAdd.abort();
    this.#pendingAdd = new AbortController();

    try {
      const res = await fetch(`${Shopify.routes.root}cart/add.js`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ items }),
        signal: this.#pendingAdd.signal,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.description || `HTTP ${res.status}`);
      }

      // Dispatch events the theme's cart drawer listens for
      this.dispatchEvent(
        new CustomEvent('cart:update', {
          bubbles: true,
          detail: { source: 'bundle', items },
        })
      );
      document.dispatchEvent(new CustomEvent('cart:refresh', { bubbles: true }));

      btn.textContent = savedText;
      this.#updateUI();
    } catch (err) {
      if (/** @type {any} */ (err).name === 'AbortError') return;
      console.warn('[BundleBuilder] Add-to-cart failed', err);
      btn.textContent = 'Error — try again';
      btn.disabled = false;
    }
  }

  // ── UI update ─────────────────────────────────────────────────

  #updateUI() {
    const totalSlots = document.querySelectorAll('bundle-showcase-component').length;
    const filled = Array.from(this.#items.values()).filter(Boolean);
    const allFilled = totalSlots > 0 && filled.length >= totalSlots;

    const regularCents = filled.reduce((sum, v) => sum + (v.price || 0), 0);
    const discountedCents = Math.floor((regularCents * (100 - this.#discountPct)) / 100);
    const savingsCents = regularCents - discountedCents;

    // Price display
    const priceRegular = /** @type {HTMLElement|null} */ (this.refs.priceRegular);
    const priceDiscounted = /** @type {HTMLElement|null} */ (this.refs.priceDiscounted);
    const priceSavings = /** @type {HTMLElement|null} */ (this.refs.priceSavings);

    if (priceRegular) {
      priceRegular.textContent = this.#formatMoney(regularCents);
      priceRegular.style.display = this.#discountPct > 0 && regularCents > 0 ? '' : 'none';
    }
    if (priceDiscounted) {
      priceDiscounted.textContent = regularCents > 0 ? this.#formatMoney(discountedCents) : '—';
    }
    if (priceSavings) {
      priceSavings.textContent =
        this.#discountPct > 0 && savingsCents > 0
          ? `You save ${this.#formatMoney(savingsCents)}`
          : '';
    }

    // Button state
    const btn = /** @type {HTMLButtonElement|null} */ (this.refs.atcButton);
    if (!btn) return;

    const hasUnavailable = filled.some((v) => !v.available);
    const hasPreorder = filled.some((v) => v.inventory_policy === 'continue');
    const buttonLabel = this.dataset.buttonLabel || 'Add bundle to cart';

    if (!allFilled) {
      btn.disabled = true;
      btn.textContent = `Select all ${totalSlots || 3} items`;
    } else if (hasUnavailable) {
      btn.disabled = true;
      btn.textContent = 'Item unavailable';
    } else if (hasPreorder) {
      btn.disabled = false;
      btn.textContent = 'Pre-order bundle';
    } else {
      btn.disabled = false;
      btn.textContent = buttonLabel;
    }
  }

  // ── Utilities ─────────────────────────────────────────────────

  /**
   * @param {number} cents
   * @returns {string}
   */
  #formatMoney(cents) {
    if (typeof Shopify !== 'undefined' && typeof Shopify.formatMoney === 'function') {
      const fmt = (window.Shopify?.money_format) || '${{amount}}';
      return Shopify.formatMoney(cents, fmt);
    }
    return `$${(cents / 100).toFixed(2)}`;
  }
}

customElements.define('bundle-add-to-cart-component', BundleAddToCartComponent);
