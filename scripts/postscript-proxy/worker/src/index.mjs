/**
 * Cloudflare Worker — Postscript SMS subscribe proxy.
 *
 * Accepts POST { phone_number, keyword_id, origin } from the theme,
 * validates the phone number server-side, then forwards to the
 * Postscript API using the secret key stored in the Worker environment.
 *
 * The secret key (POSTSCRIPT_API_KEY) is NEVER in source — set it with:
 *   wrangler secret put POSTSCRIPT_API_KEY
 *
 * Update ALLOWED_ORIGINS to match your storefront domains.
 * Update KEYWORD_ID with the kw_... id from GET /api/v2/keywords
 * (NOT the numeric id in the Postscript dashboard URL).
 */

const ALLOWED_ORIGINS = [
  'https://<your-store>.myshopify.com',
  'https://<your-custom-domain>.com',
  'https://www.<your-custom-domain>.com',
  'http://127.0.0.1:9292', // shopify theme dev preview — remove after QA
];

const KEYWORD_ID = '<kw_... from GET https://api.postscript.io/api/v2/keywords — NOT the numeric dashboard id>';

/**
 * Build CORS headers for the response.
 * @param {string} origin - The request Origin header value
 * @returns {Object} CORS headers
 */
function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, accept',
  };
}

export default {
  /**
   * @param {Request} request
   * @param {{ POSTSCRIPT_API_KEY: string }} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'POST') {
      return new Response('Method not allowed', {
        status: 405,
        headers: corsHeaders(origin),
      });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: 'Invalid JSON' },
        { status: 400, headers: corsHeaders(origin) }
      );
    }

    // Strip non-digits and validate US 10-digit phone
    const phone = String(body.phone_number || '').replace(/\D/g, '');
    if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(phone)) {
      return Response.json(
        { error: 'Invalid phone number' },
        { status: 400, headers: corsHeaders(origin) }
      );
    }

    // Forward to Postscript — secret key injected server-side only
    const upstream = await fetch('https://api.postscript.io/api/v2/subscribers', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.POSTSCRIPT_API_KEY}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        phone_number: phone,
        keyword_id: KEYWORD_ID,
        origin: 'website',
      }),
    });

    // Return success/failure without leaking upstream detail
    return Response.json(
      { ok: upstream.ok },
      { status: upstream.ok ? 200 : 502, headers: corsHeaders(origin) }
    );
  },
};
