// Stand-ins for Stripe, the shipping carrier, the database's HTTP SQL endpoint and Resend,
// used only to capture realistic production errors for the benchmark (`nightshift bench capture`).
// Behavior per service comes from MOCK (JSON), e.g. {"stripe":"401","db":"53300"}.
import { createServer } from "node:http";

const mode = JSON.parse(process.env.MOCK || "{}");
const orders = new Map([["ord_1001", { id: "ord_1001", email: "kim@example.com", total: 36, items: [{ id: "mug", qty: 2 }], created_at: "2026-12-10T18:00:00Z" }]]);

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const url = new URL(req.url, "http://x");
  const [, svc, ...rest] = url.pathname.split("/");
  const path = "/" + rest.join("/");
  const m = mode[svc] ?? "ok";

  if (svc === "stripe") {
    if (m === "401") return send(res, 401, { error: { type: "invalid_request_error", message: "Invalid API Key provided: sk_live_****************************a9Xk", code: "api_key_expired" } });
    if (m === "429") return send(res, 429, { error: { type: "rate_limit_error", message: "Too many requests hit the API too quickly." } });
    if (m === "503") return send(res, 503, { error: { type: "api_error", message: "Stripe is temporarily unavailable." } });
    const amount = Number(new URLSearchParams(raw).get("amount"));
    return send(res, 200, { id: "pi_3Q", amount, status: "requires_payment_method", client_secret: "pi_3Q_secret_x" });
  }
  if (svc === "shipping") {
    if (m === "429") return send(res, 429, { message: "rate limit exceeded" });
    if (m === "500") return send(res, 500, { message: "upstream carrier error" });
    if (path !== "/v1/rates") return send(res, 404, { message: `no route ${path}` });
    const country = url.searchParams.get("country");
    if (m === "flaky") {
      req.socket.destroy(); // ECONNRESET / socket hang up
      return;
    }
    return send(res, 200, { rates: country === "US" ? [{ service: "ground", price: 5 }, { service: "express", price: 14 }] : [{ service: "intl", price: 18 }] });
  }
  if (svc === "db") {
    if (m === "53300") return send(res, 500, { code: "53300", message: "sorry, too many clients already" });
    const { query, params } = JSON.parse(raw || "{}");
    if (/^insert into orders/i.test(query)) return send(res, 200, { rows: [{ id: "ord_1002", email: params[0], total: params[1], items: JSON.parse(params[2]), created_at: new Date().toISOString() }] });
    if (/^select \* from orders/i.test(query)) return send(res, 200, { rows: orders.has(params[0]) ? [orders.get(params[0])] : [] });
    return send(res, 200, { rows: [] });
  }
  if (svc === "mail") return send(res, 200, { id: "em_1" });
  send(res, 404, { message: "unknown service" });
});

server.listen(Number(process.env.MOCK_PORT || 4010), "127.0.0.1", () => console.log(`mock services on ${server.address().port}`));
