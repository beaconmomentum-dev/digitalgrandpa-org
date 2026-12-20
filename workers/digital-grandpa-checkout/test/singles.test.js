import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import worker, { internals } from "../src/index.js";
import { makeD1, stripeSignatureHeader, foundingPaymentIntent, eventFor, startLocalNginx } from "./shims.js";

// Volumes 1-6 sold one at a time (Bob, Dec 7 2026 10:02 PM ET): $29.95 Vol 1, $24.95 Vols 2-6, digital only.
const nginx = startLocalNginx();
const WEBHOOK_SECRET = "whsec_fixture_only";
const realFetch = globalThis.fetch;
const mig = (name) => fs.readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const FOLD = mig("0008_fold_vol7_into_founding_year.sql");
const V7 = mig("0009_vol7_standalone_files.sql");
const SINGLES = mig("0010_vols1_6_single_files.sql");
const SINGLES_ROLLBACK = mig("0010_vols1_6_single_files.ROLLBACK.sql");
const PRICES = { 1: 2995, 2: 2495, 3: 2495, 4: 2495, 5: 2495, 6: 2495 };
const ZIPS = {
  1: "The_Storm_Navigators_Guide_Narration_Bob_Burr.zip", 2: "The_Turn_the_Page_Narration_Bob_Burr.zip", 3: "Its_the_Little_Things_Narration_Bob_Burr.zip",
  4: "Decisive_Action_Narration_Bob_Burr.zip", 5: "Digital_Focus_Narration_Bob_Burr.zip", 6: "Circle_of_Influence_Narration_Bob_Burr.zip",
};

function setup({ singlesOff = false } = {}) {
  const sent = [];
  const stripeCalls = [];
  const stripeObjects = new Map();
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.sendgrid.com/")) { sent.push(JSON.parse(init.body)); return new Response("", { status: 202 }); }
    if (u === "https://api.stripe.com/v1/payment_intents") {
      const body = new URLSearchParams(init.body.toString());
      stripeCalls.push({ body, key: new Headers(init.headers).get("idempotency-key") });
      const id = `pi_sv${crypto.randomBytes(6).toString("hex")}`;
      return Response.json({ id, client_secret: `${id}_secret_fixture` });
    }
    if (u.startsWith("https://api.stripe.com/v1/payment_intents/")) {
      const pi = stripeObjects.get(u.split("/").pop());
      return pi ? Response.json(pi) : Response.json({ error: { type: "invalid_request_error" } }, { status: 404 });
    }
    if (u.startsWith(nginx.base)) return realFetch(url, init);
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = {
    CHECKOUT_MODE: "test", ALLOWED_ORIGINS: "https://digitalgrandpa.org",
    STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_PUBLISHABLE_KEY: "pk_test_fixture", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    DG_CHECKOUT_DB: makeD1(), FILES_BASE_URL: nginx.base, FILES_LINK_SECRET: nginx.secret,
    DOWNLOAD_SIGNING_SECRET: "dl_fixture_secret", DELIVERY_BASE_URL: "https://library.test", STAMP_DOWNLOADS: "on",
    SENDGRID_API_KEY: "SG.fixture", SENDGRID_FROM: "hello@digitalgrandpa.org",
    ...(singlesOff ? { SINGLE_VOLUMES_CHECKOUT: "off" } : {}),
  };
  const db = env.DG_CHECKOUT_DB.raw;
  db.exec(FOLD);
  db.exec(V7);
  // Live D1 carries one narration zip row per founding-year book (pl<N>-mp3-zip); mirror that here.
  const titles = Object.fromEntries(db.prepare("SELECT DISTINCT book_no, book_title FROM founding_year_files WHERE book_no BETWEEN 1 AND 6").all().map((r) => [r.book_no, r.book_title]));
  for (const n of [1, 2, 3, 4, 5, 6]) {
    db.prepare("INSERT INTO founding_year_files (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, sort_order, active, product, available) VALUES (?, ?, ?, 'mp3', 'Narration (MP3 zip)', ?, ?, 'application/zip', 1000, ?, 1, 'founding-year', 1)")
      .run(`pl${n}-mp3-zip`, n, titles[n], `v1/${ZIPS[n]}`, ZIPS[n], n * 10 + 3);
  }
  db.exec(SINGLES);
  return { env, sent, stripeCalls, stripeObjects };
}

const get = (env, url, headers = {}) => worker.fetch(new Request(url, { headers }), env);
const origin = { origin: "https://digitalgrandpa.org", "content-type": "application/json" };
const linksIn = (text) => [...text.matchAll(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}\/files\/[^\s"]+/g)].map((m) => m[0].replace(/&amp;/g, "&"));
const pageIn = (text) => text.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
async function postEvent(env, event) {
  const raw = JSON.stringify(event);
  return worker.fetch(new Request("https://dg-checkout.test/api/stripe-webhook", { method: "POST", body: raw, headers: { "stripe-signature": stripeSignatureHeader(raw, WEBHOOK_SECRET) } }), env);
}
function singleIntent(n, overrides = {}) {
  return foundingPaymentIntent({
    amount: PRICES[n],
    ...overrides,
    metadata: { offer: `pl${n}-digital`, offering: `digital_grandpa_vol${n}_digital_2026`, sku: `PL${n}-DIGITAL`, volume: String(n), email: "single.reader@example.com", name: "Single Reader", ...(overrides.metadata || {}) },
  });
}
function startCheckout(env, n, body = {}) {
  return worker.fetch(new Request("https://dg-checkout.test/api/checkout/payment-intent", {
    method: "POST", headers: origin,
    body: JSON.stringify({ offer: `pl${n}-digital`, email: "Single.Reader@Example.com", name: "Single Reader", policyAccepted: true, checkoutAttemptId: crypto.randomUUID(), ...body }),
  }), env);
}
const contact = (env, email) => env.DG_CHECKOUT_DB.prepare("SELECT tags FROM founding_year_contacts WHERE email = ?").bind(email).first();
const count = async (env, sql, ...args) => (await env.DG_CHECKOUT_DB.prepare(sql).bind(...args).first()).n;

test.after(() => { globalThis.fetch = realFetch; nginx.stop(); });

test("constants: six offers with the approved prices and the Stripe product/price ids", () => {
  assert.deepEqual(internals.SINGLE_VOLUMES.map((v) => [v.offer, v.amount, v.sku, v.purchaseTag, v.entitlement]), [1, 2, 3, 4, 5, 6].map((n) => [`pl${n}-digital`, PRICES[n], `PL${n}-DIGITAL`, `porch-light-vol${n}-purchase`, `pl${n}-single`]));
  for (const v of internals.SINGLE_VOLUMES) { assert.match(v.product, /^prod_/); assert.match(v.price, /^price_/); }
  assert.equal(new Set(internals.SINGLE_VOLUMES.map((v) => v.price)).size, 6);
});

test("config: each volume is ready at its own price; kill switch closes all six; $99, Vol 7 and the $297 offer are unchanged", async () => {
  const { env } = setup();
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const c = await (await get(env, `https://dg-checkout.test/api/checkout/config?offer=pl${n}-digital`, origin)).json();
    assert.equal(c.ready, true);
    assert.equal(c.offer, `pl${n}-digital`);
    assert.equal(c.amount, PRICES[n]);
    assert.equal(c.priceLabel, n === 1 ? "$29.95 USD · one time" : "$24.95 USD · one time");
    assert.ok(c.publishableKey);
  }
  assert.equal((await get(env, "https://dg-checkout.test/api/checkout/config?offer=pl7-digital", origin)).status, 400);
  assert.equal((await (await get(env, "https://dg-checkout.test/api/checkout/config?offer=wysc-vol7-digital", origin)).json()).amount, 2995);
  assert.equal((await (await get(env, "https://dg-checkout.test/api/checkout/config?offer=porch-light-founding-year-digital", origin)).json()).amount, 9900);
  const old = await (await get(env, "https://dg-checkout.test/api/checkout/config", origin)).json();
  assert.equal(old.amount, 29700);
  assert.equal(old.ready, false, "the $297 offer stays off");
  const off = setup({ singlesOff: true }).env;
  for (const n of [1, 6]) assert.equal((await (await get(off, `https://dg-checkout.test/api/checkout/config?offer=pl${n}-digital`, origin)).json()).ready, false);
  assert.equal((await startCheckout(off, 2)).status, 403);
});

test("payment intent: server amount wins, metadata names the volume, sku, Stripe product and price; no hosted page", async () => {
  const { env, stripeCalls } = setup();
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const res = await startCheckout(env, n, { amount: 100, email: `buyer${n}@example.com` });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.amount, PRICES[n]);
    assert.equal(body.offer, `pl${n}-digital`);
    const f = stripeCalls.at(-1).body;
    const v = internals.SINGLE_VOLUMES[n - 1];
    assert.equal(f.get("amount"), String(PRICES[n]));
    assert.equal(f.get("metadata[offer]"), `pl${n}-digital`);
    assert.equal(f.get("metadata[sku]"), `PL${n}-DIGITAL`);
    assert.equal(f.get("metadata[volume]"), String(n));
    assert.equal(f.get("metadata[stripe_product]"), v.product);
    assert.equal(f.get("metadata[stripe_price]"), v.price);
    assert.equal(f.get("metadata[email]"), `buyer${n}@example.com`);
    assert.equal(f.get("success_url"), null);
    assert.match(stripeCalls.at(-1).key, new RegExp(`^dg-v${n}-test-`));
  }
});

test("409 already_included: a founding-year buyer, and a buyer who already owns that volume; another volume is still allowed", async () => {
  const { env, stripeCalls } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "fy@example.com" } })));
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const r = await startCheckout(env, n, { email: "FY@example.com" });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, "already_included");
  }
  await postEvent(env, eventFor("payment_intent.succeeded", singleIntent(3, { metadata: { email: "owns3@example.com" } })));
  assert.equal((await startCheckout(env, 3, { email: "owns3@example.com" })).status, 409);
  assert.equal(stripeCalls.length, 0);
  assert.equal((await startCheckout(env, 4, { email: "owns3@example.com" })).status, 200);
});

test("success: one contact tagged per volume, entitlement pl<N>-single, one email, a library of exactly that book's EPUB, reader PDF and narration", async () => {
  const { env, sent } = setup();
  const pi = singleIntent(2);
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", pi))).status, 200);
  assert.equal((await contact(env, "single.reader@example.com")).tags, "porch-light-vol2-purchase");
  const ent = await env.DG_CHECKOUT_DB.prepare("SELECT product, amount, email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(pi.id).first();
  assert.deepEqual({ ...ent }, { product: "pl2-single", amount: 2495, email_status: "sent" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, "Your copy of Turn the Page is ready");
  const text = sent[0].content.find((c) => c.type === "text/plain").value;
  assert.match(text, /Volume 2\) is confirmed/);
  assert.match(text, /Narration \(MP3 zip\)/);
  assert.doesNotMatch(text, /founding|Storm Navigator|Work You Still Carry|December 23/i);
  assert.equal(linksIn(text).length, 0, "email links only to the library page");
  const html = await (await get(env, pageIn(text))).text();
  assert.match(html, /<title>Your Porch Light Library<\/title>/);
  assert.match(html, /2\. Turn the Page<\/h2>/);
  assert.doesNotMatch(html, /Founding year|December 23|Coming to this page|Storm Navigator|Work You Still Carry<\/h2>/);
  const links = linksIn(html);
  assert.equal(links.length, 3);
  assert.deepEqual(links.map((l) => l.match(/\/files\/([a-z0-9-]+)/)[1]).sort(), ["pl2s-epub", "pl2s-mp3-zip", "pl2s-reader-pdf"]);
  // The EPUB serves from the same droplet file as the founding-year copy.
  const hop = await get(env, links.find((l) => l.includes("pl2s-epub")));
  assert.equal(hop.status, 302);
  assert.equal((await realFetch(hop.headers.get("location"))).status, 200);
  // A founding-year file key is not served to a single-volume library.
  const fyKey = links[0].replace(/\/files\/pl2s-[a-z0-9-]+/, "/files/pl1-epub");
  assert.notEqual((await get(env, fyKey)).status, 302);
  // Replay sends nothing more.
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", pi))).status, 200);
  assert.equal(sent.length, 1);
});

test("Vol 1 at $29.95 is its own offer: a Vol 1 intent delivers Storm, never Vol 7, and Vol 7's amount on a Vol 2 intent is ignored", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", singleIntent(1)));
  const html = await (await get(env, pageIn(sent[0].content[0].value))).text();
  assert.match(html, /1\. The Storm Navigator/);
  assert.equal(linksIn(html).length, 3);
  assert.doesNotMatch(html, /Work You Still Carry/);
  assert.equal(sent[0].subject, "Your copy of The Storm Navigator’s Guide is ready");
  await postEvent(env, eventFor("payment_intent.succeeded", singleIntent(2, { amount: 2995, metadata: { email: "wrong@example.com" } })));
  assert.equal(await contact(env, "wrong@example.com"), null);
});

test("wrong amount, wrong sku, wrong mode and unpaid status grant nothing", async () => {
  const { env, sent } = setup();
  for (const pi of [singleIntent(3, { amount: 2994 }), singleIntent(3, { amount: 9900 }), singleIntent(3, { metadata: { sku: "PL4-DIGITAL" } }), singleIntent(3, { metadata: { checkout_mode: "live" } }), singleIntent(3, { status: "requires_payment_method" }), singleIntent(3, { currency: "eur" })]) {
    assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", pi))).status, 200);
  }
  assert.equal(sent.length, 0);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_entitlements"), 0);
  assert.equal(await contact(env, "single.reader@example.com"), null);
});

test("declined payment saves the contact tagged failed-authorization only; a later purchase keeps one contact with both tags", async () => {
  const { env, sent } = setup();
  assert.equal((await postEvent(env, eventFor("payment_intent.payment_failed", singleIntent(5, { status: "requires_payment_method" })))).status, 200);
  assert.equal((await contact(env, "single.reader@example.com")).tags, "failed-authorization");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_entitlements"), 0);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_libraries"), 0);
  assert.equal(sent.length, 0);
  await postEvent(env, eventFor("payment_intent.succeeded", singleIntent(5)));
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_contacts"), 1);
  assert.equal((await contact(env, "single.reader@example.com")).tags, "failed-authorization,porch-light-vol5-purchase");
});

test("a failure without email metadata falls back to the checkout attempt's email", async () => {
  const { env } = setup();
  const attempt = crypto.randomUUID();
  assert.equal((await startCheckout(env, 6, { checkoutAttemptId: attempt, email: "fallback6@example.com" })).status, 200);
  const row = await env.DG_CHECKOUT_DB.prepare("SELECT payment_intent_id FROM checkout_attempts WHERE checkout_attempt_id = ?").bind(attempt).first();
  await postEvent(env, eventFor("payment_intent.payment_failed", singleIntent(6, { id: row.payment_intent_id, metadata: { email: "", checkout_attempt_id: attempt } })));
  assert.equal((await contact(env, "fallback6@example.com")).tags, "failed-authorization");
});

test("thank-you lookup returns the library link for a single-volume payment only after the signed webhook", async () => {
  const { env, stripeObjects } = setup();
  const pi = singleIntent(4);
  stripeObjects.set(pi.id, pi);
  const q = (cs) => `https://dg-checkout.test/api/checkout/library-link?payment_intent=${pi.id}&client_secret=${encodeURIComponent(cs)}`;
  assert.deepEqual(await (await get(env, q(pi.client_secret), origin)).json(), { ready: false, status: "delivering" });
  await postEvent(env, eventFor("payment_intent.succeeded", pi));
  const ok = await (await get(env, q(pi.client_secret), origin)).json();
  assert.equal(ok.ready, true);
  assert.equal((await get(env, q(`${pi.id}_secret_wrong`), origin)).status, 404);
});

test("coexistence: two volumes share one library and contact; adding Vol 7 and then the $99 package lists every book once", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "fyonly@example.com" } })));
  const fyLinks = linksIn(await (await get(env, pageIn(sent[0].content[0].value))).text()).length;
  assert.equal(fyLinks, 23, "12 ebook files + 6 narration zips + 5 Vol 7 files");
  const email = "many@example.com";
  await postEvent(env, eventFor("payment_intent.succeeded", singleIntent(1, { metadata: { email } })));
  await postEvent(env, eventFor("payment_intent.succeeded", singleIntent(3, { metadata: { email } })));
  const { token } = await env.DG_CHECKOUT_DB.prepare("SELECT token FROM founding_year_libraries WHERE email = ?").bind(email).first();
  let html = await (await get(env, `https://library.test/${token}`)).text();
  assert.equal(linksIn(html).length, 6);
  assert.match(html, /1\. The Storm[\s\S]*3\. It/);
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ amount: 2995, metadata: { offer: "wysc-vol7-digital", offering: "digital_grandpa_vol7_digital_2026", sku: "PL7-WYSC-DIGITAL", email } })));
  html = await (await get(env, `https://library.test/${token}`)).text();
  assert.equal(linksIn(html).length, 11);
  assert.match(html, /<title>Your Digital Grandpa library<\/title>/);
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email } })));
  html = await (await get(env, `https://library.test/${token}`)).text();
  assert.equal(linksIn(html).length, fyLinks, "with the $99 package every book is listed once");
  assert.doesNotMatch(html, /\/files\/pl[1-7]s-/);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_libraries WHERE email = ?", email), 1);
  assert.equal((await contact(env, email)).tags, "porch-light-vol1-purchase,porch-light-vol3-purchase,porch-light-vol7-purchase,porch-light-founding-year-purchase");
});

test("migration 0010 mirrors 18 rows onto the same droplet files, is idempotent, and rolls back without touching founding-year or Vol 7 rows", async () => {
  const { env } = setup();
  const rows = (await env.DG_CHECKOUT_DB.prepare("SELECT s.file_key, s.product, s.active, s.object_key, f.object_key AS fy FROM founding_year_files s JOIN founding_year_files f ON f.file_key = 'pl' || s.book_no || '-' || substr(s.file_key, 6) WHERE s.file_key GLOB 'pl[1-6]s-*'").all()).results;
  assert.equal(rows.length, 18);
  for (const r of rows) { assert.equal(r.object_key, r.fy); assert.equal(r.product, `pl${r.file_key[2]}-single`); assert.equal(r.active, 1); }
  const before = await count(env, "SELECT COUNT(*) AS n FROM founding_year_files WHERE product IN ('founding-year', 'work-you-still-carry')");
  env.DG_CHECKOUT_DB.raw.exec(SINGLES);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_files WHERE file_key GLOB 'pl[1-6]s-*'"), 18);
  env.DG_CHECKOUT_DB.raw.exec(SINGLES_ROLLBACK);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_files WHERE file_key GLOB 'pl[1-6]s-*'"), 0);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_files WHERE product IN ('founding-year', 'work-you-still-carry')"), before);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM founding_year_files WHERE file_key GLOB 'pl7s-*'"), 5);
});
