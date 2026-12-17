import { fulfillFoundingPurchase, missingDeliveryConfig, renderLibraryPage, serveDownload, libraryUrl } from "./delivery.js";

const OFFERING_KEY = "digital_grandpa_the_work_you_still_carry_2026";
const AMOUNT_CENTS = 29_700;
const FOUNDING_OFFER = "porch-light-founding-year-digital";
const FOUNDING_AMOUNT_CENTS = 9_900;
const SUPPORT_OFFER = "light-kept-traveling-support";
const SUPPORT_DOWNLOADS_URL = "https://digitalgrandpa.org/the-light-kept-traveling.html";
const SUPPORT_OWNER_EMAIL = "admin@beaconmomentum.com";
const SUPPORT_MIN_CENTS = 100;
const SUPPORT_MAX_CENTS = 50_000;
const SUPPORT_SUGGESTED_CENTS = [500, 1_000, 2_500];
const FOUNDING_SKU = "PL-ALL6-DIGITAL-FY2026";
const FOUNDING_PURCHASE_TAG = "porch-light-founding-year-purchase";
const FOUNDING_FAILED_TAG = "failed-authorization";
const FOUNDING_WINDOW_START = "2026-11-30T00:00:00";
const FOUNDING_WINDOW_END = "2026-12-31T23:59:59";
const FOUNDING_TIME_ZONE = "America/New_York";
const CURRENCY = "usd";
const MAX_CLOCK_SKEW_SECONDS = 300;
const FOUNDING_RECEIPT_LINE = "Thank you. Your six EPUBs and protected reader PDFs will be emailed to you within 24 hours; MP3 narrations follow as each is recorded; the music arrives December 23 on Spotify and Apple Music.";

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
  return ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "HIGHLEVEL_LOCATION_ID", "HIGHLEVEL_PRIVATE_TOKEN", "HIGHLEVEL_OFFER_ID", "DG_CHECKOUT_DB"]
    .filter((name) => !env[name]);
}

function missingFoundingCheckoutConfig(env) {
  return ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "DG_CHECKOUT_DB"].filter((name) => !env[name]);
}

function isFoundingOffer(offer) {
  return offer === FOUNDING_OFFER;
}

function isSupportOffer(offer) {
  return offer === SUPPORT_OFFER;
}

function supportAmountCents(value) {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < SUPPORT_MIN_CENTS || value > SUPPORT_MAX_CENTS) return null;
  return value;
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
  if (String(env.FOUNDING_YEAR_WINDOW_OVERRIDE || "") === "allow") return true;
  const stamp = newYorkStamp(now);
  return stamp >= FOUNDING_WINDOW_START && stamp <= FOUNDING_WINDOW_END;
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
  const support = isSupportOffer(input?.offer);
  if (input?.offer && !founding && !support) return json({ error: "unknown_offer" }, 400, origin);
  if (founding || support) {
    if (missingFoundingCheckoutConfig(env).length > 0) return json({ error: "checkout_not_ready" }, 503, origin);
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
  const amount = support ? supportAmount : founding ? FOUNDING_AMOUNT_CENTS : AMOUNT_CENTS;
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO checkout_attempts (checkout_attempt_id, email, name, policy_accepted, status) VALUES (?, ?, ?, ?, 'created') ON CONFLICT(checkout_attempt_id) DO NOTHING",
  ).bind(input.checkoutAttemptId, email, name, support ? 0 : 1).run();

  const form = new URLSearchParams({
    amount: String(amount),
    currency: CURRENCY,
    receipt_email: email,
    description: support
      ? "Digital Grandpa — Support the music (The Light Kept Traveling). Not tax-deductible."
      : founding
        ? "Digital Grandpa — Porch Light Library founding-year digital package"
        : "Digital Grandpa — The Work You Still Carry Reader & Listening Library",
    "automatic_payment_methods[enabled]": "true",
    "metadata[offering]": support ? SUPPORT_OFFER : founding ? FOUNDING_OFFER : OFFERING_KEY,
    "metadata[amount]": String(amount),
    "metadata[checkout_attempt_id]": input.checkoutAttemptId,
    "metadata[checkout_mode]": env.CHECKOUT_MODE || "test",
  });
  if (founding) {
    form.set("metadata[offer]", FOUNDING_OFFER);
    form.set("metadata[sku]", FOUNDING_SKU);
    form.set("metadata[email]", email);
    form.set("metadata[name]", name);
  }
  if (support) {
    form.set("metadata[offer]", SUPPORT_OFFER);
    form.set("metadata[email]", email);
    form.set("metadata[name]", name);
  }

  try {
    const idempotencyPrefix = support ? "dg-support" : founding ? "dg-fy" : "dg";
    const paymentIntent = await stripeRequest(env, "/payment_intents", form, `${idempotencyPrefix}-${env.CHECKOUT_MODE || "test"}-${input.checkoutAttemptId}`);
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE checkout_attempts SET payment_intent_id = ?, status = 'payment_intent_created', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ?",
    ).bind(paymentIntent.id, input.checkoutAttemptId).run();
    return json({ clientSecret: paymentIntent.client_secret, amount, currency: CURRENCY, offer: support ? SUPPORT_OFFER : founding ? FOUNDING_OFFER : OFFERING_KEY }, 200, origin);
  } catch (error) {
    await env.DG_CHECKOUT_DB.prepare(
      "UPDATE checkout_attempts SET status = 'payment_intent_failed', updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ?",
    ).bind(input.checkoutAttemptId).run();
    console.error("Digital Grandpa payment-intent creation failed", { reason: error instanceof Error ? error.message : "unknown" });
    return json({ error: "payment_setup_failed" }, 502, origin);
  }
}

async function highLevelRequest(env, path, method, body = null) {
  const headers = new Headers({
    authorization: `Bearer ${env.HIGHLEVEL_PRIVATE_TOKEN}`,
    accept: "application/json",
    Version: env.HIGHLEVEL_API_VERSION || "v3",
  });
  if (body) headers.set("content-type", "application/json");
  const response = await fetch(`https://services.leadconnectorhq.com${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`HighLevel request failed with ${response.status}`);
  return payload;
}

async function findOrCreateHighLevelContact(env, attempt) {
  const query = new URLSearchParams({ locationId: env.HIGHLEVEL_LOCATION_ID, query: attempt.email });
  const matches = await highLevelRequest(env, `/contacts/?${query.toString()}`, "GET");
  const existing = (matches.contacts || []).find((contact) => String(contact.email || "").toLowerCase() === attempt.email);
  if (existing?.id) return existing.id;

  const contact = await highLevelRequest(env, "/contacts/", "POST", {
    locationId: env.HIGHLEVEL_LOCATION_ID,
    name: attempt.name,
    email: attempt.email,
    source: "digitalgrandpa.org/owned-stripe-checkout",
  });
  if (!contact?.contact?.id) throw new Error("HighLevel contact response lacked an identifier");
  return contact.contact.id;
}

async function grantLibraryAccess(env, contactId) {
  const locationId = encodeURIComponent(env.HIGHLEVEL_LOCATION_ID);
  return highLevelRequest(env, `/courses/enrollments?locationId=${locationId}`, "POST", {
    contactId,
    offerId: env.HIGHLEVEL_OFFER_ID,
  });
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

function foundingPaymentMatches(paymentIntent, env) {
  return Boolean(paymentIntent)
    && paymentIntent.metadata?.offer === FOUNDING_OFFER
    && paymentIntent.metadata?.sku === FOUNDING_SKU
    && paymentIntent.metadata?.checkout_mode === (env.CHECKOUT_MODE || "test")
    && paymentIntent.amount === FOUNDING_AMOUNT_CENTS
    && paymentIntent.currency === CURRENCY;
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
  if (!foundingPaymentMatches(paymentIntent, env) || paymentIntent.client_secret !== clientSecret) return json({ error: "not_found" }, 404, origin);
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
  if (event.type !== "payment_intent.succeeded") return json({ received: true });

  if (!paymentIntent || paymentIntent.metadata?.offering !== OFFERING_KEY || paymentIntent.metadata?.checkout_mode !== (env.CHECKOUT_MODE || "test")) {
    return json({ received: true });
  }
  if (paymentIntent.amount !== AMOUNT_CENTS || paymentIntent.currency !== CURRENCY || paymentIntent.status !== "succeeded") {
    return json({ received: true });
  }

  const eventClaim = await claimEvent(env, event.id);
  if (eventClaim === "completed") return json({ received: true, duplicate: true });
  if (eventClaim === "processing") return json({ received: false }, 409);

  try {
    const attempt = await env.DG_CHECKOUT_DB.prepare(
      "SELECT checkout_attempt_id, email, name, policy_accepted, status FROM checkout_attempts WHERE checkout_attempt_id = ? AND payment_intent_id = ?",
    ).bind(paymentIntent.metadata.checkout_attempt_id, paymentIntent.id).first();
    if (!attempt || attempt.policy_accepted !== 1) throw new Error("No approved checkout attempt matched payment event");

    const contactId = await findOrCreateHighLevelContact(env, attempt);
    const enrollment = await grantLibraryAccess(env, contactId);
    await env.DG_CHECKOUT_DB.batch([
      env.DG_CHECKOUT_DB.prepare("UPDATE checkout_attempts SET status = 'fulfilled', highlevel_contact_id = ?, highlevel_enrollment_id = ?, updated_at = CURRENT_TIMESTAMP WHERE checkout_attempt_id = ?")
        .bind(contactId, enrollment.offerId || env.HIGHLEVEL_OFFER_ID, attempt.checkout_attempt_id),
      env.DG_CHECKOUT_DB.prepare("UPDATE stripe_events SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE event_id = ?").bind(event.id),
    ]);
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
    // A dedicated library host (library.digitalgrandpa.org, path "/") serves only buyer pages.
    // The test worker keeps the API on the same host and puts the library under /library, so a path prefix must not capture /api.
    const deliveryBase = env.DELIVERY_BASE_URL ? new URL(env.DELIVERY_BASE_URL) : null;
    const deliveryIsHostRoot = deliveryBase && (deliveryBase.pathname === "/" || deliveryBase.pathname === "");
    if (deliveryBase && url.hostname === deliveryBase.hostname && deliveryIsHostRoot) {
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
      if (offer && !isFoundingOffer(offer) && !isSupportOffer(offer)) return json({ error: "unknown_offer" }, 400, origin);
      const founding = isFoundingOffer(offer);
      const support = isSupportOffer(offer);
      const missing = founding || support ? missingFoundingCheckoutConfig(env) : missingCheckoutConfig(env);
      const ready = missing.length === 0;
      return json({
        ready,
        mode: env.CHECKOUT_MODE || "test",
        offer: support ? SUPPORT_OFFER : founding ? FOUNDING_OFFER : OFFERING_KEY,
        priceLabel: support ? "Support the music" : founding ? "$99 USD · one time" : "$297 USD · one time",
        amount: support ? null : founding ? FOUNDING_AMOUNT_CENTS : AMOUNT_CENTS,
        amountMin: support ? SUPPORT_MIN_CENTS : undefined,
        amountMax: support ? SUPPORT_MAX_CENTS : undefined,
        suggested: support ? SUPPORT_SUGGESTED_CENTS : undefined,
        taxDeductible: support ? false : undefined,
        currency: CURRENCY,
        publishableKey: ready ? env.STRIPE_PUBLISHABLE_KEY : null,
        windowOpen: founding ? foundingWindowOpen(env) : true,
        missing,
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
  SUPPORT_OFFER,
  SUPPORT_MIN_CENTS,
  SUPPORT_MAX_CENTS,
  SUPPORT_SUGGESTED_CENTS,
  FOUNDING_SKU,
  FOUNDING_PURCHASE_TAG,
  FOUNDING_FAILED_TAG,
  FOUNDING_RECEIPT_LINE,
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
