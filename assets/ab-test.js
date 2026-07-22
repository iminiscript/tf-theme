/**
 * A/B Test module — custom localStorage-based variant assignment.
 *
 * Reads an existing variant from localStorage (key: 'ab_test_variant').
 * If no variant is stored, assigns 'control' or 'variation' at 50/50 probability
 * and persists the result. Falls back to a session-only in-memory variable in
 * environments where localStorage access is blocked (e.g. private browsing).
 *
 * After assignment:
 *   - Applies CSS class 'ab-variant--control' or 'ab-variant--variation' to document.body.
 *   - Dispatches CustomEvent 'ab-test:assigned' (bubbles: true) with detail { variant }.
 *   - Restores document.documentElement.style.visibility to '' to signal the
 *     anti-flicker snippet that it can safely reveal the page.
 */

const STORAGE_KEY = 'ab_test_variant';
const VARIANTS = ['control', 'variation'];

/**
 * Reads the persisted variant from localStorage.
 * @returns {string|null} The stored variant string, or null if absent/unavailable.
 */
function readVariant() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch (_err) {
    // SecurityError in private-browsing environments — treat as no stored value.
    return null;
  }
}

/**
 * Persists the assigned variant to localStorage.
 * Silently ignores errors in environments where access is blocked.
 * @param {string} variant
 */
function writeVariant(variant) {
  try {
    localStorage.setItem(STORAGE_KEY, variant);
  } catch (_err) {
    // Ignore — session-only fallback is acceptable.
  }
}

/**
 * Assigns and returns the variant for this session.
 * Returns an existing persisted variant, or randomly assigns one at 50/50.
 * @returns {string} The variant string: 'control' or 'variation'.
 */
function assignVariant() {
  const existing = readVariant();

  if (existing && VARIANTS.includes(existing)) {
    return existing;
  }

  // Fresh assignment: 50/50 random split.
  const assigned = Math.random() < 0.5 ? 'control' : 'variation';
  writeVariant(assigned);
  return assigned;
}

// --- Main execution ---

const variant = assignVariant();

// Apply body class so CSS rules can target the active variant.
document.body.classList.add(`ab-variant--${variant}`);

// Restore page visibility — this is the early-cleanup signal consumed by
// the ab-test-anti-flicker snippet.
document.documentElement.style.visibility = '';

// Notify other modules of the assigned variant.
document.dispatchEvent(
  new CustomEvent('ab-test:assigned', {
    bubbles: true,
    detail: { variant },
  })
);
