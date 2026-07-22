import { Component } from '@theme/component';

/**
 * PostscriptSmsForm — handles footer SMS opt-in form submission.
 *
 * POSTs credential-free JSON { phone_number, keyword_id, origin } to a
 * first-party proxy endpoint. The proxy holds the Postscript secret API key
 * server-side; this module never includes it.
 *
 * Data attributes (set by the snippet):
 *   data-endpoint      — proxy server URL
 *   data-keyword-id    — public kw_... keyword identifier
 */
class PostscriptSmsForm extends Component {
  connectedCallback() {
    super.connectedCallback();
    this.endpoint = this.dataset.endpoint || '';
    this.keywordId = this.dataset.keywordId || '';
  }

  /**
   * Handles form submit — bound declaratively via on:submit="/handleSubmit"
   * on the inner <form> element.
   * @param {SubmitEvent} event
   */
  async handleSubmit(event) {
    event.preventDefault();

    // Clear previous feedback
    if (this.refs.successMsg) this.refs.successMsg.textContent = '';
    if (this.refs.errorMsg) this.refs.errorMsg.textContent = '';

    const phoneRaw = this.refs.phoneInput ? this.refs.phoneInput.value : '';
    const cleanPhone = phoneRaw.replace(/\D/g, '');

    // Validate: US 10-digit, first digit of area code and exchange must be 2-9
    if (!cleanPhone || !/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(cleanPhone)) {
      if (this.refs.errorMsg) {
        this.refs.errorMsg.textContent = 'Please enter a valid 10-digit US phone number.';
      }
      return;
    }

    if (!this.endpoint || !this.keywordId) {
      if (this.refs.errorMsg) {
        this.refs.errorMsg.textContent = 'SMS signup is not configured. Please contact the store.';
      }
      return;
    }

    if (this.refs.submitButton) this.refs.submitButton.disabled = true;

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        // POST exactly { phone_number, keyword_id, origin } — no Authorization header
        body: JSON.stringify({
          phone_number: cleanPhone,
          keyword_id: this.keywordId,
          origin: 'website',
        }),
      });

      const data = await response.json().catch(() => ({ ok: false }));

      if (response.ok && data.ok) {
        if (this.refs.successMsg) {
          this.refs.successMsg.textContent = 'Thanks for signing up! Check your phone for a confirmation text.';
        }
        if (this.refs.form) this.refs.form.reset();
      } else {
        if (this.refs.errorMsg) {
          this.refs.errorMsg.textContent = 'Something went wrong. Please try again.';
        }
      }
    } catch {
      if (this.refs.errorMsg) {
        this.refs.errorMsg.textContent = 'Network error. Please check your connection and try again.';
      }
    } finally {
      if (this.refs.submitButton) this.refs.submitButton.disabled = false;
    }
  }
}

customElements.define('postscript-sms-form', PostscriptSmsForm);
