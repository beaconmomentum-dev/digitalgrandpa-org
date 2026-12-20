import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import pathMod from "node:path";
import worker from "../src/index.js";
import { makeD1, stripeSignatureHeader, foundingPaymentIntent, eventFor, startLocalNginx } from "./shims.js";

// Volume 7 standalone ($29.95; $49 PaymentIntents created before the change still deliver): payment intent, webhook success/failure, delivery, tags, and coexistence with the $99 package.
const nginx = startLocalNginx();
const WEBHOOK_SECRET = "whsec_fixture_only";
const realFetch = globalThis.fetch;
const FOLD = fs.readFileSync(new URL("../migrations/0008_fold_vol7_into_founding_year.sql", import.meta.url), "utf8");
const V7 = fs.readFileSync(new URL("../migrations/0009_vol7_standalone_files.sql", import.meta.url), "utf8");
const V7_ROLLBACK = fs.readFileSync(new URL("../migrations/0009_vol7_standalone_files.ROLLBACK.sql", import.meta.url), "utf8");
const VOL7_NAMES = [
  "PL7_The_Work_You_Still_Carry.epub",
  "PL7_The_Work_You_Still_Carry_reader.pdf",
  "PL7_The_Work_You_Still_Carry_accessible_large_print.pdf",
  "PL7_The_Work_You_Still_Carry_Reflections_Workbook_fillable.pdf",
  "PL7_The_Work_You_Still_Carry_Dignity_and_Choice_Cards_printable.pdf",
];
const SRV = new URL("../../nginx-local/srv/v1/", import.meta.url).pathname;

function setup({ sendgridStatus = 202, vol7Off = false } = {}) {
  const sent = [];
  const stripeCalls = [];
  const stripeObjects = new Map();
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.sendgrid.com/")) { sent.push(JSON.parse(init.body)); return new Response("", { status: sendgridStatus }); }
    if (u === "https://api.stripe.com/v1/payment_intents") {
      const body = new URLSearchParams(init.body.toString());
      stripeCalls.push({ body, key: new Headers(init.headers).get("idempotency-key") });
      const id = `pi_v7${crypto.randomBytes(6).toString("hex")}`;
      return Response.json({ id, client_secret: `${id}_secret_fixture` });
    }
    if (u.startsWith("https://api.stripe.com/v1/payment_intents/")) {
      const pi = stripeObjects.get(u.split("/").pop());
      return pi ? Response.json(pi) : Response.json({ error: { type: "invalid_request_error" } }, { status: 404 });
    }
    if (u.startsWith(nginx.base)) return realFetch(url, init);
    if (u.includes("leadconnectorhq")) throw new Error("HighLevel must never be called");
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = {
    CHECKOUT_MODE: "test", ALLOWED_ORIGINS: "https://digitalgrandpa.org",
    STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_PUBLISHABLE_KEY: "pk_test_fixture", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    DG_CHECKOUT_DB: makeD1(), FILES_BASE_URL: nginx.base, FILES_LINK_SECRET: nginx.secret,
    DOWNLOAD_SIGNING_SECRET: "dl_fixture_secret", DELIVERY_BASE_URL: "https://library.test", STAMP_DOWNLOADS: "on",
    SENDGRID_API_KEY: "SG.fixture", SENDGRID_FROM: "hello@digitalgrandpa.org",
    ...(vol7Off ? { VOL7_CHECKOUT: "off" } : {}),
  };
  env.DG_CHECKOUT_DB.raw.exec(FOLD);
  env.DG_CHECKOUT_DB.raw.exec(V7);
  return { env, sent, stripeCalls, stripeObjects };
}

const get = (env, url, headers = {}) => worker.fetch(new Request(url, { headers }), env);
const origin = { origin: "https://digitalgrandpa.org", "content-type": "application/json" };
const linksIn = (text) => [...text.matchAll(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}\/files\/[^\s"]+/g)].map((m) => m[0].replace(/&amp;/g, "&"));
async function postEvent(env, event) {
  const raw = JSON.stringify(event);
  return worker.fetch(new Request("https://dg-checkout.test/api/stripe-webhook", { method: "POST", body: raw, headers: { "stripe-signature": stripeSignatureHeader(raw, WEBHOOK_SECRET) } }), env);
}
function vol7Intent(overrides = {}) {
  return foundingPaymentIntent({
    amount: 2995,
    ...overrides,
    metadata: { offer: "wysc-vol7-digital", offering: "digital_grandpa_vol7_digital_2026", sku: "PL7-WYSC-DIGITAL", email: "vol7.reader@example.com", name: "Vol Seven", ...(overrides.metadata || {}) },
  });
}
function startCheckout(env, body = {}) {
  return worker.fetch(new Request("https://dg-checkout.test/api/checkout/payment-intent", {
    method: "POST", headers: origin,
    body: JSON.stringify({ offer: "wysc-vol7-digital", email: "Vol7.Reader@Example.com", name: "Vol Seven", policyAccepted: true, checkoutAttemptId: crypto.randomUUID(), ...body }),
  }), env);
}
async function verifyStamped(buf, fileName, name, email) {
  const tmp = pathMod.join(fs.mkdtempSync(pathMod.join(os.tmpdir(), "plv-")), fileName);
  fs.writeFileSync(tmp, buf);
  const out = execFileSync("python3", [new URL("./verify_stamped.py", import.meta.url).pathname, tmp, name, email, pathMod.join(SRV, fileName)], { encoding: "utf8" });
  return JSON.parse(out.trim().split("\n").pop());
}
const contact = (env, email) => env.DG_CHECKOUT_DB.prepare("SELECT tags, name FROM founding_year_contacts WHERE email = ?").bind(email).first();

test.after(() => { globalThis.fetch = realFetch; nginx.stop(); });

test("config: the Vol 7 offer is ready at $29.95, unknown offers are refused, and the $99 and $297 configs are unchanged", async () => {
  const { env } = setup();
  const v7 = await (await get(env, "https://dg-checkout.test/api/checkout/config?offer=wysc-vol7-digital", origin)).json();
  assert.equal(v7.ready, true);
  assert.equal(v7.amount, 2995);
  assert.equal(v7.priceLabel, "$29.95 USD · one time");
  assert.equal(v7.offer, "wysc-vol7-digital");
  assert.equal(v7.currency, "usd");
  assert.ok(v7.publishableKey);
  assert.equal((await get(env, "https://dg-checkout.test/api/checkout/config?offer=nope", origin)).status, 400);
  const fy = await (await get(env, "https://dg-checkout.test/api/checkout/config?offer=porch-light-founding-year-digital", origin)).json();
  assert.equal(fy.amount, 9900);
  const old = await (await get(env, "https://dg-checkout.test/api/checkout/config", origin)).json();
  assert.equal(old.amount, 29700);
  assert.equal(old.ready, false, "the $297 offer stays off");
  const off = await (await get(setup({ vol7Off: true }).env, "https://dg-checkout.test/api/checkout/config?offer=wysc-vol7-digital", origin)).json();
  assert.equal(off.ready, false);
});

test("payment intent is created at 2995 with the Vol 7 offer, sku and Stripe product/price in metadata; the server amount wins", async () => {
  const { env, stripeCalls } = setup();
  const res = await startCheckout(env, { amount: 100 });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.amount, 2995);
  assert.equal(body.offer, "wysc-vol7-digital");
  assert.equal(stripeCalls.length, 1);
  const f = stripeCalls[0].body;
  assert.equal(f.get("amount"), "2995");
  assert.equal(f.get("currency"), "usd");
  assert.equal(f.get("metadata[offer]"), "wysc-vol7-digital");
  assert.equal(f.get("metadata[sku]"), "PL7-WYSC-DIGITAL");
  assert.equal(f.get("metadata[stripe_product]"), "prod_Vldg6QI3TGsHvC");
  assert.equal(f.get("metadata[stripe_price]"), "price_1UkE4VE69P40ey9pVxQDlu7c");
  assert.equal(f.get("metadata[email]"), "vol7.reader@example.com");
  assert.equal(f.get("receipt_email"), "vol7.reader@example.com");
  assert.match(stripeCalls[0].key, /^dg-v7-test-/);
  // Hosted Stripe pages are never used: no checkout session, no success/cancel URL.
  assert.equal(f.get("success_url"), null);
});

test("payment intent refuses: missing policy acknowledgement, other origins, kill switch, and a founding-year buyer who already has Vol 7", async () => {
  const { env, stripeCalls } = setup();
  assert.equal((await startCheckout(env, { policyAccepted: false })).status, 400);
  const evil = await worker.fetch(new Request("https://dg-checkout.test/api/checkout/payment-intent", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" }), env);
  assert.equal(evil.status, 403);
  assert.equal((await startCheckout(setup({ vol7Off: true }).env)).status, 403);
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "already@example.com" } })));
  const dup = await startCheckout(env, { email: "already@example.com" });
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).error, "already_included");
  assert.equal(stripeCalls.length, 0, "no Stripe call for any refused request");
});

test("$29.95 success: one contact tagged porch-light-vol7-purchase, entitlement, one email, a library of exactly the five Vol 7 files, each a stamped personal copy", async () => {
  const { env, sent } = setup();
  const pi = vol7Intent();
  const res = await postEvent(env, eventFor("payment_intent.succeeded", pi));
  assert.equal(res.status, 200);
  assert.equal((await contact(env, "vol7.reader@example.com")).tags, "porch-light-vol7-purchase");
  const ent = await env.DG_CHECKOUT_DB.prepare("SELECT product, amount, email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(pi.id).first();
  assert.deepEqual({ ...ent }, { product: "work-you-still-carry", amount: 2995, email_status: "sent" });
  assert.equal(sent.length, 1);
  const text = sent[0].content.find((c) => c.type === "text/plain").value;
  assert.match(text, /Your payment for The Work You Still Carry is confirmed/);
  assert.match(text, /digitalgrandpa\.org\/volume-7\.html/);
  assert.doesNotMatch(text, /listening library|coming soon|Storm Navigator|the-work-you-still-carry\b(?!\.)/i);
  assert.equal(linksIn(text).length, 0, "email links only to the library page, never to files");
  const page = text.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  const html = await (await get(env, page)).text();
  assert.match(html, /<title>Your copy of The Work You Still Carry<\/title>/);
  assert.doesNotMatch(html, /Storm Navigator|Founding year|December 23|Ten-chapter/);
  const links = linksIn(html);
  assert.equal(links.length, 5);
  const seen = [];
  for (const link of links) {
    const hop = await get(env, link);
    assert.equal(hop.status, 302, link);
    const dl = await realFetch(hop.headers.get("location"));
    assert.equal(dl.status, 200);
    const name = dl.headers.get("content-disposition").match(/filename="(.+)"/)[1];
    const check = await verifyStamped(Buffer.from(await dl.arrayBuffer()), name, "Vol Seven", "vol7.reader@example.com");
    assert.equal(check.ok, true, `${name} ${JSON.stringify(check)}`);
    seen.push(name);
  }
  assert.deepEqual([...seen].sort(), [...VOL7_NAMES].sort());
});

test("webhook replay never sends a second email or a second library; SendGrid failure returns 500 and the retry sends once", async () => {
  const { env, sent } = setup();
  const pi = vol7Intent();
  const event = eventFor("payment_intent.succeeded", pi);
  assert.equal((await postEvent(env, event)).status, 200);
  assert.equal((await postEvent(env, event)).status, 200);
  assert.equal(sent.length, 1);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_libraries").first()).n, 1);

  const bad = setup({ sendgridStatus: 500 });
  const pi2 = vol7Intent({ metadata: { email: "retry@example.com" } });
  const ev2 = eventFor("payment_intent.succeeded", pi2);
  assert.equal((await postEvent(bad.env, ev2)).status, 500);
  assert.equal((await contact(bad.env, "retry@example.com")).tags, "porch-light-vol7-purchase", "contact is saved even when delivery must be retried");
});

test("wrong amount, wrong sku, wrong mode and unpaid status grant nothing", async () => {
  const { env, sent } = setup();
  for (const pi of [vol7Intent({ amount: 9900 }), vol7Intent({ amount: 4800 }), vol7Intent({ amount: 2994 }), vol7Intent({ amount: 2495 }), vol7Intent({ metadata: { sku: "PL-ALL6-DIGITAL-FY2026" } }), vol7Intent({ metadata: { checkout_mode: "live" } }), vol7Intent({ status: "requires_payment_method" })]) {
    assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", pi))).status, 200);
  }
  assert.equal(sent.length, 0);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_entitlements").first()).n, 0);
  assert.equal(await contact(env, "vol7.reader@example.com"), null);
});

test("declined $29.95 payment saves the contact tagged failed-authorization only: no purchase tag, no entitlement, no library, no email; a later purchase keeps one contact", async () => {
  const { env, sent } = setup();
  const failed = vol7Intent({ status: "requires_payment_method" });
  assert.equal((await postEvent(env, eventFor("payment_intent.payment_failed", failed))).status, 200);
  assert.equal((await contact(env, "vol7.reader@example.com")).tags, "failed-authorization");
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_entitlements").first()).n, 0);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_libraries").first()).n, 0);
  assert.equal(sent.length, 0);
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", vol7Intent()))).status, 200);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_contacts").first()).n, 1);
  assert.equal((await contact(env, "vol7.reader@example.com")).tags, "failed-authorization,porch-light-vol7-purchase");
});

test("a failure recorded without email metadata falls back to the checkout attempt's email", async () => {
  const { env } = setup();
  const attempt = crypto.randomUUID();
  const created = await startCheckout(env, { checkoutAttemptId: attempt, email: "fallback@example.com" });
  assert.equal(created.status, 200);
  const row = await env.DG_CHECKOUT_DB.prepare("SELECT payment_intent_id FROM checkout_attempts WHERE checkout_attempt_id = ?").bind(attempt).first();
  const failed = vol7Intent({ id: row.payment_intent_id, metadata: { email: "", checkout_attempt_id: attempt } });
  assert.equal((await postEvent(env, eventFor("payment_intent.payment_failed", failed))).status, 200);
  assert.equal((await contact(env, "fallback@example.com")).tags, "failed-authorization");
});

test("thank-you lookup returns the library link for a Vol 7 payment only after the signed webhook", async () => {
  const { env, stripeObjects } = setup();
  const pi = vol7Intent();
  stripeObjects.set(pi.id, pi);
  const q = (cs) => `https://dg-checkout.test/api/checkout/library-link?payment_intent=${pi.id}&client_secret=${encodeURIComponent(cs)}`;
  assert.deepEqual(await (await get(env, q(pi.client_secret), origin)).json(), { ready: false, status: "delivering" });
  await postEvent(env, eventFor("payment_intent.succeeded", pi));
  const ok = await (await get(env, q(pi.client_secret), origin)).json();
  assert.equal(ok.ready, true);
  assert.match(ok.url, /^https:\/\/library\.test\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await get(env, q(`${pi.id}_secret_wrong`), origin)).status, 404);
});

test("the $29.95 and $99 products coexist: a founding-year library does not list the standalone rows, and a buyer of both sees Vol 7 once", async () => {
  const { env, sent } = setup();
  // $99 buyer: 12 + 5 links, no duplicates
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "fy@example.com" } })));
  const fyPage = sent[0].content[0].value.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  assert.equal(linksIn(await (await get(env, fyPage)).text()).length, 17);
  // $29.95 first, then $99 for the same email: one library, 17 links (Vol 7 listed once)
  await postEvent(env, eventFor("payment_intent.succeeded", vol7Intent({ metadata: { email: "both@example.com" } })));
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "both@example.com" } })));
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_libraries WHERE email = 'both@example.com'").first()).n, 1);
  const both = await env.DG_CHECKOUT_DB.prepare("SELECT token FROM founding_year_libraries WHERE email = 'both@example.com'").first();
  const html = await (await get(env, `https://library.test/${both.token}`)).text();
  assert.equal(linksIn(html).length, 17);
  assert.equal((html.match(/The Work You Still Carry<\/h2>/g) || []).length, 1);
  assert.equal((await contact(env, "both@example.com")).tags, "porch-light-vol7-purchase,porch-light-founding-year-purchase");
});

test("the standalone mirror rows point at the same droplet files, add no audio slot, and roll back cleanly", async () => {
  const { env } = setup();
  const rows = (await env.DG_CHECKOUT_DB.prepare("SELECT s.file_key, s.object_key, s.product, s.active, f.object_key AS fy_object FROM founding_year_files s JOIN founding_year_files f ON f.file_key = 'pl7-' || substr(s.file_key, 6) WHERE s.file_key LIKE 'pl7s-%' ORDER BY s.sort_order").all()).results;
  assert.equal(rows.length, 5);
  for (const r of rows) { assert.equal(r.object_key, r.fy_object); assert.equal(r.product, "work-you-still-carry"); assert.equal(r.active, 1); }
  env.DG_CHECKOUT_DB.raw.exec(V7);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_files WHERE file_key LIKE 'pl7s-%'").first()).n, 5, "re-running 0009 is idempotent");
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_files WHERE product = 'work-you-still-carry' AND active = 1 AND kind = 'mp3'").first()).n, 0);
  env.DG_CHECKOUT_DB.raw.exec(V7_ROLLBACK);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_files WHERE file_key LIKE 'pl7s-%'").first()).n, 0);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_files WHERE file_key LIKE 'pl7-%' AND product = 'founding-year' AND active = 1").first()).n, 5);
});

test("phase 3: a $49 (4900) Vol 7 PaymentIntent is no longer accepted or delivered; a declined 4900 payment is not recorded; 2995 still works", async () => {
  const { env, sent } = setup();
  const legacy = vol7Intent({ amount: 4900, metadata: { email: "legacy49@example.com", stripe_price: "price_1Uk6OwE69P40ey9petA2T1jI" } });
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", legacy))).status, 200);
  assert.equal(await contact(env, "legacy49@example.com"), null);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) AS n FROM founding_year_entitlements").first()).n, 0);
  assert.equal(sent.length, 0);
  const declined = vol7Intent({ amount: 4900, status: "requires_payment_method", metadata: { email: "legacy49.declined@example.com" } });
  assert.equal((await postEvent(env, eventFor("payment_intent.payment_failed", declined))).status, 200);
  assert.equal(await contact(env, "legacy49.declined@example.com"), null);
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", vol7Intent({ metadata: { email: "new2995@example.com" } })))).status, 200);
  assert.equal((await contact(env, "new2995@example.com")).tags, "porch-light-vol7-purchase");
  // New checkouts are created at 2995 even if the browser sends 4900.
  const { env: env2, stripeCalls } = setup();
  await startCheckout(env2, { amount: 4900 });
  assert.equal(stripeCalls[0].body.get("amount"), "2995");
});
