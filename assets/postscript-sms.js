import { Component } from '@theme/component';

/**
 * PostscriptSmsForm custom element.
 *
 * Reads the proxy endpoint and public keyword ID from data attributes,
 * validates the phone number client-side, and POSTs a credential-free
 * payload to the configured proxy.
 *
 * Data attributes expected on the host element:
 * @attr {string} data-endpoint  - Proxy URL (e.g. https://your-proxy.domain/subscribe)
 * @attr {string} data-keyword-id - Postscript public keyword ID (kw_…)
 */
class PostscriptSmsForm extends Component {
  connectedCallback() {
    super.connectedCallback();
  }

  /**
   * Format a raw phone string into US format (XXX) XXX-XXXX while typing.
   * @param {string} raw
   * @returns {string}
   */
  formatPhone(raw) {
    const digits = raw.replace(/\D/g, '').slice(0, 10);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }

  /**
   * Validate a US 10-digit phone number (digits only).
   * @param {string} digits
   * @returns {boolean}
   */
  isValidPhone(digits) {
    return /^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(digits);
  }

  /**
   * Handle phone input event — format display value.
   * @param {InputEvent} event
   */
  handlePhoneInput(event) {
    const input = event.target;
    const cursor = input.selectionStart;
    const rawDigits = input.value.replace(/\D/g, '');
    const formatted = this.formatPhone(rawDigits);

    // Only reformat if it changed to avoid cursor jumping on deletion
    if (input.value !== formatted) {
      input.value = formatted;
      // Attempt to preserve cursor position after formatting
      const diff = formatted.length - input.value.length;
      const newPos = Math.max(0, cursor + diff);
      input.setSelectionRange(newPos, newPos);
    }

    // Clear any previous error styling
    input.removeAttribute('aria-invalid');
    this.refs.status.textContent = '';
    this.refs.status.className = 'postscript-sms-form__status';
  }

  /**
   * Handle form submit — validate, then POST to proxy.
   * @param {SubmitEvent} event
   */
  async handleSubmit(event) {
    event.preventDefault();

    const input = this.refs.phoneInput;
    const status = this.refs.status;
    const button = this.refs.submitButton;

    const digits = (input.value || '').replace(/\D/g, '');

    if (!this.isValidPhone(digits)) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      this.showError(status, input.dataset.errorInvalid || 'Please enter a valid 10-digit US phone number.');
      return;
    }

    const endpoint = this.dataset.endpoint;
    const keywordId = this.dataset.keywordId;

    if (!endpoint) {
      this.showError(status, input.dataset.errorConfig || 'SMS signup is not configured yet.');
      return;
    }

    button.disabled = true;
    button.setAttribute('aria-busy', 'true');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'accept': 'application/json',
        },
        body: JSON.stringify({
          phone_number: digits,
          keyword_id: keywordId,
          origin: 'website',
        }),
      });

      const data = await response.json();

      if (data.ok) {
        this.showSuccess(status);
        input.value = '';
        input.setAttribute('aria-invalid', 'false');
      } else {
        input.setAttribute('aria-invalid', 'true');
        this.showError(status, this.dataset.errorMessage || 'Something went wrong. Please try again.');
      }
    } catch {
      input.setAttribute('aria-invalid', 'true');
      this.showError(status, this.dataset.errorMessage || 'Something went wrong. Please try again.');
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  /**
   * Show success message in the status region.
   * @param {HTMLElement} statusEl
   */
  showSuccess(statusEl) {
    statusEl.textContent = this.dataset.successMessage || "You're subscribed!";
    statusEl.className = 'postscript-sms-form__status postscript-sms-form__status--success';
  }

  /**
   * Show error message in the status region.
   * @param {HTMLElement} statusEl
   * @param {string} message
   */
  showError(statusEl, message) {
    statusEl.textContent = message;
    statusEl.className = 'postscript-sms-form__status postscript-sms-form__status--error';
  }
}

customElements.define('postscript-sms-form', PostscriptSmsForm);
