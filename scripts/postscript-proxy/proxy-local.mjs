/**
 * Local dev relay — Postscript SMS subscribe proxy.
 *
 * Forwards POST requests from the Shopify theme dev server to Postscript.
 * Reads POSTSCRIPT_API_KEY from the shell environment — the key never
 * lives in theme code.
 *
 * Usage:
 *   POSTSCRIPT_API_KEY=sk_… node proxy-local.mjs
 *
 * Then set subscribe_endpoint in the block settings to:
 *   http://localhost:8787/subscribe
 *
 * WARNING: Sets Access-Control-Allow-Origin: * for local testing only.
 *          Never deploy this file to production.
 */

import { createServer } from "node:http";

const PORT = 8787;
const KEYWORD_ID = "<kw_… from GET /api/v2/keywords — NOT the numeric dashboard ID>";

const key = process.env.POSTSCRIPT_API_KEY;
if (!key || !key.startsWith("sk_")) {
  console.error(
    "[postscript-relay] Error: POSTSCRIPT_API_KEY environment variable is missing or invalid.\n" +
    "Set it before starting: POSTSCRIPT_API_KEY=sk_… node proxy-local.mjs"
  );
  process.exit(1);
}

createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*"); // local testing only
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type, accept");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.method !== "POST") {
    res.writeHead(405, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "Method not allowed" }));
  }

  // Read request body
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
  }

  let body;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    res.writeHead(400, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "Invalid JSON body" }));
  }

  const phone = String(body.phone_number || "").replace(/\D/g, "");
  if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(phone)) {
    res.writeHead(400, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "Invalid phone number" }));
  }

  let upstream;
  try {
    upstream = await fetch("https://api.postscript.io/api/v2/subscribers", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        phone_number: phone,
        keyword_id: KEYWORD_ID,
        origin: "website",
      }),
    });
  } catch (err) {
    console.error("[postscript-relay] Upstream fetch error:", err.message);
    res.writeHead(502, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: false, error: "Upstream unreachable" }));
  }

  console.log(`[postscript-relay] ${phone} → Postscript ${upstream.status}`);
  res.writeHead(upstream.ok ? 200 : 502, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: upstream.ok }));
}).listen(PORT, () => {
  console.log(`[postscript-relay] Local relay running → http://localhost:${PORT}/subscribe`);
  console.log(`[postscript-relay] Set subscribe_endpoint block setting to: http://localhost:${PORT}/subscribe`);
});
