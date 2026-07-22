/**
 * Local dev relay — Postscript SMS subscribe proxy.
 *
 * Forwards POST requests from the theme dev preview to the Postscript API
 * using a secret key from the local environment. For development only.
 *
 * Usage:
 *   POSTSCRIPT_API_KEY=sk_... node scripts/postscript-proxy/proxy-local.mjs
 *
 * Point the theme's "Proxy endpoint URL" block setting to:
 *   http://localhost:8787/subscribe
 *
 * CORS is wildcard (*) for local testing convenience — do NOT deploy this.
 */

import { createServer } from 'node:http';

const KEYWORD_ID = '<kw_... from GET https://api.postscript.io/api/v2/keywords>';
const PORT = 8787;

const key = process.env.POSTSCRIPT_API_KEY;

if (!key || !key.startsWith('sk_')) {
  console.error(
    'Error: POSTSCRIPT_API_KEY environment variable is missing or invalid.\n' +
    'Set it to your Postscript secret key (starts with sk_) and re-run:\n\n' +
    '  POSTSCRIPT_API_KEY=sk_... node scripts/postscript-proxy/proxy-local.mjs\n'
  );
  process.exit(1);
}

createServer(async (req, res) => {
  // Wildcard CORS — local testing only
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, accept');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }

  let raw = '';
  for await (const chunk of req) raw += chunk;

  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid JSON' }));
  }

  const phone = String(body.phone_number || '').replace(/\D/g, '');
  if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(phone)) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid phone number' }));
  }

  const upstream = await fetch('https://api.postscript.io/api/v2/subscribers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      phone_number: phone,
      keyword_id: KEYWORD_ID,
      origin: 'website',
    }),
  });

  console.log(`[postscript-relay] ${phone} → Postscript ${upstream.status}`);

  res.writeHead(upstream.ok ? 200 : 502, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: upstream.ok }));
}).listen(PORT, () => {
  console.log(`Postscript local relay running → http://localhost:${PORT}/subscribe`);
  console.log('Press Ctrl+C to stop.');
});
