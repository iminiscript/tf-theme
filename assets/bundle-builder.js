/**
 * Bundle Builder — core JS
 * Defines three vanilla custom elements for the native bundle builder.
 * Loaded once from sections/bundle-hero.liquid — no external dependencies.
 */

/* ============================================================
 * window.BundleBuilder singleton
 * Manages cross-section slot state.
 * ============================================================ */
window.BundleBuilder ||= (() => {
  const slots = new Map();
  const subs = new Set();

  function emit() {
    const currentItems = items();
    for (const fn of subs) {
      fn(currentItems);
    }
  }

  function setSlot(id, item) {
    slots.set(id, item);
    emit();
  }

  function removeSlot(id) {
    slots.delete(id);
    emit();
  }

  function subscribe(fn) {
    subs.add(fn);
    fn(items());
  }

  function unsubscribe(fn) {
    subs.delete(fn);
  }

  function items() {
    return [...slots.values()];
  }

  return { slots, subs, setSlot, removeSlot, subscribe, unsubscribe, items };
})();

/* ============================================================
 * Utility: money formatting
 * ============================================================ */
function formatMoney(cents) {
  if (typeof window.Shopify !== 'undefined' && Shopify.money_format) {
    const amount = (cents / 100).toFixed(2);
    return Shopify.money_format.replace(/\{\{\s*amount\s*\}\}/, amount)
      .replace(/\{\{\s*amount_no_decimals\s*\}\}/, Math.floor(cents / 100))
      .replace(/\{\{\s*amount_with_comma_separator\s*\}\}/, amount.replace('.', ','))
      .replace(/\{\{\s*amount_no_decimals_with_comma_separator\s*\}\}/, String(Math.floor(cents / 100)).replace('.', ','));
  }
  return '$' + (cents / 100).toFixed(2);
}

/* ============================================================
 * BundleShowcaseComponent
 * One bundle slot. Reads variant JSON, seeds BundleBuilder,
 * handles product swap via Section Rendering API.
 * ============================================================ */
class BundleShowcaseComponent extends HTMLElement {
  connectedCallback() {
    this._sectionId = this.dataset.sectionId;
    this._variants = this._readVariants();
    this._selectedVariant = this._defaultVariant();

    // Seed default selection immediately so ATC can be enabled on load
    this._registerSelection(this._selectedVariant);

    // Wire variant selector clicks (event delegation)
    this.addEventListener('click', (e) => {
      const btn = e.target.closest('.bundle-showcase__variant-btn');
      if (btn) {
        e.preventDefault();
        this._onVariantBtnClick(btn);
      }
    });

    // Listen for product-selected from collection picker
    this.addEventListener('bundle:product-selected', (e) => {
      e.stopPropagation();
      this._swapProduct(e.detail.handle);
    });
  }

  disconnectedCallback() {
    window.BundleBuilder.removeSlot(this._sectionId);
  }

  _readVariants() {
    const el = document.getElementById('variants-' + this._sectionId);
    if (!el) return [];
    try {
      return JSON.parse(el.textContent);
    } catch {
      return [];
    }
  }

  _defaultVariant() {
    if (!this._variants || this._variants.length === 0) return null;
    return this._variants.find((v) => v.available) || this._variants[0];
  }

  _registerSelection(variant) {
    if (!variant) return;
    this._selectedVariant = variant;
    window.BundleBuilder.setSlot(this._sectionId, {
      slotId: this._sectionId,
      id: variant.id,
      title: variant.title || '',
      productTitle: this._getProductTitle(),
      price: variant.price,
      compare_at_price: variant.compare_at_price,
      available: variant.available,
      inventory_policy: variant.inventory_policy,
      requires_selling_plan: variant.requires_selling_plan || false,
      selling_plan: null,
    });

    // Update displayed price
    const priceEl = this.querySelector('[data-role="product-price"]');
    if (priceEl) {
      priceEl.textContent = formatMoney(variant.price);
    }

    // Update variant button states
    this._updateVariantUI(variant);
  }

  _getProductTitle() {
    const el = this.querySelector('[data-role="product-title"]');
    return el ? el.textContent.trim() : '';
  }

  _updateVariantUI(selectedVariant) {
    const allBtns = this.querySelectorAll('.bundle-showcase__variant-btn');
    for (const btn of allBtns) {
      const variantId = parseInt(btn.dataset.variantId, 10);
      btn.classList.toggle('bundle-showcase__variant-btn--active', variantId === selectedVariant.id);
    }
  }

  _onVariantBtnClick(btn) {
    const variantId = parseInt(btn.dataset.variantId, 10);
    const variant = this._variants.find((v) => v.id === variantId);
    if (variant) {
      this._registerSelection(variant);
    }
  }

  async _swapProduct(handle) {
    if (!handle) return;
    const sectionId = this._sectionId;
    const url = `${Shopify.routes.root}products/${handle}?section_id=${sectionId}`;

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Section render failed');
      const html = response.text ? await response.text() : '';
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');

      // Find the section root in the response
      const newSection = doc.querySelector(`#shopify-section-${sectionId} bundle-showcase-component`);
      const currentSection = document.querySelector(`#shopify-section-${sectionId} bundle-showcase-component`);

      if (!newSection || !currentSection) return;

      // Morph: preserve collection picker subtree (data-skip-subtree-update)
      this._morphSection(currentSection, newSection);

      // After morph, re-read variants and re-seed
      this._variants = this._readVariants();
      this._selectedVariant = this._defaultVariant();
      this._registerSelection(this._selectedVariant);

      // Notify collection picker to update active state
      const picker = this.querySelector('bundle-collection-component');
      if (picker) {
        picker.dispatchEvent(new CustomEvent('bundle:product-changed', {
          detail: { handle },
          bubbles: false,
        }));
      }
    } catch (err) {
      console.warn('[bundle-builder] product swap failed:', err);
    }
  }

  _morphSection(current, incoming) {
    // Replace all children except those marked data-skip-subtree-update
    const skipEl = current.querySelector('[data-skip-subtree-update]');

    // Replace media
    const currentMedia = current.querySelector('.bundle-showcase__media');
    const incomingMedia = incoming.querySelector('.bundle-showcase__media');
    if (currentMedia && incomingMedia) {
      currentMedia.innerHTML = incomingMedia.innerHTML;
    }

    // Replace product title + price area
    const currentTitle = current.querySelector('[data-role="product-title"]');
    const incomingTitle = incoming.querySelector('[data-role="product-title"]');
    if (currentTitle && incomingTitle) {
      currentTitle.textContent = incomingTitle.textContent;
    }

    // Replace variant JSON script tag content
    const currentJson = document.getElementById('variants-' + this._sectionId);
    const incomingJson = incoming.closest('[id]')
      ? incoming.querySelector(`#variants-${this._sectionId}`)
      : null;
    // Try a broader search in the doc
    const incomingJsonDoc = incoming.ownerDocument
      ? incoming.ownerDocument.getElementById('variants-' + this._sectionId)
      : null;
    const sourceJson = incomingJsonDoc || incomingJson;
    if (currentJson && sourceJson) {
      currentJson.textContent = sourceJson.textContent;
    }

    // Replace variant buttons
    const currentVariants = current.querySelector('.bundle-showcase__variants');
    const incomingVariants = incoming.querySelector('.bundle-showcase__variants');
    if (currentVariants && incomingVariants) {
      currentVariants.innerHTML = incomingVariants.innerHTML;
    }
  }
}

if (!customElements.get('bundle-showcase-component')) {
  customElements.define('bundle-showcase-component', BundleShowcaseComponent);
}

/* ============================================================
 * BundleCollectionComponent
 * Collection thumbnail picker for one slot.
 * ============================================================ */
class BundleCollectionComponent extends HTMLElement {
  connectedCallback() {
    this._sectionId = this.dataset.sectionId;

    // Event delegation — survives morphs
    this.addEventListener('click', (e) => {
      const thumb = e.target.closest('[data-handle]');
      if (!thumb) return;
      e.preventDefault();
      this._select(thumb);
    });

    // Listen for product-changed event (after section morph) to update active thumb
    this.addEventListener('bundle:product-changed', (e) => {
      const handle = e.detail && e.detail.handle;
      if (handle) {
        const thumb = this.querySelector(`[data-handle="${handle}"]`);
        if (thumb) this._setActiveThumb(thumb);
      }
    });
  }

  _select(thumb) {
    this._setActiveThumb(thumb);
    this.dispatchEvent(new CustomEvent('bundle:product-selected', {
      bubbles: true,
      detail: {
        handle: thumb.dataset.handle,
        productId: thumb.dataset.productId,
      },
    }));
  }

  _setActiveThumb(thumb) {
    const active = this.querySelectorAll('.bundle-collection__thumb--active');
    for (const el of active) {
      el.classList.remove('bundle-collection__thumb--active');
    }
    thumb.classList.add('bundle-collection__thumb--active');
  }
}

if (!customElements.get('bundle-collection-component')) {
  customElements.define('bundle-collection-component', BundleCollectionComponent);
}

/* ============================================================
 * BundleAddToCartComponent
 * Shared ATC block. Subscribes to BundleBuilder singleton.
 * ============================================================ */
class BundleAddToCartComponent extends HTMLElement {
  connectedCallback() {
    this._discountPct = parseInt(this.dataset.discountPct || '0', 10);
    this._bundleName = this.dataset.bundleName || 'Custom Bundle';
    this._buttonLabel = this.dataset.buttonLabel || 'Add bundle to cart';

    this._button = this.querySelector('[data-role="atc-button"]');
    this._priceRegular = this.querySelector('[data-role="price-regular"]');
    this._priceDiscounted = this.querySelector('[data-role="price-discounted"]');
    this._priceSavings = this.querySelector('[data-role="savings"]');
    this._errorEl = this.querySelector('[data-role="atc-error"]');

    this._expectedSlots = document.querySelectorAll('bundle-showcase-component').length;

    // Subscribe to BundleBuilder updates
    this._onItems = (items) => this._render(items);
    window.BundleBuilder.subscribe(this._onItems);

    if (this._button) {
      this._button.addEventListener('click', (e) => {
        e.preventDefault();
        this._addToCart();
      });
    }
  }

  disconnectedCallback() {
    if (this._onItems) {
      window.BundleBuilder.unsubscribe(this._onItems);
    }
  }

  _render(items) {
    if (!this._button) return;

    const allSlotsFilled = items.length >= this._expectedSlots && this._expectedSlots > 0;

    if (!allSlotsFilled) {
      this._button.disabled = true;
      this._button.textContent = `Select all ${this._expectedSlots} item${this._expectedSlots !== 1 ? 's' : ''}`;
      this._clearPrice();
      return;
    }

    const hasUnavailable = items.some((it) => !it.available);
    if (hasUnavailable) {
      this._button.disabled = true;
      this._button.textContent = 'Some items are unavailable';
      this._clearPrice();
      return;
    }

    const hasPreorder = items.some((it) => it.available && it.inventory_policy === 'continue');
    const requiresSubscription = items.some((it) => it.requires_selling_plan);

    const regularCents = items.reduce((sum, it) => sum + (it.price || 0), 0);
    const discountedCents = Math.floor(regularCents * (100 - this._discountPct) / 100);
    const savingsCents = regularCents - discountedCents;

    // Update price display
    if (this._priceRegular) {
      if (this._discountPct > 0) {
        this._priceRegular.textContent = formatMoney(regularCents);
      } else {
        this._priceRegular.textContent = '';
      }
    }

    if (this._priceDiscounted) {
      this._priceDiscounted.textContent = formatMoney(discountedCents);
    }

    if (this._priceSavings) {
      if (this._discountPct > 0 && savingsCents > 0) {
        this._priceSavings.textContent = `You save ${formatMoney(savingsCents)} (${this._discountPct}% off)`;
      } else {
        this._priceSavings.textContent = '';
      }
    }

    // Update button
    this._button.disabled = false;
    if (requiresSubscription) {
      this._button.textContent = 'Subscribe & bundle';
    } else if (hasPreorder) {
      this._button.textContent = 'Pre-order bundle';
    } else {
      this._button.textContent = this._buttonLabel;
    }
  }

  _clearPrice() {
    if (this._priceRegular) this._priceRegular.textContent = '';
    if (this._priceDiscounted) this._priceDiscounted.textContent = '';
    if (this._priceSavings) this._priceSavings.textContent = '';
  }

  async _addToCart() {
    const items = window.BundleBuilder.items();

    if (items.length < this._expectedSlots) return;
    if (items.some((it) => !it.available)) return;

    if (this._button) {
      this._button.disabled = true;
      this._button.textContent = 'Adding...';
    }

    if (this._errorEl) this._errorEl.textContent = '';

    const regularCents = items.reduce((sum, it) => sum + (it.price || 0), 0);
    const discountedCents = Math.floor(regularCents * (100 - this._discountPct) / 100);

    // Check for duplicate variant IDs — use _bundle_slot to prevent merging
    const variantIds = items.map((it) => it.id);
    const hasDuplicates = variantIds.length !== new Set(variantIds).size;

    const bundleIds = variantIds.join(',');

    // Bundle image: use the block setting if available, or first product image
    const bundleImage = this.dataset.bundleImage || '';
    const bundleLink = this.dataset.bundleLink || window.location.pathname;

    // Build the title from joined product titles (or variant titles if no product title)
    const titleParts = items.map((it) => it.productTitle || it.title || '');
    const bundleTitle = titleParts.filter(Boolean).join(' + ') || this._bundleName;

    const bundleProps = {
      _bundle_type: 'kit',
      _bundle_ids: bundleIds,
      _bundle_title: bundleTitle,
      _bundle_discount_percentage: this._discountPct,
      _bundle_regular_price: regularCents,
      _bundle_discounted_price: discountedCents,
      _bundle_image: bundleImage,
      _bundle_link: bundleLink,
    };

    const cartItems = items.map((it) => {
      const lineProps = { ...bundleProps, _bundle_slot: it.slotId };

      const line = {
        id: it.id,
        quantity: 1,
        properties: lineProps,
      };

      if (it.selling_plan) {
        line.selling_plan = it.selling_plan;
      }

      return line;
    });

    try {
      const response = await fetch(`${Shopify.routes.root}cart/add.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ items: cartItems }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.description || err.message || 'Could not add to cart');
      }

      // Dispatch cart update event so drawer re-renders
      document.dispatchEvent(new CustomEvent('cart:add', {
        bubbles: true,
        detail: { source: 'bundle' },
      }));

      // Also dispatch the standard Shopify cart update events the theme listens to
      document.dispatchEvent(new CustomEvent('cart:refresh', { bubbles: true }));

      // Try triggering the theme's cart drawer open via the standard mechanism
      const cartAddEvent = new CustomEvent('dispatch:cart-drawer:open', { bubbles: true });
      document.dispatchEvent(cartAddEvent);

    } catch (err) {
      console.error('[bundle-builder] add to cart failed:', err);
      if (this._errorEl) {
        this._errorEl.textContent = err.message || 'Could not add bundle to cart. Please try again.';
      }
    } finally {
      // Re-render button state
      this._render(window.BundleBuilder.items());
    }
  }
}

if (!customElements.get('bundle-add-to-cart-component')) {
  customElements.define('bundle-add-to-cart-component', BundleAddToCartComponent);
}
