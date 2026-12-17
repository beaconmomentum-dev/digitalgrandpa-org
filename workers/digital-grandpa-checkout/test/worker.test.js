import assert from "node:assert/strict";
import test from "node:test";
import worker, { internals } from "../src/index.js";

async function signatureFor(rawBody, secret, timestamp) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`)));
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

test("checkout config never exposes a Stripe secret and remains unready without server secrets", async () => {
  const response = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/config", { headers: { origin: "https://digitalgrandpa.org" } }), { CHECKOUT_MODE: "test" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ready, false);
  assert.equal(body.publishableKey, null);
  assert.deepEqual(body.missing, ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "HIGHLEVEL_LOCATION_ID", "HIGHLEVEL_PRIVATE_TOKEN", "HIGHLEVEL_OFFER_ID", "DG_CHECKOUT_DB"]);
  assert.equal(body.amount, 29700);
  assert.equal(body.currency, "usd");
});

test("payment intent creation rejects missing policy acknowledgement before calling any processor", async () => {
  const response = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
    method: "POST",
    headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
    body: JSON.stringify({ email: "test@example.invalid", name: "Test Reader", policyAccepted: false, checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b" }),
  }), { STRIPE_SECRET_KEY: "secret", STRIPE_PUBLISHABLE_KEY: "publishable", STRIPE_WEBHOOK_SECRET: "webhook", HIGHLEVEL_LOCATION_ID: "location", HIGHLEVEL_PRIVATE_TOKEN: "token", HIGHLEVEL_OFFER_ID: "offer", DG_CHECKOUT_DB: {} });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_checkout_request" });
});

test("Stripe signature verification accepts the correct raw payload and rejects a changed payload", async () => {
  const raw = JSON.stringify({ id: "evt_test", type: "payment_intent.succeeded" });
  const secret = "whsec_test_only";
  const timestamp = 1_790_000_000;
  const signature = await signatureFor(raw, secret, timestamp);
  assert.equal(await internals.verifyStripeSignature(raw, `t=${timestamp},v1=${signature}`, secret, timestamp), true);
  assert.equal(await internals.verifyStripeSignature(`${raw} `, `t=${timestamp},v1=${signature}`, secret, timestamp), false);
});

test("server checkout constants remain the approved $297 USD one-time offering", () => {
  assert.equal(internals.AMOUNT_CENTS, 29700);
  assert.equal(internals.CURRENCY, "usd");
  assert.equal(internals.OFFERING_KEY, "digital_grandpa_the_work_you_still_carry_2026");
  assert.equal(internals.FOUNDING_AMOUNT_CENTS, 9900);
  assert.equal(internals.FOUNDING_OFFER, "porch-light-founding-year-digital");
  assert.equal(internals.FOUNDING_SKU, "PL-ALL6-DIGITAL-FY2026");
  assert.equal(internals.isUUID("6a89a42a-c445-4e84-8175-240fdbca5a3b"), true);
  assert.equal(internals.isUUID("customer-controlled-amount"), false);
});

test("founding-year window follows America/New_York and can be overridden for tests", () => {
  assert.equal(internals.newYorkStamp(new Date("2026-11-30T05:00:00Z")), "2026-11-30T00:00:00");
  assert.equal(internals.foundingWindowOpen({}, new Date("2026-11-30T04:59:59Z")), false);
  assert.equal(internals.foundingWindowOpen({}, new Date("2026-11-30T05:00:00Z")), true);
  assert.equal(internals.foundingWindowOpen({}, new Date("2027-01-01T04:59:59Z")), true);
  assert.equal(internals.foundingWindowOpen({}, new Date("2027-01-01T05:00:00Z")), false);
  assert.equal(internals.foundingWindowOpen({ FOUNDING_YEAR_WINDOW_OVERRIDE: "allow" }, new Date("2026-11-01T00:00:00Z")), true);
});

test("founding-year config is ready from Stripe and D1 alone and does not require SendGrid or HighLevel", async () => {
  const unready = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/config?offer=porch-light-founding-year-digital", {
    headers: { origin: "https://digitalgrandpa.org" },
  }), { CHECKOUT_MODE: "test" });
  const unreadyBody = await unready.json();
  assert.equal(unreadyBody.ready, false);
  assert.equal(unreadyBody.amount, 9900);
  assert.deepEqual(unreadyBody.missing, ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "DG_CHECKOUT_DB"]);

  const ready = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/config?offer=porch-light-founding-year-digital", {
    headers: { origin: "https://digitalgrandpa.org" },
  }), {
    CHECKOUT_MODE: "live",
    STRIPE_SECRET_KEY: "sk_live_test",
    STRIPE_PUBLISHABLE_KEY: "pk_live_test",
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    DG_CHECKOUT_DB: {},
  });
  const readyBody = await ready.json();
  assert.equal(readyBody.ready, true);
  assert.equal(readyBody.amount, 9900);
  assert.equal(readyBody.publishableKey, "pk_live_test");
  assert.equal(readyBody.offer, "porch-light-founding-year-digital");
});

function memoryDb() {
  const attempts = new Map();
  const contacts = new Map();
  const events = new Map();
  function prepare(sql) {
    return {
      bind(...args) {
        return {
          async first() {
            if (sql.includes("FROM founding_year_contacts WHERE email")) return contacts.get(args[0]) || null;
            if (sql.includes("FROM stripe_events WHERE event_id")) return events.get(args[0]) || null;
            if (sql.includes("FROM checkout_attempts WHERE checkout_attempt_id = ? AND payment_intent_id")) {
              const row = attempts.get(args[0]);
              return row && row.payment_intent_id === args[1] ? row : null;
            }
            if (sql.includes("FROM checkout_attempts WHERE checkout_attempt_id")) return attempts.get(args[0]) || null;
            return null;
          },
          async run() {
            if (sql.includes("INSERT INTO checkout_attempts")) {
              if (!attempts.has(args[0])) attempts.set(args[0], { checkout_attempt_id: args[0], email: args[1], name: args[2], policy_accepted: 1, status: "created", payment_intent_id: null });
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE checkout_attempts SET payment_intent_id")) {
              const row = attempts.get(args[1]);
              if (row) Object.assign(row, { payment_intent_id: args[0], status: "payment_intent_created" });
              return { meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("INSERT INTO founding_year_contacts")) {
              contacts.set(args[0], { email: args[0], name: args[1], tags: args[2] });
              return { meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO stripe_events")) {
              if (events.has(args[0])) return { meta: { changes: 0 } };
              events.set(args[0], { status: "processing" });
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE stripe_events SET status = 'processing'")) {
              const row = events.get(args[0]);
              if (row?.status === "failed") {
                row.status = "processing";
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            }
            if (sql.includes("UPDATE stripe_events SET status = 'completed'")) {
              const row = events.get(args[0]);
              if (row) row.status = "completed";
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE stripe_events SET status = 'failed'")) {
              const row = events.get(args[0]);
              if (row) row.status = "failed";
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
        };
      },
    };
  }
  return { prepare, contacts, events, batch: async (statements) => Promise.all(statements.map((statement) => statement.run())) };
}

function foundingIntent(overrides = {}) {
  return {
    id: "pi_fy",
    amount: 9900,
    currency: "usd",
    status: "succeeded",
    metadata: {
      offer: "porch-light-founding-year-digital",
      sku: "PL-ALL6-DIGITAL-FY2026",
      email: "reader@example.com",
      name: "Ada Reader",
      checkout_mode: "test",
      ...overrides,
    },
  };
}

async function signedEvent(env, event) {
  const raw = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await signatureFor(raw, env.STRIPE_WEBHOOK_SECRET, timestamp);
  return worker.fetch(new Request("https://digitalgrandpa.org/api/stripe-webhook", {
    method: "POST",
    headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
    body: raw,
  }), env);
}

test("founding-year payment intent is rejected outside the window and never calls Stripe", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super("2026-11-29T16:00:00Z");
      else super(...args);
    }
    static now() { return RealDate.parse("2026-11-29T16:00:00Z"); }
  }
  globalThis.Date = FrozenDate;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ id: "pi_should_not", client_secret: "secret" }), { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
      method: "POST",
      headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
      body: JSON.stringify({
        offer: "porch-light-founding-year-digital",
        email: "reader@example.com",
        name: "Ada Reader",
        policyAccepted: true,
        checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
        amount: 100,
      }),
    }), {
      CHECKOUT_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test",
      STRIPE_PUBLISHABLE_KEY: "pk_test",
      STRIPE_WEBHOOK_SECRET: "whsec",
      DG_CHECKOUT_DB: memoryDb(),
      FOUNDING_YEAR_NOW: "unused",
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "offer_window_closed" });
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.Date = RealDate;
  }
});

test("founding-year payment intent uses the server amount when the test window override is set", async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), body: options.body.toString() });
    return new Response(JSON.stringify({ id: "pi_fy", client_secret: "cs_test" }), { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
      method: "POST",
      headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
      body: JSON.stringify({
        offer: "porch-light-founding-year-digital",
        email: "reader@example.com",
        name: "Ada Reader",
        policyAccepted: true,
        checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
        amount: 100,
      }),
    }), {
      CHECKOUT_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test",
      STRIPE_PUBLISHABLE_KEY: "pk_test",
      STRIPE_WEBHOOK_SECRET: "whsec",
      DG_CHECKOUT_DB: memoryDb(),
      FOUNDING_YEAR_WINDOW_OVERRIDE: "allow",
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.amount, 9900);
    assert.equal(calls.length, 1);
    assert.match(calls[0].body, /amount=9900/);
    assert.match(calls[0].body, /metadata%5Boffer%5D=porch-light-founding-year-digital/);
    assert.match(calls[0].body, /metadata%5Bsku%5D=PL-ALL6-DIGITAL-FY2026/);
    assert.doesNotMatch(calls[0].url, /leadconnectorhq/);
  } finally {
    globalThis.fetch = original;
  }
});

test("founding-year success records one contact and does not require SendGrid or HighLevel", async () => {
  // Updated 2026-11-30 for delivery: a real SQL D1 stand-in (new delivery tables) and delivery config.
  const { makeD1 } = await import("./shims.js");
  const db = makeD1();
  const env = {
    CHECKOUT_MODE: "test", STRIPE_WEBHOOK_SECRET: "whsec_test_only", DG_CHECKOUT_DB: db,
    DELIVERY_BASE_URL: "https://library.test", DOWNLOAD_SIGNING_SECRET: "t", FILES_BASE_URL: "https://files.test", FILES_LINK_SECRET: "t",
  };
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response("{}", { status: 200 });
  };
  try {
    const response = await signedEvent(env, { id: "evt_fy_ok", type: "payment_intent.succeeded", data: { object: foundingIntent() } });
    assert.equal(response.status, 200);
    assert.equal((await db.prepare("SELECT tags FROM founding_year_contacts WHERE email = ?").bind("reader@example.com").first()).tags, "porch-light-founding-year-purchase");
    assert.equal(calls.length, 0);
    const duplicate = await signedEvent(env, { id: "evt_fy_ok", type: "payment_intent.succeeded", data: { object: foundingIntent() } });
    assert.equal(duplicate.status, 200);
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM founding_year_contacts").first()).n, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("founding-year payment failure keeps the lead and never applies the purchase tag", async () => {
  const db = memoryDb();
  const env = { CHECKOUT_MODE: "test", STRIPE_WEBHOOK_SECRET: "whsec_test_only", DG_CHECKOUT_DB: db };
  const failed = foundingIntent({ });
  failed.status = "requires_payment_method";
  const response = await signedEvent(env, { id: "evt_fy_fail", type: "payment_intent.payment_failed", data: { object: failed } });
  assert.equal(response.status, 200);
  assert.equal(db.contacts.get("reader@example.com").tags, "failed-authorization");
  assert.equal(db.contacts.get("reader@example.com").tags.includes("porch-light-founding-year-purchase"), false);

  await signedEvent(env, { id: "evt_fy_later", type: "payment_intent.succeeded", data: { object: foundingIntent() } });
  const tags = db.contacts.get("reader@example.com").tags;
  assert.equal(tags.includes("porch-light-founding-year-purchase"), true);
  assert.equal(db.contacts.size, 1);

  await signedEvent(env, { id: "evt_fy_fail_again", type: "payment_intent.payment_failed", data: { object: failed } });
  assert.equal(db.contacts.get("reader@example.com").tags.includes("porch-light-founding-year-purchase"), true);
  assert.equal(db.contacts.size, 1);
});

test("music support config is ready from Stripe and D1 alone and is not tax-deductible", async () => {
  const unready = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/config?offer=light-kept-traveling-support", {
    headers: { origin: "https://digitalgrandpa.org" },
  }), { CHECKOUT_MODE: "test" });
  const unreadyBody = await unready.json();
  assert.equal(unreadyBody.ready, false);
  assert.equal(unreadyBody.amount, null);
  assert.deepEqual(unreadyBody.suggested, [500, 1000, 2500]);
  assert.equal(unreadyBody.amountMin, 100);
  assert.equal(unreadyBody.taxDeductible, false);
  assert.deepEqual(unreadyBody.missing, ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "DG_CHECKOUT_DB"]);

  const ready = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/config?offer=light-kept-traveling-support", {
    headers: { origin: "https://digitalgrandpa.org" },
  }), {
    CHECKOUT_MODE: "test",
    STRIPE_SECRET_KEY: "sk_test",
    STRIPE_PUBLISHABLE_KEY: "pk_test_example",
    STRIPE_WEBHOOK_SECRET: "whsec",
    DG_CHECKOUT_DB: {},
  });
  const readyBody = await ready.json();
  assert.equal(readyBody.ready, true);
  assert.equal(readyBody.mode, "test");
  assert.equal(readyBody.publishableKey, "pk_test_example");
  assert.equal(readyBody.offer, "light-kept-traveling-support");
});

test("music support rejects amounts under $1 and never calls Stripe", async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    calls.push("stripe");
    return new Response("{}", { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
      method: "POST",
      headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
      body: JSON.stringify({
        offer: "light-kept-traveling-support",
        email: "listener@example.com",
        amountCents: 50,
        checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
      }),
    }), {
      CHECKOUT_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test",
      STRIPE_PUBLISHABLE_KEY: "pk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec",
      DG_CHECKOUT_DB: { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) },
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_amount" });
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = original;
  }
});

test("music support payment intent uses the visitor amount in test mode and does not call HighLevel", async () => {
  const { makeD1 } = await import("./shims.js");
  const db = makeD1();
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), body: options?.body?.toString?.() || "" });
    return new Response(JSON.stringify({ id: "pi_supportok", client_secret: "pi_supportok_secret_fixture" }), { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
      method: "POST",
      headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
      body: JSON.stringify({
        offer: "light-kept-traveling-support",
        email: "Listener@Example.com",
        name: "Pat",
        amountCents: 1000,
        checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
      }),
    }), {
      CHECKOUT_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test",
      STRIPE_PUBLISHABLE_KEY: "pk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec",
      DG_CHECKOUT_DB: db,
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.amount, 1000);
    assert.equal(body.offer, "light-kept-traveling-support");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.stripe\.com\/v1\/payment_intents$/);
    assert.match(calls[0].body, /amount=1000/);
    assert.match(calls[0].body, /metadata%5Boffer%5D=light-kept-traveling-support/);
    assert.match(calls[0].body, /Not\+tax-deductible/);
    assert.doesNotMatch(calls[0].url, /leadconnectorhq/);
    const attempt = await db.prepare("SELECT policy_accepted, email, name FROM checkout_attempts WHERE checkout_attempt_id = ?").bind("6a89a42a-c445-4e84-8175-240fdbca5a3b").first();
    assert.equal(attempt.policy_accepted, 0);
    assert.equal(attempt.email, "listener@example.com");
    assert.equal(attempt.name, "Pat");
  } finally {
    globalThis.fetch = original;
  }
});

test("music support webhook records the payment once and does not enroll a library or contact", async () => {
  const { makeD1 } = await import("./shims.js");
  const db = makeD1();
  const env = {
    CHECKOUT_MODE: "test",
    STRIPE_SECRET_KEY: "sk_test",
    STRIPE_PUBLISHABLE_KEY: "pk_test_example",
    STRIPE_WEBHOOK_SECRET: "whsec_test_only",
    DG_CHECKOUT_DB: db,
  };
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ id: "pi_supportok", client_secret: "pi_supportok_secret_fixture" }), { status: 200 });
  await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
    method: "POST",
    headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
    body: JSON.stringify({
      offer: "light-kept-traveling-support",
      email: "listener@example.com",
      amountCents: 500,
      checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
    }),
  }), env);
  globalThis.fetch = async (url) => {
    throw new Error(`unexpected fetch ${url}`);
  };
  try {
    const intent = {
      id: "pi_supportok",
      amount: 500,
      currency: "usd",
      status: "succeeded",
      client_secret: "pi_supportok_secret_fixture",
      metadata: {
        offer: "light-kept-traveling-support",
        offering: "light-kept-traveling-support",
        amount: "500",
        checkout_mode: "test",
        checkout_attempt_id: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
        email: "listener@example.com",
        name: "Supporter",
      },
    };
    const ok = await signedEvent(env, { id: "evt_support_ok", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(ok.status, 200);
    const row = await db.prepare("SELECT email, amount FROM music_support_payments WHERE payment_intent_id = ?").bind("pi_supportok").first();
    assert.equal(row.email, "listener@example.com");
    assert.equal(row.amount, 500);
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM founding_year_contacts").first()).n, 0);
    const duplicate = await signedEvent(env, { id: "evt_support_ok", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).duplicate, true);
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM music_support_payments").first()).n, 1);

    const mismatched = { ...intent, id: "pi_supportbad", amount: 100, metadata: { ...intent.metadata, amount: "500" } };
    const ignored = await signedEvent(env, { id: "evt_support_bad", type: "payment_intent.succeeded", data: { object: mismatched } });
    assert.equal(ignored.status, 200);
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM music_support_payments").first()).n, 1);

    globalThis.fetch = async (url) => {
      assert.match(String(url), /payment_intents\/pi_supportok$/);
      return new Response(JSON.stringify(intent), { status: 200 });
    };
    const status = await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/support-status?payment_intent=pi_supportok&client_secret=pi_supportok_secret_fixture", {
      headers: { origin: "https://digitalgrandpa.org" },
    }), env);
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), { ready: true, amount: 500, currency: "usd" });
  } finally {
    globalThis.fetch = original;
  }
});

test("support thank-you names the amount, the date, and the free download page", () => {
  const whenLabel = internals.supportWhenLabel(1_797_461_410);
  assert.match(whenLabel, /December 16, 2026/);
  assert.match(whenLabel, /5:50/);
  const thankYou = internals.supportThankYouText({ name: "Bob Burr", amountCents: 2500, whenLabel });
  assert.match(thankYou, /^Bob Burr,/);
  assert.match(thankYou, /\$25\.00/);
  assert.match(thankYou, new RegExp(whenLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(thankYou, new RegExp(internals.SUPPORT_DOWNLOADS_URL));
  assert.match(thankYou, /not a donation/);
  assert.match(thankYou, /not tax-deductible/);
  assert.match(internals.supportThankYouText({ name: "Supporter", amountCents: 500, whenLabel }), /^Hello,/);
  const owner = internals.supportOwnerText({
    email: "listener@example.com",
    amountCents: 2500,
    whenLabel,
    paymentIntentId: "pi_3UnR1SE69P40ey9p0UMa6kOw",
  });
  assert.match(owner, /listener@example.com/);
  assert.match(owner, /pi_3UnR1SE69P40ey9p0UMa6kOw/);
  assert.match(owner, /\$25\.00/);
  assert.equal(internals.SUPPORT_OWNER_EMAIL, "admin@beaconmomentum.com");
});

test("music support webhook sends one thank-you and one owner notice, then does not send them again", async () => {
  const { makeD1 } = await import("./shims.js");
  const db = makeD1();
  const env = {
    CHECKOUT_MODE: "test",
    STRIPE_SECRET_KEY: "sk_test",
    STRIPE_PUBLISHABLE_KEY: "pk_test_example",
    STRIPE_WEBHOOK_SECRET: "whsec_test_only",
    SENDGRID_API_KEY: "SG.fixture",
    SENDGRID_FROM: "hello@digitalgrandpa.org",
    DG_CHECKOUT_DB: db,
  };
  const original = globalThis.fetch;
  const sent = [];
  let failNext = true;
  globalThis.fetch = async (url) => new Response(JSON.stringify({ id: "pi_supportmail", client_secret: "pi_supportmail_secret_fixture" }), { status: 200 });
  await worker.fetch(new Request("https://digitalgrandpa.org/api/checkout/payment-intent", {
    method: "POST",
    headers: { origin: "https://digitalgrandpa.org", "content-type": "application/json" },
    body: JSON.stringify({
      offer: "light-kept-traveling-support",
      email: "listener@example.com",
      name: "Pat Listener",
      amountCents: 2500,
      checkoutAttemptId: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
    }),
  }), env);
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /api\.sendgrid\.com\/v3\/mail\/send$/);
    const body = JSON.parse(init.body);
    if (failNext) {
      failNext = false;
      return new Response("no", { status: 500 });
    }
    sent.push(body);
    return new Response("", { status: 202 });
  };
  const intent = {
    id: "pi_supportmail",
    amount: 2500,
    currency: "usd",
    status: "succeeded",
    created: 1_797_461_410,
    client_secret: "pi_supportmail_secret_fixture",
    metadata: {
      offer: "light-kept-traveling-support",
      offering: "light-kept-traveling-support",
      amount: "2500",
      checkout_mode: "test",
      checkout_attempt_id: "6a89a42a-c445-4e84-8175-240fdbca5a3b",
      email: "listener@example.com",
      name: "Pat Listener",
    },
  };
  try {
    const failed = await signedEvent(env, { id: "evt_support_mail", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(failed.status, 500);
    assert.equal(sent.length, 0);
    assert.equal((await db.prepare("SELECT supporter_notice, owner_notice FROM music_support_payments WHERE payment_intent_id = ?").bind("pi_supportmail").first()).supporter_notice, null);

    const ok = await signedEvent(env, { id: "evt_support_mail", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(ok.status, 200);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].personalizations[0].to[0].email, "listener@example.com");
    assert.equal(sent[0].subject, "Thank you for supporting the music");
    assert.match(sent[0].content[0].value, /Pat Listener,/);
    assert.match(sent[0].content[0].value, /https:\/\/digitalgrandpa\.org\/the-light-kept-traveling\.html/);
    assert.equal(sent[1].personalizations[0].to[0].email, "admin@beaconmomentum.com");
    assert.match(sent[1].content[0].value, /pi_supportmail/);
    assert.match(sent[1].content[0].value, /listener@example.com/);
    assert.equal(sent[0].from.email, "hello@digitalgrandpa.org");
    assert.equal((await db.prepare("SELECT supporter_notice, owner_notice FROM music_support_payments WHERE payment_intent_id = ?").bind("pi_supportmail").first()).supporter_notice, "sent");

    const duplicate = await signedEvent(env, { id: "evt_support_mail", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).duplicate, true);
    assert.equal(sent.length, 2);

    await db.prepare("UPDATE music_support_payments SET supporter_notice = NULL, owner_notice = NULL WHERE payment_intent_id = ?").bind("pi_supportmail").run();
    const retro = await signedEvent(env, { id: "evt_support_mail", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(retro.status, 200);
    assert.equal(sent.length, 4);
    const again = await signedEvent(env, { id: "evt_support_mail", type: "payment_intent.succeeded", data: { object: intent } });
    assert.equal(again.status, 200);
    assert.equal(sent.length, 4);
  } finally {
    globalThis.fetch = original;
  }
});

test("founding-year receipt names Stripe as the payment processor and the Sheridan publisher", () => {
  const text = internals.foundingReceiptText("Ada Reader");
  assert.match(text, /Thank you\. Your six EPUBs and protected reader PDFs will be emailed to you within 24 hours; MP3 narrations follow as each is recorded; the music arrives December 23 on Spotify and Apple Music\./);
  assert.match(text, /Beacon Momentum does not hold your payment/);
  assert.match(text, /Beacon Momentum LLC, Sheridan, Wyoming/);
  assert.equal(text.includes("Greylock"), false);
});
