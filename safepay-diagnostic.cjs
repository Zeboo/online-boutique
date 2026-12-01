require("dotenv").config({ path: "backend/.env" });
async function main() {
  const apiKey = process.env.SAFEPAY_API_KEY?.trim();
  const secret = process.env.SAFEPAY_SECRET_KEY?.trim();
  const production = process.env.SAFEPAY_ENV?.trim().toLowerCase() === "production";
  const environment = production ? "production" : "sandbox";
  const host = production ? "https://api.getsafepay.com" : "https://sandbox.api.getsafepay.com";
  const base = { merchant_api_key: apiKey, intent: "CYBERSOURCE", mode: "payment", entry_mode: "raw", currency: "USD", amount: 100, metadata: { order_id: "diagnostic-order-id" }, include_fees: false };
  const trackerResponse = await fetch(`${host}/order/payments/v3/`, { method: "POST", headers: { "Content-Type": "application/json", "X-SFPY-MERCHANT-SECRET": secret }, body: JSON.stringify(base), signal: AbortSignal.timeout(15000) });
  const trackerBody = await trackerResponse.json().catch(() => ({}));
  const tracker = trackerBody.data?.tracker?.token;
  if (!trackerResponse.ok || !tracker) return console.log(JSON.stringify({ step: "tracker", status: trackerResponse.status, errors: trackerBody.status?.errors }));
  const passportResponse = await fetch(`${host}/client/passport/v1/token`, { method: "POST", headers: { "Content-Type": "application/json", "X-SFPY-MERCHANT-SECRET": secret }, body: JSON.stringify({ merchant_api_key: apiKey }), signal: AbortSignal.timeout(15000) });
  const passportBody = await passportResponse.json().catch(() => ({}));
  if (!passportResponse.ok || !passportBody.data) return console.log(JSON.stringify({ step: "passport", status: passportResponse.status }));
  const checkoutHost = production ? "https://getsafepay.com" : host;
  const origin = "http://localhost:3000";
  const checkout = new URL(`${checkoutHost}/embedded/`);
  checkout.searchParams.set("tbt", passportBody.data);
  checkout.searchParams.set("tracker", tracker);
  checkout.searchParams.set("environment", environment);
  checkout.searchParams.set("source", "hosted");
  checkout.searchParams.set("redirect_url", `${origin}/?payment=safepay&order=UC-DIAG-000001`);
  checkout.searchParams.set("cancel_url", `${origin}/?payment=cancelled&order=UC-DIAG-000001`);
  const checkoutResponse = await fetch(checkout, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  console.log(JSON.stringify({ trackerStatus: trackerResponse.status, passportStatus: passportResponse.status, hostedCheckoutStatus: checkoutResponse.status, hostedCheckoutLocation: checkoutResponse.headers.get("location") ? new URL(checkoutResponse.headers.get("location")).origin + new URL(checkoutResponse.headers.get("location")).pathname : null }));
}
main().catch((error) => console.log(JSON.stringify({ requestError: error?.cause?.code ?? error?.message ?? "unknown" })));
