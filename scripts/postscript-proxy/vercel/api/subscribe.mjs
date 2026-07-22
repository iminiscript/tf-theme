/**
 * Vercel serverless function — Postscript SMS subscribe proxy.
 *
 * Accepts POST { phone_number, keyword_id, origin } from the theme,
 * validates the phone number server-side, then forwards to the
 * Postscript API using the secret key stored in the Vercel environment.
 *
 * Set the secret in the Vercel dashboard or CLI:
 *   vercel env add POSTSCRIPT_API_KEY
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
 * @param {import('@vercel/node').VercelRequest} req
 * @param {import('@vercel/node').VercelResponse} res
 */
export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];

  res.setHeader('Access-Control-Allow-Origin', allow);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, accept');

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Strip non-digits and validate US 10-digit phone
  const phone = String(req.body?.phone_number || '').replace(/\D/g, '');
  if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(phone)) {
    return res.status(400).json({ error: 'Invalid phone number' });
  }

  // Forward to Postscript — secret key injected server-side only
  const upstream = await fetch('https://api.postscript.io/api/v2/subscribers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.POSTSCRIPT_API_KEY}`,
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
  return res.status(upstream.ok ? 200 : 502).json({ ok: upstream.ok });
}
