import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import worker, { internals } from "../src/index.js";
import { makeD1, stripeSignatureHeader, foundingPaymentIntent, eventFor } from "./shims.js";

const ORIGIN = "https://digitalgrandpa.org";
const FOLD_VOL7_SQL = fs.readFileSync(new URL("../migrations/0008_fold_vol7_into_founding_year.sql", import.meta.url), "utf8");

function makeEnv(overrides = {}) {
  return {
    CHECKOUT_MODE: "live",
    ALLOWED_ORIGINS: "https://digitalgrandpa.org,https://www.digitalgrandpa.org",
    STRIPE_PUBLISHABLE_KEY: "pk_live_test_123",
    STRIPE_SECRET_KEY: "sk_live_test_123",
    STRIPE_WEBHOOK_SECRET: "whsec_test_bundle_123",
    DELIVERY_BASE_URL: "https://library.digitalgrandpa.org",
    FILES_BASE_URL: "https://files.digitalgrandpa.org",
    DOWNLOAD_SIGNING_SECRET: "test-download-signing-secret-32chars",
    FILES_LINK_SECRET: "test-files-link-secret-32chars",
    DG_CHECKOUT_DB: (() => { const db = makeD1(); db.raw.exec(FOLD_VOL7_SQL); return db; })(),
    ...overrides,
  };
}

test("$99 founding-year package is closed now", async () => {
  const env = makeEnv();
  const cfgRes = await worker.fetch(
    new Request("https://dg-checkout.test/api/checkout/config?offer=porch-light-founding-year-digital", {
      headers: { origin: ORIGIN },
    }),
    env,
  );
  const cfg = await cfgRes.json();
  assert.equal(cfg.windowOpen, false);

  const piRes = await worker.fetch(
    new Request("https://dg-checkout.test/api/checkout/payment-intent", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        offer: "porch-light-founding-year-digital",
        email: "late@example.com",
        name: "Late Reader",
        policyAccepted: true,
        checkoutAttemptId: crypto.randomUUID(),
      }),
    }),
    env,
  );
  assert.equal(piRes.status, 403);
  assert.equal((await piRes.json()).error, "offer_window_closed");
});

test("seven-book digital bundle config, payment intent ($175.42 with automatic_payment_methods for Klarna), and 7-book webhook fulfillment", async () => {
  const env = makeEnv();
  assert.equal(internals.COMPLETE_BUNDLE_AMOUNT_CENTS, 17542);

  // 1. Config endpoint
  const cfgRes = await worker.fetch(
    new Request("https://dg-checkout.test/api/checkout/config?offer=porch-light-complete-digital", {
      headers: { origin: ORIGIN },
    }),
    env,
  );
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.ready, true);
  assert.equal(cfg.windowOpen, true);
  assert.equal(cfg.amount, 17542);
  assert.equal(cfg.priceLabel, "$175.42 USD · one time");

  // 2. Create PaymentIntent (mock Stripe fetch)
  let capturedForm = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://api.stripe.com/v1/payment_intents")) {
      if (init?.method === "POST") {
        capturedForm = new URLSearchParams(String(init.body));
        return new Response(JSON.stringify({ id: "pi_bundle17542test", client_secret: "pi_bundle17542test_secret_abc" }), { status: 200 });
      }
      return new Response(JSON.stringify({
        id: "pi_bundle17542test",
        client_secret: "pi_bundle17542test_secret_abc",
        status: "succeeded",
        amount: 17542,
        currency: "usd",
        metadata: {
          offer: "porch-light-complete-digital",
          sku: "PL-ALL7-DIGITAL",
          checkout_mode: "live",
        },
      }), { status: 200 });
    }
    return origFetch(url, init);
  };

  try {
    const attemptId = crypto.randomUUID();
    const piRes = await worker.fetch(
      new Request("https://dg-checkout.test/api/checkout/payment-intent", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({
          offer: "porch-light-complete-digital",
          email: "Bundle.Buyer@Example.com",
          name: "Bundle Buyer",
          policyAccepted: true,
          checkoutAttemptId: attemptId,
        }),
      }),
      env,
    );
    assert.equal(piRes.status, 200);
    const piBody = await piRes.json();
    assert.equal(piBody.amount, 17542);
    assert.equal(capturedForm.get("amount"), "17542");
    assert.equal(capturedForm.get("currency"), "usd");
    assert.equal(capturedForm.get("automatic_payment_methods[enabled]"), "true");
    assert.equal(capturedForm.get("metadata[offer]"), "porch-light-complete-digital");
    assert.equal(capturedForm.get("metadata[sku]"), "PL-ALL7-DIGITAL");

    // 3. Webhook fulfillment delivers all seven books
    const pi = foundingPaymentIntent({
      id: "pi_bundle17542test",
      amount: 17542,
      metadata: {
        offer: "porch-light-complete-digital",
        sku: "PL-ALL7-DIGITAL",
        offering: "digital_grandpa_porch_light_complete_digital_2027",
        checkout_mode: "live",
        checkout_attempt_id: attemptId,
        email: "bundle.buyer@example.com",
        name: "Bundle Buyer",
      },
    });
    const ev = eventFor("payment_intent.succeeded", pi);
    const raw = JSON.stringify(ev);
    const sig = await stripeSignatureHeader(raw, env.STRIPE_WEBHOOK_SECRET);
    const whRes = await worker.fetch(
      new Request("https://dg-checkout.test/api/stripe-webhook", {
        method: "POST",
        headers: { "stripe-signature": sig, "content-type": "application/json" },
        body: raw,
      }),
      env,
    );
    assert.equal(whRes.status, 200);

    // 4. Library link resolves and renders all 7 books
    const linkRes = await worker.fetch(
      new Request("https://dg-checkout.test/api/checkout/library-link?payment_intent=pi_bundle17542test&client_secret=pi_bundle17542test_secret_abc", {
        headers: { origin: ORIGIN },
      }),
      env,
    );
    assert.equal(linkRes.status, 200);
    const linkBody = await linkRes.json();
    assert.equal(linkBody.ready, true);
    assert.equal(linkBody.url.startsWith("https://library.digitalgrandpa.org/"), true);

    const libRes = await worker.fetch(new Request(linkBody.url), env);
    assert.equal(libRes.status, 200);
    const libHtml = await libRes.text();
    for (const title of ["Storm Navigator", "Turn the Page", "Little Things", "Decisive Action", "Digital Focus", "Circle of Influence", "The Work You Still Carry"]) {
      assert.match(libHtml, new RegExp(title, "i"), `Library page missing ${title}`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});
