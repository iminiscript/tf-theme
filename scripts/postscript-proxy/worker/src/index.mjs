/**
 * Cloudflare Worker — Postscript SMS subscribe proxy.
 *
 * Accepts POST requests from the storefront containing:
 *   { phone_number, keyword_id, origin }
 *
 * Adds the secret POSTSCRIPT_API_KEY (never stored in theme code)
 * and forwards to the Postscript v2 subscribers API.
 *
 * Returns: { ok: true | false }
 */

const ALLOWED_ORIGINS = [
  "https://<store-domain>",
  "https://www.<store-domain>",
  "http://127.0.0.1:9292", // shopify theme dev preview — remove after QA
];

const KEYWORD_ID = "<kw_… from GET /api/v2/keywords — NOT the numeric dashboard ID>";

/**
 * Build CORS headers for the given request origin.
 * @param {string} origin
 * @returns {Record<string, string>}
 */
function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, accept",
  };
}

export default {
  /**
   * @param {Request} request
   * @param {{ POSTSCRIPT_API_KEY: string }} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";

    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(origin),
      });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", {
        status: 405,
        headers: corsHeaders(origin),
      });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON body" },
        { status: 400, headers: corsHeaders(origin) }
      );
    }

    // Strip all non-digits and validate US 10-digit format
    const phone = String(body.phone_number || "").replace(/\D/g, "");
    if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(phone)) {
      return Response.json(
        { error: "Invalid phone number" },
        { status: 400, headers: corsHeaders(origin) }
      );
    }

    // Forward to Postscript — secret key stays server-side only
    let upstream;
    try {
      upstream = await fetch("https://api.postscript.io/api/v2/subscribers", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.POSTSCRIPT_API_KEY}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          phone_number: phone,
          keyword_id: KEYWORD_ID,
          origin: "website",
        }),
      });
    } catch {
      return Response.json(
        { ok: false, error: "Upstream unreachable" },
        { status: 502, headers: corsHeaders(origin) }
      );
    }

    // Pass through success/failure without leaking upstream detail
    return Response.json(
      { ok: upstream.ok },
      { status: upstream.ok ? 200 : 502, headers: corsHeaders(origin) }
    );
  },
};
