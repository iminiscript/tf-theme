import { Component } from '@theme/component';

/**
 * Custom element for the Postscript SMS opt-in form.
 *
 * Reads proxy endpoint and keyword_id from data attributes.
 * Validates US 10-digit phone numbers client-side, then POSTs
 * credential-free JSON to the first-party proxy endpoint.
 *
 * @element postscript-sms-form
 * @attr {string} data-endpoint - The first-party proxy URL to POST to
 * @attr {string} data-keyword-id - The Postscript public keyword ID (kw_...)
 */
class PostscriptSmsForm extends Component {
  connectedCallback() {
    super.connectedCallback();
  }

  /**
   * Handle form submission.
   * @param {SubmitEvent} event
   */
  async handleSubmit(event) {
    event.preventDefault();

    const phoneInput = this.refs.phoneInput;
    const submitButton = this.refs.submitButton;
    const liveRegion = this.refs.liveRegion;

    if (!phoneInput || !submitButton || !liveRegion) return;

    // Strip all non-digit characters before validation
    const cleanPhone = phoneInput.value.replace(/\D/g, '');

    // US 10-digit validation: area code [2-9], exchange [2-9]
    const usPhoneRegex = /^[2-9]\d{2}[2-9]\d{2}\d{4}$/;
    if (!usPhoneRegex.test(cleanPhone)) {
      this._announce(liveRegion, 'Please enter a valid 10-digit US phone number.');
      phoneInput.focus();
      return;
    }

    const endpoint = this.dataset.endpoint;
    const keywordId = this.dataset.keywordId;

    if (!endpoint) {
      this._announce(liveRegion, 'SMS signup is not configured yet. Please check back soon.');
      return;
    }

    submitButton.disabled = true;
    this._announce(liveRegion, '');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'accept': 'application/json',
        },
        body: JSON.stringify({
          phone_number: cleanPhone,
          keyword_id: keywordId,
          origin: 'website',
        }),
      });

      if (response.ok) {
        this._announce(liveRegion, 'Thanks! You\'ve been subscribed to SMS updates.');
        phoneInput.value = '';
        phoneInput.disabled = true;
        submitButton.disabled = true;
      } else {
        this._announce(liveRegion, 'Something went wrong. Please try again.');
        submitButton.disabled = false;
      }
    } catch {
      this._announce(liveRegion, 'Something went wrong. Please check your connection and try again.');
      submitButton.disabled = false;
    }
  }

  /**
   * Update aria-live region with a message.
   * @param {HTMLElement} region
   * @param {string} message
   */
  _announce(region, message) {
    region.textContent = message;
  }
}

customElements.define('postscript-sms-form', PostscriptSmsForm);
