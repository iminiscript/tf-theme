/**
 * Vercel serverless function — Postscript SMS subscribe proxy.
 *
 * Accepts POST requests from the storefront containing:
 *   { phone_number, keyword_id, origin }
 *
 * Reads POSTSCRIPT_API_KEY from process.env (set via Vercel dashboard or CLI).
 * Never hardcodes the secret key.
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
 * Set CORS headers on the response for the given request origin.
 * @param {import('http').ServerResponse} res
 * @param {string} origin
 */
function setCorsHeaders(res, origin) {
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  res.setHeader("Access-Control-Allow-Origin", allowed);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type, accept");
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 */
export default async function handler(req, res) {
  const origin = req.headers.origin || "";
  setCorsHeaders(res, origin);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const phone = String(req.body?.phone_number || "").replace(/\D/g, "");
  if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(phone)) {
    return res.status(400).json({ error: "Invalid phone number" });
  }

  let upstream;
  try {
    upstream = await fetch("https://api.postscript.io/api/v2/subscribers", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.POSTSCRIPT_API_KEY}`,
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
    return res.status(502).json({ ok: false, error: "Upstream unreachable" });
  }

  return res.status(upstream.ok ? 200 : 502).json({ ok: upstream.ok });
}
