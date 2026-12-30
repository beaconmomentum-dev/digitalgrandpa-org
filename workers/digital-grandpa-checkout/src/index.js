import { fulfillFoundingPurchase, fulfillWorkYouStillCarryPurchase, fulfillSingleVolumePurchase, singleVolumeProduct, missingDeliveryConfig, renderLibraryPage, serveDownload, libraryUrl } from "./delivery.js";

const OFFERING_KEY = "digital_grandpa_the_work_you_still_carry_2026";
const AMOUNT_CENTS = 29_700;
const FOUNDING_OFFER = "porch-light-founding-year-digital";
const FOUNDING_AMOUNT_CENTS = 9_900;
const COMPLETE_BUNDLE_OFFER = "porch-light-complete-digital";
const COMPLETE_BUNDLE_AMOUNT_CENTS = 9_900; // $99 seven-book digital bundle, standing price (Bob, Dec 30 2026), shown as 46% off cover price
const COMPLETE_BUNDLE_PREVIOUS_AMOUNT_CENTS = 17_542; // Earlier bundle price (17542 cents), charged before the $99 standing price; still honored for delivery of payments already made
const COMPLETE_BUNDLE_SKU = "PL-ALL7-DIGITAL";
const COMPLETE_BUNDLE_OFFERING_KEY = "digital_grandpa_porch_light_complete_digital_2027";
const COMPLETE_BUNDLE_PURCHASE_TAG = "porch-light-complete-purchase";
const COMPLETE_BUNDLE_FAILED_TAG = "failed-authorization";
const SUPPORT_OFFER = "light-kept-traveling-support";
const SUPPORT_DOWNLOADS_URL = "https://digitalgrandpa.org/the-light-kept-traveling.html";
const SUPPORT_OWNER_EMAIL = "admin@beaconmomentum.com";
const SUPPORT_MIN_CENTS = 100;
const SUPPORT_MAX_CENTS = 50_000;
const SUPPORT_SUGGESTED_CENTS = [500, 1_000, 2_500];
const FOUNDING_SKU = "PL-ALL6-DIGITAL-FY2026";
const FOUNDING_PURCHASE_TAG = "porch-light-founding-year-purchase";
const FOUNDING_FAILED_TAG = "failed-authorization";
const LIBRARY_PURCHASE_TAG = "work-you-still-carry-purchase";
const LIBRARY_FAILED_TAG = "failed-authorization";
const FOUNDING_WINDOW_START = "2026-11-30T00:00:00";
const FOUNDING_WINDOW_END = "2026-12-31T23:59:59";
const FOUNDING_TIME_ZONE = "America/New_York";
const CURRENCY = "usd";
const MAX_CLOCK_SKEW_SECONDS = 300;
const VOL7_OFFER = "wysc-vol7-digital";
const VOL7_AMOUNT_CENTS = 2_995; // $29.95, Bob approved Dec 7 2026 9:21 PM ET (was 4_900)
const VOL7_SKU = "PL7-WYSC-DIGITAL";
const VOL7_OFFERING_KEY = "digital_grandpa_vol7_digital_2026";
const VOL7_STRIPE_PRODUCT = "prod_Vldg6QI3TGsHvC";
const VOL7_STRIPE_PRICE = "price_1UkE4VE69P40ey9pVxQDlu7c"; // $29.95 (the $49 price was price_1Uk6OwE69P40ey9petA2T1jI)
const VOL7_PURCHASE_TAG = "porch-light-vol7-purchase";
const VOL7_FAILED_TAG = "failed-authorization";
// Volumes 1-6 sold one at a time, digital only (EPUB, reader PDF, narration MP3 zip). Bob approved Dec 7 2026 10:02 PM ET.
const SINGLE_FAILED_TAG = "failed-authorization";
const SINGLE_VOLUMES = Object.freeze([
  { volume: 1, title: "The Storm Navigator’s Guide", amount: 2_995, product: "prod_VlmIAVIT39eCRr", price: "price_1UkEjlE69P40ey9ppIgj7VaH" },
  { volume: 2, title: "Turn the Page", amount: 2_495, product: "prod_VlmI1so7QVPWXD", price: "price_1UkEjrE69P40ey9pM4nooXf4" },
  { volume: 3, title: "It’s the Little Things", amount: 2_495, product: "prod_VlmI6ATSqP8a3S", price: "price_1UkEjuE69P40ey9p6jJfIHrv" },
  { volume: 4, title: "Decisive Action", amount: 2_495, product: "prod_VlmI4IokqzZC3e", price: "price_1UkEjyE69P40ey9pDNgLWRWa" },
  { volume: 5, title: "Digital Focus", amount: 2_495, product: "prod_VlmIMwAYWUrepH", price: "price_1UkEk1E69P40ey9pDM7FYP1j" },
  { volume: 6, title: "Circle of Influence", amount: 2_495, product: "prod_VlmIu4xlaENTDG", price: "price_1UkEk4E69P40ey9pWaHAvZIx" },
].map((v) => Object.freeze({
  ...v,
  offer: `pl${v.volume}-digital`,
  sku: `PL${v.volume}-DIGITAL`,
  offeringKey: `digital_grandpa_vol${v.volume}_digital_2026`,
  entitlement: singleVolumeProduct(v.volume),
  purchaseTag: `porch-light-vol${v.volume}-purchase`,
  priceLabel: `$${(v.amount / 100).toFixed(2)} USD · one time`,
})));
const SINGLE_BY_OFFER = new Map(SINGLE_VOLUMES.map((v) => [v.offer, v]));
const FOUNDING_RECEIPT_LINE = "Thank you. A link to your private library page is on its way to your email now. All seven books, each as an EPUB and a protected reader PDF, are there right away, along with the large-print edition, reflections workbook and choice cards for The Work You Still Carry; the MP3 narrations for Volumes 1 through 6, in my own voice, are on your library page; and the music links arrive December 23.";

function json(body, status = 200, origin = null) {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "Origin");
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
    headers.set("access-control-allow-headers", "content-type");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function clientOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const allowed = (env.ALLOWED_ORIGINS || "https://digitalgrandpa.org,https://www.digitalgrandpa.org")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return allowed.includes(origin) ? origin : "";
}

function allowClientRequest(request, env) {
  const origin = clientOrigin(request, env);
  return { origin, allowed: Boolean(origin) };
}

function isEmail(value) {
  return typeof value === "string" && value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isUUID(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function missingCheckoutConfig(env) {
  return ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "DG_CHECKOUT_DB"].filter((name) => !env[name]);
}

function missingFoundingCheckoutConfig(env) {
  return ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "DG_CHECKOUT_DB"].filter((name) => !env[name]);
}

function isFoundingOffer(offer) {
  return offer === FOUNDING_OFFER;
}

function isCompleteBundleOffer(offer) {
  return offer === COMPLETE_BUNDLE_OFFER;
}

function isSupportOffer(offer) {
  return offer === SUPPORT_OFFER;
}

function supportAmountCents(value) {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < SUPPORT_MIN_CENTS || value > SUPPORT_MAX_CENTS) return null;
  return value;
}


function isVol7Offer(offer) {
  return offer === VOL7_OFFER;
}

function singleOffer(offer) {
  return SINGLE_BY_OFFER.get(offer) || null;
}

// Kill switch only: Volumes 1-6 are open unless SINGLE_VOLUMES_CHECKOUT is off/false/0/closed.
function singlesCheckoutOpen(env) {
  return !["off", "false", "0", "closed"].includes(String(env.SINGLE_VOLUMES_CHECKOUT || "").trim().toLowerCase());
}

// Kill switch only: the Volume 7 offer is open unless the VOL7_CHECKOUT worker var is set to off/false/0.
function vol7CheckoutOpen(env) {
  return !["off", "false", "0", "closed"].includes(String(env.VOL7_CHECKOUT || "").trim().toLowerCase());
}

function newYorkStamp(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: FOUNDING_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}`;
}

function foundingWindowOpen(env, now = new Date()) {
  void now;
  // The $99 founding-year package has ended. Keep explicit override only for test fixtures.
  return String(env.FOUNDING_YEAR_WINDOW_OVERRIDE || "") === "allow";
}

function parseTags(value) {
  return String(value || "").split(",").map((tag) => tag.trim()).filter(Boolean);
}

function formatTags(tags) {
  return [...new Set(tags)].join(",");
}

function checkoutReady(env) {
  return missingCheckoutConfig(env).length === 0;
}

function workYouStillCarryCheckoutOpen(env) {
  const value = String(env.WORK_YOU_STILL_CARRY_CHECKOUT || "").trim().toLowerCase();
  return value === "on" || value === "allow" || value === "true";
}

function stripeHeaders(env, idempotencyKey = null) {
  const headers = new Headers({
    authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
    "content-type": "application/x-www-form-urlencoded",
  });
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
  return headers;
}

async function stripeRequest(env, path, body, idempotencyKey) {
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method: "POST",
    headers: stripeHeaders(env, idempotencyKey),
    body: body.toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Stripe request failed with ${response.status}: ${payload?.error?.type || "unknown"}`);
  }
  return payload;
}

function fromHex(value) {
  if (!/^[0-9a-f]+$/i.test(value) || value.length % 2 !== 0) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function constantTimeEqual(left, right) {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array) || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

function signatureParts(signature) {
  const values = new Map();
  for (const part of signature.split(",")) {
    const [key, value] = part.trim().split("=");
    if (!key || !value) continue;
    const list = values.get(key) || [];
    list.push(value);
    values.set(key, list);
  }
  return values;
}

async function verifyStripeSignature(rawBody, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  const parts = signatureParts(header);
  const timestamp = Number(parts.get("t")?.[0]);
  const candidates = parts.get("v1") || [];
  if (!Number.isFinite(timestamp) || candidates.length === 0 || Math.abs(nowSeconds - timestamp) > MAX_CLOCK_SKEW_SECONDS) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`)));
  return candidates.some((candidate) => {
    const supplied = fromHex(candidate);
    return supplied ? constantTimeEqual(signature, supplied) : false;
  });
}

async function stripeGet(env, path) {
  const response = await fetch(`https://api.stripe.com/v1${path}`, { method: "GET", headers: stripeHeaders(env) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Stripe request failed with ${response.status}: ${payload?.error?.type || "unknown"}`);
  return payload;
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function createPaymentIntent(request, env) {
  const origin = clientOrigin(request, env);
  if (!origin) return json({ error: "origin_not_allowed" }, 403);

  const input = await parseJson(request);
  const founding = isFoundingOffer(input?.offer);
  const completeBundle = isCompleteBundleOffer(input?.offer);
  const vol7 = isVol7Offer(input?.offer);
  const single = singleOffer(input?.offer);
  const support = isSupportOffer(input?.offer);
  if (input?.offer && !founding && !completeBundle && !support && !vol7 && !single) return json({ error: "unknown_offer" }, 400, origin);
  if (single) {
    if (!singlesCheckoutOpen(env)) return json({ error: "offer_closed" }, 403, origin);
    if (missingFoundingCheckoutConfig(env).length > 0) return json({ error: "checkout_not_ready" }, 503, origin);
  } else if (vol7) {
    if (!vol7CheckoutOpen(env)) return json({ error: "offer_closed" }, 403, origin);
    if (missingFoundingCheckoutConfig(env).length > 0) return json({ error: "checkout_not_ready" }, 503, origin);
  } else if (founding || completeBundle || support) {
    if (missingFoundingCheckoutConfig(env).length > 0) return json({ error: "checkout_not_ready" }, 503, origin);
  } else if (!workYouStillCarryCheckoutOpen(env)) {
    return json({ error: "delivery_not_built" }, 403, origin);
  } else if (!checkoutReady(env)) {
    return json({ error: "checkout_not_ready" }, 503, origin);
  }

  const supportAmount = support ? supportAmountCents(input?.amountCents) : null;
  if (support) {
    const nameTooLong = typeof input?.name === "string" && input.name.trim().length > 128;
    if (!input || !isEmail(input.email) || !isUUID(input.checkoutAttemptId) || supportAmount === null || nameTooLong) {
      return json({ error: supportAmount === null && input && isEmail(input.email) ? "invalid_amount" : "invalid_checkout_request" }, 400, origin);
    }
  } else if (!input || !isEmail(input.email) || typeof input.name !== "string" || input.name.trim().length < 1 || input.name.trim().length > 128 || input.policyAccepted !== true || !isUUID(input.checkoutAttemptId)) {
    return json({ error: "invalid_checkout_request" }, 400, origin);
  }
  if (founding && !foundingWindowOpen(env)) return json({ error: "offer_window_closed" }, 403, origin);

  const existing = await env.DG_CHECKOUT_DB.prepare("SELECT payment_intent_id, status FROM checkout_attempts WHERE checkout_attempt_id = ?").bind(input.checkoutAttemptId).first();
  if (existing?.payment_intent_id) return json({ error: "checkout_attempt_already_started" }, 409, origin);

  const email = input.email.trim().toLowerCase();
  const name = support
    ? (typeof input.name === "string" && input.name.trim() ? input.name.trim() : "Supporter")
    : input.name.trim();
  if (vol7) {
    // A founding-year buyer already has Volume 7 in their library; don't take a second payment for it.
    const included = await env.DG_CHECKOUT_DB.prepare(
      "SELECT 1 AS hit FROM founding_year_entitlements WHERE email = ? AND product = 'founding-year' LIMIT 1",
    ).bind(email).first();
    if (included) return json({ error: "already_included" }, 409, origin);
  }
  if (single) {
    // A founding-year buyer already has Volumes 1-6, and a buyer who already owns this volume has it; don't take a second payment.
    const included = await env.DG_CHECKOUT_DB.prepare(
      "SELECT 1 AS hit FROM founding_year_entitlements WHERE email = ? AND product IN ('founding-year', ?) LIMIT 1",
    ).bind(email, single.entitlement).first();
    if (included) return json({ error: "already_included" }, 409, origin);
  }
  const amount = support ? supportAmount : single ? single.amount : vol7 ? VOL7_AMOUNT_CENTS : completeBundle ? COMPLETE_BUNDLE_AMOUNT_CENTS : founding ? FOUNDING_AMOUNT_CENTS : AMOUNT_CENTS;
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO checkout_attempts (checkout_attempt_id, email, name, policy_accepted, status) VALUES (?, ?, ?, ?, 'created') ON CONFLICT(checkout_attempt_id) DO NOTHING",
  ).bind(input.checkoutAttemptId, email, name, support ? 0 : 1).run();

  const form = new URLSearchParams({
    amount: String(amount),
    currency: CURRENCY,
    receipt_email: email,
    description: support
      ? "Digital Grandpa — Support the music (The Light Kept Traveling). Not tax-deductible."
      : single
      ? `Digital Grandpa — ${single.title} (Volume ${single.volume}, digital)`
      : vol7
      ? "Digital Grandpa — The Work You Still Carry (Volume 7, digital)"
      : completeBundle
        ? "Digital Grandpa — The Porch Light Library (All 7 books, digital bundle)"
        : founding
        ? "Digital Grandpa — Porch Light Library founding-year digital package"
        : "Digital Grandpa — The Work You Still Carry Reader & Listening Library",
    "automatic_payment_methods[enabled]": "true",
    "metadata[offering]": support ? SUPPORT_OFFER : single ? single.offeringKey : vol7 ? VOL7_OFFERING_KEY : completeBundle ? COMPLETE_BUNDLE_OFFERING_KEY : founding ? FOUNDING_OFFER : OFFERING_KEY,
    "metadata[amount]": String(amount),
    "metadata[checkout_attempt_id]": input.checkoutAttemptId,
    "metadata[checkout_mode]": env.CHECKOUT_MODE || "test",
  });
  form.set("metadata[email]", email);
  form.set("metadata[name]", name);
  if (founding) {
    form.set("metadata[offer]", FOUNDING_OFFER);
    form.set("metadata[sku]", FOUNDING_SKU);
  }
  if (completeBundle) {
    form.set("metadata[offer]", COMPLETE_BUNDLE_OFFER);
    form.set("metadata[sku]", COMPLETE_BUNDLE_SKU);
  }
  if (vol7) {
    form.set("metadata[offer]", VOL7_OFFER);
    form.set("metadata[sku]", VOL7_SKU);
    form.set("metadata[stripe_product]", VOL7_STRIPE_PRODUCT);
    form.set("metadata[stripe_price]", VOL7_STRIPE_PRICE);
  }
  if (support) {
    form.set("metadata[offer]", SUPPORT_OFFER);
    form.set("metadata[email]", email);
    form.set("metadata[name]", name);
  }
  if (single) {
    form.set("metadata[offer]", single.offer);
    form.set("metadata[sku]", single.sku);
    form.set("metadata[volume]", String(single.volume));
    form.set("metadata[stripe_product]", single.product);
    form.set("metadata[stripe_price]", single.price);
  }

  try {
    const paymentIntent = await stripeRequest(env, "/payment_intents", form, `${support ? "dg-support" : single ? `dg-v${single.volume}` : vol7 ? "dg-v7" : completeBundle ? "dg-all7" : founding ? "dg-fy" : "dg"}-${env.CHECKOUT_MODE || "test"}-${input.checkoutAttemptId}`);
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE checkout_attempts SET payment_intent_id = ?, status = 'payment_intent_created', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ?",
    ).bind(paymentIntent.id, input.checkoutAttemptId).run();
    return json({ clientSecret: paymentIntent.client_secret, amount, currency: CURRENCY, offer: support ? SUPPORT_OFFER : single ? single.offer : vol7 ? VOL7_OFFER : completeBundle ? COMPLETE_BUNDLE_OFFER : founding ? FOUNDING_OFFER : OFFERING_KEY }, 200, origin);
  } catch (error) {
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE checkout_attempts SET status = 'payment_intent_failed', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ?",
    ).bind(input.checkoutAttemptId).run();
    console.error("Digital Grandpa payment-intent creation failed", { reason: error instanceof Error ? error.message : "unknown" });
    return json({ error: "payment_setup_failed" }, 502, origin);
  }
}

async function ensureCheckoutContactsTable(env) {
  await env.DG_CHECKOUT_DB.prepare(
    "CREATE TABLE IF NOT EXISTS checkout_contacts (email TEXT PRIMARY KEY, name TEXT NOT NULL, tags TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  ).run();
}

async function upsertCheckoutContact(env, email, name, addTags) {
  await ensureCheckoutContactsTable(env);
  const normalized = email.trim().toLowerCase();
  const existing = await env.DG_CHECKOUT_DB.prepare("SELECT tags FROM checkout_contacts WHERE email = ?").bind(normalized).first();
  const tags = new Set(parseTags(existing?.tags));
  for (const tag of addTags) tags.add(tag);
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO checkout_contacts (email, name, tags) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, tags = excluded.tags, updated_at = CURRENT_TIMESTAMP",
  ).bind(normalized, name.trim() || "Reader", formatTags(tags)).run();
  return formatTags(tags);
}

function libraryPaymentMatches(paymentIntent, env) {
  return Boolean(paymentIntent)
    && paymentIntent.metadata?.offering === OFFERING_KEY
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && paymentIntent.amount === AMOUNT_CENTS
    && paymentIntent.currency === CURRENCY;
}

async function workYouStillCarrySucceeded(env, event, paymentIntent) {
  if (!libraryPaymentMatches(paymentIntent, env) || paymentIntent.status !== "succeeded") return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  try {
    const attempt = paymentIntent.metadata?.checkout_attempt_id
      ? await env.DG_CHECKOUT_DB.prepare(
          "SELECT checkout_attempt_id, email, name, policy_accepted, status FROM checkout_attempts WHERE checkout_attempt_id = ? AND payment_intent_id = ?",
        ).bind(paymentIntent.metadata.checkout_attempt_id, paymentIntent.id).first()
      : null;
    if (!attempt || attempt.policy_accepted !== 1) throw new Error("No approved checkout attempt matched payment event");

    await upsertCheckoutContact(env, attempt.email, attempt.name, [LIBRARY_PURCHASE_TAG]);
    if (missingDeliveryConfig(env).length > 0) throw new Error("delivery_not_configured");
    await fulfillWorkYouStillCarryPurchase(env, { event, paymentIntent, email: attempt.email, name: attempt.name });
    await env.DG_CHECKOUT_DB.batch([
      env.DG_CHECKOUT_DB.prepare("UPDATE checkout_attempts SET status = 'fulfilled', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ?")
        .bind(attempt.checkout_attempt_id),
      env.DG_CHECKOUT_DB.prepare("UPDATE stripe_events SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE event_id = ?").bind(event.id),
    ]);
    console.log("Digital Grandpa $297 purchase recorded without HighLevel", { paymentIntent: paymentIntent.id });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 500) : "unknown fulfillment error";
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE stripe_events SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?",
    ).bind(reason, event.id).run();
    console.error("Digital Grandpa fulfillment failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

async function workYouStillCarryFailed(env, event, paymentIntent) {
  if (!libraryPaymentMatches(paymentIntent, env)) return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  try {
    let email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
    let name = String(paymentIntent.metadata?.name || "Reader").trim();
    if (!isEmail(email) && paymentIntent.id) {
      const attempt = await env.DG_CHECKOUT_DB.prepare("SELECT email, name FROM checkout_attempts WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
      if (attempt) {
        email = String(attempt.email || "").trim().toLowerCase();
        name = String(attempt.name || name).trim();
      }
    }
    if (!isEmail(email)) {
      await env.DG_CHECKOUT_DB.prepare(
        "UPDATE stripe_events SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?",
      ).bind("Failed $297 payment was missing an email", event.id).run();
      console.error("Digital Grandpa failed payment had no email", { eventId: event.id });
      return json({ received: false }, 500);
    }
    await upsertCheckoutContact(env, email, name, [LIBRARY_FAILED_TAG]);
    await env.DG_CHECKOUT_DB.prepare("UPDATE stripe_events SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE event_id = ?").bind(event.id).run();
    console.log("Digital Grandpa $297 failed authorization recorded", { email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 500) : "unknown failure record error";
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE stripe_events SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?",
    ).bind(reason, event.id).run();
    console.error("Digital Grandpa failed-authorization record failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

async function claimEvent(env, eventId) {
  const inserted = await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO stripe_events (event_id, status) VALUES (?, 'processing') ON CONFLICT(event_id) DO NOTHING",
  ).bind(eventId).run();
  if ((inserted.meta?.changes || 0) === 1) return "claimed";

  const existing = await env.DG_CHECKOUT_DB.prepare("SELECT status FROM stripe_events WHERE event_id = ?").bind(eventId).first();
  if (existing?.status === "completed") return "completed";
  if (existing?.status === "failed") {
    const reclaimed = await env.DG_CHECKOUT_DB.prepare(
      "UPDATE stripe_events SET status = 'processing', last_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE event_id = ? AND status = 'failed'",
    ).bind(eventId).run();
    return (reclaimed.meta?.changes || 0) === 1 ? "claimed" : "processing";
  }
  return "processing";
}

async function upsertFoundingContact(env, email, name, addTags) {
  const normalized = email.trim().toLowerCase();
  const existing = await env.DG_CHECKOUT_DB.prepare("SELECT tags FROM founding_year_contacts WHERE email = ?").bind(normalized).first();
  const tags = new Set(parseTags(existing?.tags));
  for (const tag of addTags) tags.add(tag);
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_contacts (email, name, tags) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, tags = excluded.tags, updated_at = CURRENT_TIMESTAMP",
  ).bind(normalized, name.trim() || "Reader", formatTags(tags)).run();
  return formatTags(tags);
}

function foundingReceiptText(name) {
  return [
    `${name},`,
    "",
    FOUNDING_RECEIPT_LINE,
    "",
    "Payment was processed by Stripe. Beacon Momentum does not hold your payment and does not receive or store card numbers.",
    "",
    "Publisher: Beacon Momentum LLC, Sheridan, Wyoming.",
    "",
    "— Bob Burr, Digital Grandpa",
  ].join("\n");
}

async function sendFoundingReceipt(env, email, name) {
  if (!env.SENDGRID_API_KEY || !env.SENDGRID_FROM) {
    console.log("Founding-year receipt recorded without SendGrid", { email });
    return "skipped";
  }
  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: { authorization: `Bearer ${env.SENDGRID_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      personalizations: [{ to: [{ email }] }],
      from: { email: env.SENDGRID_FROM, name: "Digital Grandpa" },
      reply_to: { email: "support@beaconmomentum.com" },
      subject: "Your Porch Light Library founding-year package",
      content: [{ type: "text/plain", value: foundingReceiptText(name) }],
    }),
  });
  if (!response.ok) throw new Error(`SendGrid request failed with ${response.status}`);
  return "sent";
}

function foundingPaymentMatches(paymentIntent, env) {
  return Boolean(paymentIntent)
    && paymentIntent.metadata?.offer === FOUNDING_OFFER
    && paymentIntent.metadata?.sku === FOUNDING_SKU
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && paymentIntent.amount === FOUNDING_AMOUNT_CENTS
    && paymentIntent.currency === CURRENCY;
}

function completeBundlePaymentMatches(paymentIntent, env) {
  return Boolean(paymentIntent)
    && paymentIntent.metadata?.offer === COMPLETE_BUNDLE_OFFER
    && paymentIntent.metadata?.sku === COMPLETE_BUNDLE_SKU
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && (paymentIntent.amount === COMPLETE_BUNDLE_AMOUNT_CENTS || paymentIntent.amount === COMPLETE_BUNDLE_PREVIOUS_AMOUNT_CENTS)
    && paymentIntent.currency === CURRENCY;
}

async function completeBundleSucceeded(env, event, paymentIntent) {
  if (!completeBundlePaymentMatches(paymentIntent, env) || paymentIntent.status !== "succeeded") return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", "Complete bundle payment was missing an email");
    return json({ received: false }, 500);
  }
  try {
    await upsertFoundingContact(env, email, name, [COMPLETE_BUNDLE_PURCHASE_TAG]);
    const missing = missingDeliveryConfig(env);
    if (missing.length > 0) throw new Error(`Complete bundle delivery not configured: ${missing.join(", ")}`);
    const delivery = await fulfillFoundingPurchase(env, { event, paymentIntent, email, name });
    if (paymentIntent.metadata?.checkout_attempt_id) {
      await env.DG_CHECKOUT_DB.prepare("UPDATE checkout_attempts SET status = 'fulfilled', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ? AND payment_intent_id = ?")
        .bind(paymentIntent.metadata.checkout_attempt_id, paymentIntent.id).run();
    }
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Complete 7-book bundle delivered", { paymentIntent: paymentIntent.id, email: delivery.email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown complete bundle fulfillment error";
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Complete bundle fulfillment failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

async function completeBundleFailed(env, event, paymentIntent) {
  if (!completeBundlePaymentMatches(paymentIntent, env)) return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  let email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  let name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email) && paymentIntent.id) {
    const attempt = await env.DG_CHECKOUT_DB.prepare("SELECT email, name FROM checkout_attempts WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
    if (attempt) {
      email = String(attempt.email || "").trim().toLowerCase();
      name = String(attempt.name || name).trim();
    }
  }
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", "Failed complete bundle payment was missing an email");
    return json({ received: false }, 500);
  }
  try {
    await upsertFoundingContact(env, email, name, [COMPLETE_BUNDLE_FAILED_TAG]);
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Complete bundle failed authorization recorded", { email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown complete bundle failure record error";
    await finishFoundingEvent(env, event.id, "failed", reason);
    return json({ received: false }, 500);
  }
}


async function finishFoundingEvent(env, eventId, status, lastError = null) {
  if (status === "completed") {
    await env.DG_CHECKOUT_DB.prepare("UPDATE stripe_events SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE event_id = ?").bind(eventId).run();
    return;
  }
  await env.DG_CHECKOUT_DB.prepare(
    "UPDATE stripe_events SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?",
  ).bind(String(lastError || "unknown").slice(0, 500), eventId).run();
}

async function foundingYearSucceeded(env, event, paymentIntent) {
  if (!foundingPaymentMatches(paymentIntent, env) || paymentIntent.status !== "succeeded") return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", "Founding-year payment was missing an email");
    return json({ received: false }, 500);
  }

  try {
    await upsertFoundingContact(env, email, name, [FOUNDING_PURCHASE_TAG]);
    const missing = missingDeliveryConfig(env);
    if (missing.length > 0) throw new Error(`Founding-year delivery not configured: ${missing.join(", ")}`);
    const delivery = await fulfillFoundingPurchase(env, { event, paymentIntent, email, name });
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Founding-year purchase delivered", { paymentIntent: paymentIntent.id, email: delivery.email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown founding-year fulfillment error";
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Founding-year fulfillment failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

async function foundingYearFailed(env, event, paymentIntent) {
  if (!foundingPaymentMatches(paymentIntent, env)) return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", "Failed founding-year payment was missing an email");
    console.error("Founding-year failed payment had no email", { eventId: event.id });
    return json({ received: false }, 500);
  }

  try {
    await upsertFoundingContact(env, email, name, [FOUNDING_FAILED_TAG]);
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Founding-year failed authorization recorded", { email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown founding-year failure record error";
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Founding-year failed-authorization record failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}


function vol7PaymentMatches(paymentIntent, env) {
  return Boolean(paymentIntent)
    && paymentIntent.metadata?.offer === VOL7_OFFER
    && paymentIntent.metadata?.sku === VOL7_SKU
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && paymentIntent.amount === VOL7_AMOUNT_CENTS
    && paymentIntent.currency === CURRENCY;
}

// Volume 7 standalone ($29.95). A mismatching amount or metadata is ignored, never fulfilled.
async function vol7Succeeded(env, event, paymentIntent) {
  if (!vol7PaymentMatches(paymentIntent, env) || paymentIntent.status !== "succeeded") return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", "Volume 7 payment was missing an email");
    return json({ received: false }, 500);
  }
  try {
    await upsertFoundingContact(env, email, name, [VOL7_PURCHASE_TAG]);
    const missing = missingDeliveryConfig(env);
    if (missing.length > 0) throw new Error(`Volume 7 delivery not configured: ${missing.join(", ")}`);
    const delivery = await fulfillWorkYouStillCarryPurchase(env, { event, paymentIntent, email, name });
    if (paymentIntent.metadata?.checkout_attempt_id) {
      await env.DG_CHECKOUT_DB.prepare("UPDATE checkout_attempts SET status = 'fulfilled', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ? AND payment_intent_id = ?")
        .bind(paymentIntent.metadata.checkout_attempt_id, paymentIntent.id).run();
    }
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Volume 7 purchase delivered", { paymentIntent: paymentIntent.id, email: delivery.email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown Volume 7 fulfillment error";
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Volume 7 fulfillment failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

// A declined or failed Volume 7 payment saves the contact tagged failed-authorization. It is never tagged as a purchase.
async function vol7Failed(env, event, paymentIntent) {
  if (!vol7PaymentMatches(paymentIntent, env)) return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  let email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  let name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email) && paymentIntent.id) {
    const attempt = await env.DG_CHECKOUT_DB.prepare("SELECT email, name FROM checkout_attempts WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
    if (attempt) {
      email = String(attempt.email || "").trim().toLowerCase();
      name = String(attempt.name || name).trim();
    }
  }
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", "Failed Volume 7 payment was missing an email");
    console.error("Volume 7 failed payment had no email", { eventId: event.id });
    return json({ received: false }, 500);
  }
  try {
    await upsertFoundingContact(env, email, name, [VOL7_FAILED_TAG]);
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Volume 7 failed authorization recorded", { email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown Volume 7 failure record error";
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Volume 7 failed-authorization record failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

function singlePaymentMatches(paymentIntent, env) {
  const single = singleOffer(paymentIntent?.metadata?.offer);
  return Boolean(paymentIntent && single)
    && paymentIntent.metadata?.sku === single.sku
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && paymentIntent.amount === single.amount
    && paymentIntent.currency === CURRENCY;
}

// Volumes 1-6 one at a time. Only the signed webhook fulfils; a mismatching amount or metadata is ignored, never fulfilled.
async function singleSucceeded(env, event, paymentIntent) {
  if (!singlePaymentMatches(paymentIntent, env) || paymentIntent.status !== "succeeded") return json({ received: true });
  const single = singleOffer(paymentIntent.metadata.offer);
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", `Volume ${single.volume} payment was missing an email`);
    return json({ received: false }, 500);
  }
  try {
    await upsertFoundingContact(env, email, name, [single.purchaseTag]);
    const missing = missingDeliveryConfig(env);
    if (missing.length > 0) throw new Error(`Volume ${single.volume} delivery not configured: ${missing.join(", ")}`);
    const delivery = await fulfillSingleVolumePurchase(env, { event, paymentIntent, email, name, volume: single.volume });
    if (paymentIntent.metadata?.checkout_attempt_id) {
      await env.DG_CHECKOUT_DB.prepare("UPDATE checkout_attempts SET status = 'fulfilled', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ? AND payment_intent_id = ?")
        .bind(paymentIntent.metadata.checkout_attempt_id, paymentIntent.id).run();
    }
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Single volume purchase delivered", { volume: single.volume, paymentIntent: paymentIntent.id, email: delivery.email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : `unknown Volume ${single.volume} fulfillment error`;
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Single volume fulfillment failed", { volume: single.volume, eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

// A declined or failed Volume 1-6 payment saves the contact tagged failed-authorization. It is never tagged as a purchase.
async function singleFailed(env, event, paymentIntent) {
  if (!singlePaymentMatches(paymentIntent, env)) return json({ received: true });
  const single = singleOffer(paymentIntent.metadata.offer);
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  let email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  let name = String(paymentIntent.metadata?.name || "Reader").trim();
  if (!isEmail(email) && paymentIntent.id) {
    const attempt = await env.DG_CHECKOUT_DB.prepare("SELECT email, name FROM checkout_attempts WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
    if (attempt) {
      email = String(attempt.email || "").trim().toLowerCase();
      name = String(attempt.name || name).trim();
    }
  }
  if (!isEmail(email)) {
    await finishFoundingEvent(env, event.id, "failed", `Failed Volume ${single.volume} payment was missing an email`);
    return json({ received: false }, 500);
  }
  try {
    await upsertFoundingContact(env, email, name, [SINGLE_FAILED_TAG]);
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Single volume failed authorization recorded", { volume: single.volume, email });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : `unknown Volume ${single.volume} failure record error`;
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Single volume failed-authorization record failed", { volume: single.volume, eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

function supportDollars(cents) {
  return `$${(Number(cents) / 100).toFixed(2)}`;
}

function supportWhenLabel(unixSeconds) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(Number(unixSeconds) * 1000));
}

function supportGreeting(name) {
  const trimmed = String(name || "").trim();
  if (!trimmed || trimmed.toLowerCase() === "supporter") return "Hello,";
  return `${trimmed},`;
}

function supportThankYouText({ name, amountCents, whenLabel }) {
  return [
    supportGreeting(name),
    "",
    `Thank you. I received your ${supportDollars(amountCents)} for The Light Kept Traveling on ${whenLabel}.`,
    "",
    "The songs stay free either way. You can listen and download them here:",
    SUPPORT_DOWNLOADS_URL,
    "",
    "This is support for the music, not a donation, and it is not tax-deductible.",
    "",
    "— Bob Burr, Digital Grandpa",
  ].join("\n");
}

function supportOwnerText({ email, amountCents, whenLabel, paymentIntentId }) {
  return [
    "A support payment came in for The Light Kept Traveling.",
    "",
    `Amount: ${supportDollars(amountCents)}`,
    `From: ${email}`,
    `When: ${whenLabel}`,
    `Stripe payment: ${paymentIntentId}`,
    "",
    "No library access was granted. This is not tax-deductible.",
  ].join("\n");
}

function supportOwnerEmail(env) {
  const configured = String(env.SUPPORT_OWNER_EMAIL || SUPPORT_OWNER_EMAIL).trim().toLowerCase();
  return isEmail(configured) ? configured : SUPPORT_OWNER_EMAIL;
}

async function claimSupportNotice(env, paymentIntentId, column) {
  const sql = column === "owner_notice"
    ? "UPDATE music_support_payments SET owner_notice = 'pending' WHERE payment_intent_id = ? AND owner_notice IS NULL"
    : "UPDATE music_support_payments SET supporter_notice = 'pending' WHERE payment_intent_id = ? AND supporter_notice IS NULL";
  const result = await env.DG_CHECKOUT_DB.prepare(sql).bind(paymentIntentId).run();
  return (result.meta?.changes || 0) === 1;
}

async function setSupportNotice(env, paymentIntentId, column, value) {
  const sql = column === "owner_notice"
    ? "UPDATE music_support_payments SET owner_notice = ? WHERE payment_intent_id = ?"
    : "UPDATE music_support_payments SET supporter_notice = ? WHERE payment_intent_id = ?";
  await env.DG_CHECKOUT_DB.prepare(sql).bind(value, paymentIntentId).run();
}

async function sendSupportMail(env, { to, subject, text }) {
  if (!env.SENDGRID_API_KEY || !env.SENDGRID_FROM) return "skipped";
  const body = {
    personalizations: [{ to: [{ email: to }] }],
    from: { email: env.SENDGRID_FROM, name: "Digital Grandpa" },
    reply_to: { email: "support@beaconmomentum.com" },
    subject,
    content: [{ type: "text/plain", value: text }],
    tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
  };
  if (String(env.SENDGRID_SANDBOX || "") === "1") body.mail_settings = { sandbox_mode: { enable: true } };
  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: { authorization: `Bearer ${env.SENDGRID_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`SendGrid request failed with ${response.status}`);
  return String(env.SENDGRID_SANDBOX || "") === "1" ? "sandbox" : "sent";
}

async function sendOneSupportNotice(env, paymentIntentId, column, message) {
  if (!(await claimSupportNotice(env, paymentIntentId, column))) return "already";
  try {
    const status = await sendSupportMail(env, message);
    if (status === "skipped") {
      await setSupportNotice(env, paymentIntentId, column, null);
      return status;
    }
    await setSupportNotice(env, paymentIntentId, column, "sent");
    return status;
  } catch (error) {
    await setSupportNotice(env, paymentIntentId, column, null);
    throw error;
  }
}

async function sendSupportNotices(env, paymentIntent) {
  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const whenLabel = supportWhenLabel(paymentIntent.created || Math.floor(Date.now() / 1000));
  const amountCents = paymentIntent.amount;
  const supporter = await sendOneSupportNotice(env, paymentIntent.id, "supporter_notice", {
    to: email,
    subject: "Thank you for supporting the music",
    text: supportThankYouText({ name: paymentIntent.metadata?.name, amountCents, whenLabel }),
  });
  const owner = await sendOneSupportNotice(env, paymentIntent.id, "owner_notice", {
    to: supportOwnerEmail(env),
    subject: `Support payment received: ${supportDollars(amountCents)}`,
    text: supportOwnerText({ email, amountCents, whenLabel, paymentIntentId: paymentIntent.id }),
  });
  return { supporter, owner };
}

function supportPaymentMatches(paymentIntent, env) {
  const amount = Number(paymentIntent?.amount);
  const recorded = Number(paymentIntent?.metadata?.amount);
  return Boolean(paymentIntent)
    && paymentIntent.metadata?.offer === SUPPORT_OFFER
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && paymentIntent.currency === CURRENCY
    && Number.isInteger(amount)
    && amount === recorded
    && amount >= SUPPORT_MIN_CENTS
    && amount <= SUPPORT_MAX_CENTS;
}

async function supportSucceeded(env, event, paymentIntent) {
  if (!supportPaymentMatches(paymentIntent, env) || paymentIntent.status !== "succeeded") return json({ received: true });
  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") {
    try {
      await sendSupportNotices(env, paymentIntent);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "support notice failed";
      console.error("Music support notice failed", { eventId: event.id, reason });
      return json({ received: false }, 500);
    }
    return json({ received: true, duplicate: true });
  }
  if (eventClaim === "processing") return json({ received: false }, 409);

  const email = String(paymentIntent.metadata?.email || "").trim().toLowerCase();
  const attemptId = String(paymentIntent.metadata?.checkout_attempt_id || "");
  if (!isEmail(email) || !isUUID(attemptId)) {
    await finishFoundingEvent(env, event.id, "failed", "Support payment was missing an email");
    return json({ received: false }, 500);
  }

  try {
    await env.DG_CHECKOUT_DB.prepare(
      "INSERT INTO music_support_payments (payment_intent_id, checkout_attempt_id, email, amount, currency) VALUES (?, ?, ?, ?, ?) ON CONFLICT(payment_intent_id) DO NOTHING",
    ).bind(paymentIntent.id, attemptId, email, paymentIntent.amount, CURRENCY).run();
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE checkout_attempts SET status = 'fulfilled', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ? AND payment_intent_id = ?",
    ).bind(attemptId, paymentIntent.id).run();
    const notices = await sendSupportNotices(env, paymentIntent);
    await finishFoundingEvent(env, event.id, "completed");
    console.log("Music support payment recorded", { paymentIntent: paymentIntent.id, amount: paymentIntent.amount, notices });
    return json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "support record failed";
    await finishFoundingEvent(env, event.id, "failed", reason);
    console.error("Music support record failed", { eventId: event.id, reason });
    return json({ received: false }, 500);
  }
}

// Thank-you page lookup. The browser proves it owns the PaymentIntent with its client secret
// (Stripe adds payment_intent and payment_intent_client_secret to the return URL). Access still
// comes only from the signed webhook: until it has run, this answers { ready: false }.
async function libraryLink(request, env) {
  const origin = clientOrigin(request, env);
  if (!origin) return json({ error: "origin_not_allowed" }, 403);
  const params = new URL(request.url).searchParams;
  const paymentIntentId = params.get("payment_intent") || "";
  const clientSecret = params.get("client_secret") || "";
  if (!/^pi_[A-Za-z0-9]{8,64}$/.test(paymentIntentId) || !clientSecret.startsWith(`${paymentIntentId}_secret_`)) {
    return json({ error: "invalid_request" }, 400, origin);
  }
  let paymentIntent;
  try {
    paymentIntent = await stripeGet(env, `/payment_intents/${paymentIntentId}`);
  } catch {
    return json({ error: "lookup_failed" }, 502, origin);
  }
  if (!(foundingPaymentMatches(paymentIntent, env) || completeBundlePaymentMatches(paymentIntent, env) || vol7PaymentMatches(paymentIntent, env) || singlePaymentMatches(paymentIntent, env) || libraryPaymentMatches(paymentIntent, env)) || paymentIntent.client_secret !== clientSecret) return json({ error: "not_found" }, 404, origin);
  if (paymentIntent.status === "processing") return json({ ready: false, status: "processing" }, 200, origin);
  if (paymentIntent.status !== "succeeded") return json({ ready: false, status: "not_paid" }, 200, origin);
  const row = await env.DG_CHECKOUT_DB.prepare(
    "SELECT l.token FROM founding_year_entitlements e JOIN founding_year_libraries l ON l.email = e.email WHERE e.payment_intent_id = ? AND l.revoked = 0",
  ).bind(paymentIntentId).first();
  if (!row?.token) return json({ ready: false, status: "delivering" }, 200, origin);
  return json({ ready: true, url: libraryUrl(env, row.token) }, 200, origin);
}

async function supportStatus(request, env) {
  const origin = clientOrigin(request, env);
  if (!origin) return json({ error: "origin_not_allowed" }, 403);
  const params = new URL(request.url).searchParams;
  const paymentIntentId = params.get("payment_intent") || "";
  const clientSecret = params.get("client_secret") || "";
  if (!/^pi_[A-Za-z0-9]{8,64}$/.test(paymentIntentId) || !clientSecret.startsWith(`${paymentIntentId}_secret_`)) {
    return json({ error: "invalid_request" }, 400, origin);
  }
  let paymentIntent;
  try {
    paymentIntent = await stripeGet(env, `/payment_intents/${paymentIntentId}`);
  } catch {
    return json({ error: "lookup_failed" }, 502, origin);
  }
  if (paymentIntent.client_secret !== clientSecret || paymentIntent.metadata?.offer !== SUPPORT_OFFER) {
    return json({ error: "not_found" }, 404, origin);
  }
  if (paymentIntent.status !== "succeeded") return json({ ready: false, status: paymentIntent.status || "processing" }, 200, origin);
  const row = await env.DG_CHECKOUT_DB.prepare("SELECT amount FROM music_support_payments WHERE payment_intent_id = ?").bind(paymentIntentId).first();
  if (!row) return json({ ready: false, status: "confirming" }, 200, origin);
  return json({ ready: true, amount: row.amount, currency: CURRENCY }, 200, origin);
}

async function webhook(request, env) {
  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");
  const valid = await verifyStripeSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ received: false }, 400);
  }
  if (!valid) {
    // Temporary, operator-only delivery check: accepted ONLY while the E2E_WEBHOOK_SECRET secret exists,
    // only for livemode:false founding-year events flagged delivery_sandbox=1 (SendGrid sandbox: nothing is delivered).
    const e2e = env.E2E_WEBHOOK_SECRET
      && await verifyStripeSignature(rawBody, signature, env.E2E_WEBHOOK_SECRET)
      && event?.livemode === false
      && event?.data?.object?.livemode === false
      && event?.data?.object?.metadata?.delivery_sandbox === "1"
      && event?.data?.object?.metadata?.offer === FOUNDING_OFFER;
    if (!e2e) return json({ received: false }, 400);
  }
  const paymentIntent = event.data?.object;
  if (paymentIntent?.metadata?.offer === SUPPORT_OFFER) {
    if (event.type === "payment_intent.succeeded") return supportSucceeded(env, event, paymentIntent);
    return json({ received: true });
  }
  if (paymentIntent?.metadata?.offer === FOUNDING_OFFER) {
    if (event.type === "payment_intent.succeeded") return foundingYearSucceeded(env, event, paymentIntent);
    if (event.type === "payment_intent.payment_failed") return foundingYearFailed(env, event, paymentIntent);
    return json({ received: true });
  }
  if (paymentIntent?.metadata?.offer === COMPLETE_BUNDLE_OFFER) {
    if (event.type === "payment_intent.succeeded") return completeBundleSucceeded(env, event, paymentIntent);
    if (event.type === "payment_intent.payment_failed") return completeBundleFailed(env, event, paymentIntent);
    return json({ received: true });
  }
  if (paymentIntent?.metadata?.offer === VOL7_OFFER) {
    if (event.type === "payment_intent.succeeded") return vol7Succeeded(env, event, paymentIntent);
    if (event.type === "payment_intent.payment_failed") return vol7Failed(env, event, paymentIntent);
    return json({ received: true });
  }
  if (singleOffer(paymentIntent?.metadata?.offer)) {
    if (event.type === "payment_intent.succeeded") return singleSucceeded(env, event, paymentIntent);
    if (event.type === "payment_intent.payment_failed") return singleFailed(env, event, paymentIntent);
    return json({ received: true });
  }
  if (event.type === "payment_intent.succeeded") return workYouStillCarrySucceeded(env, event, paymentIntent);
  if (event.type === "payment_intent.payment_failed") return workYouStillCarryFailed(env, event, paymentIntent);
  return json({ received: true });
}


// <token> or <token>/files/<fileKey>
function libraryRoute(env, request, rest) {
  const [token, section, fileKey, extra] = rest.split("/");
  if (section === undefined || (section === "" && fileKey === undefined)) return renderLibraryPage(env, token || "");
  if (section === "files" && fileKey && extra === undefined) return serveDownload(env, request, token || "", decodeURIComponent(fileKey));
  return renderLibraryPage(env, "");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    // library.digitalgrandpa.org (worker custom domain, no path prefix) serves only buyer library pages and file hand-offs.
    // If DELIVERY_BASE_URL has a path prefix (the test workers.dev /library URL), the same host still serves the checkout API.
    const deliveryBase = env.DELIVERY_BASE_URL ? new URL(env.DELIVERY_BASE_URL) : null;
    const libraryOnlyHost = Boolean(deliveryBase) && url.hostname === deliveryBase.hostname && (deliveryBase.pathname === "/" || deliveryBase.pathname === "");
    if (libraryOnlyHost) {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      if (path === "/" || path === "") return Response.redirect("https://digitalgrandpa.org/founding-year", 302);
      if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "content-type": "text/plain" } });
      return libraryRoute(env, request, path.slice(1));
    }
    if (request.method === "OPTIONS" && path.startsWith("/api/checkout/")) {
      const { origin, allowed } = allowClientRequest(request, env);
      return allowed ? new Response(null, { status: 204, headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "Origin" } : {} }) : json({ error: "origin_not_allowed" }, 403);
    }
    if (request.method === "GET" && path === "/api/checkout/config") {
      const origin = clientOrigin(request, env);
      if (!origin) return json({ error: "origin_not_allowed" }, 403);
      const offer = new URL(request.url).searchParams.get("offer") || "";
      const single = singleOffer(offer);
      const support = isSupportOffer(offer);
      if (offer && !isFoundingOffer(offer) && !isCompleteBundleOffer(offer) && !support && !isVol7Offer(offer) && !single) return json({ error: "unknown_offer" }, 400, origin);
      const founding = isFoundingOffer(offer);
      const completeBundle = isCompleteBundleOffer(offer);
      const vol7 = isVol7Offer(offer);
      const missing = founding || completeBundle || support || vol7 || single ? missingFoundingCheckoutConfig(env) : missingCheckoutConfig(env);
      const libraryOpen = founding || completeBundle || support || (single ? singlesCheckoutOpen(env) : vol7 ? vol7CheckoutOpen(env) : workYouStillCarryCheckoutOpen(env));
      const ready = missing.length === 0 && libraryOpen;
      return json({
        ready,
        mode: env.CHECKOUT_MODE || "test",
        offer: support ? SUPPORT_OFFER : single ? single.offer : vol7 ? VOL7_OFFER : completeBundle ? COMPLETE_BUNDLE_OFFER : founding ? FOUNDING_OFFER : OFFERING_KEY,
        priceLabel: support ? "Support the music" : single ? single.priceLabel : vol7 ? "$29.95 USD · one time" : completeBundle ? "$99 USD · one time" : founding ? "$99 USD · one time" : "$297 USD · one time",
        amount: support ? null : single ? single.amount : vol7 ? VOL7_AMOUNT_CENTS : completeBundle ? COMPLETE_BUNDLE_AMOUNT_CENTS : founding ? FOUNDING_AMOUNT_CENTS : AMOUNT_CENTS,
        amountMin: support ? SUPPORT_MIN_CENTS : undefined,
        amountMax: support ? SUPPORT_MAX_CENTS : undefined,
        suggested: support ? SUPPORT_SUGGESTED_CENTS : undefined,
        taxDeductible: support ? false : undefined,
        currency: CURRENCY,
        publishableKey: ready ? env.STRIPE_PUBLISHABLE_KEY : null,
        windowOpen: founding ? foundingWindowOpen(env) : libraryOpen,
        missing,
        ...(!founding && !completeBundle && !vol7 && !single && !libraryOpen ? { reason: "delivery_not_built" } : {}),
      }, 200, origin);
    }
    if (request.method === "POST" && path === "/api/checkout/payment-intent") return createPaymentIntent(request, env);
    if (request.method === "GET" && path === "/api/checkout/library-link") return libraryLink(request, env);
    if (request.method === "GET" && path === "/api/checkout/support-status") return supportStatus(request, env);
    if (request.method === "GET" && path.startsWith("/library/")) return libraryRoute(env, request, path.slice("/library/".length));
    if (request.method === "POST" && path === "/api/stripe-webhook") return webhook(request, env);
    return json({ error: "not_found" }, 404);
  },
};

export const internals = {
  AMOUNT_CENTS,
  CURRENCY,
  OFFERING_KEY,
  FOUNDING_OFFER,
  FOUNDING_AMOUNT_CENTS,
  COMPLETE_BUNDLE_OFFER,
  COMPLETE_BUNDLE_AMOUNT_CENTS,
  COMPLETE_BUNDLE_SKU,
  COMPLETE_BUNDLE_PURCHASE_TAG,
  SUPPORT_OFFER,
  SUPPORT_MIN_CENTS,
  SUPPORT_MAX_CENTS,
  SUPPORT_SUGGESTED_CENTS,
  FOUNDING_SKU,
  FOUNDING_PURCHASE_TAG,
  FOUNDING_FAILED_TAG,
  FOUNDING_RECEIPT_LINE,
  VOL7_OFFER,
  VOL7_AMOUNT_CENTS,
  VOL7_SKU,
  VOL7_PURCHASE_TAG,
  VOL7_FAILED_TAG,
  VOL7_STRIPE_PRODUCT,
  VOL7_STRIPE_PRICE,
  vol7CheckoutOpen,
  SINGLE_VOLUMES,
  SINGLE_FAILED_TAG,
  singlesCheckoutOpen,
  LIBRARY_PURCHASE_TAG,
  LIBRARY_FAILED_TAG,
  workYouStillCarryCheckoutOpen,
  verifyStripeSignature,
  constantTimeEqual,
  fromHex,
  isUUID,
  foundingWindowOpen,
  newYorkStamp,
  foundingReceiptText,
  upsertFoundingContact,
  supportThankYouText,
  supportOwnerText,
  supportWhenLabel,
  SUPPORT_DOWNLOADS_URL,
  SUPPORT_OWNER_EMAIL,
};
