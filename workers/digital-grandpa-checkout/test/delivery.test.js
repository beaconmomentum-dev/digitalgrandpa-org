import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../src/index.js";
import { makeD1, stripeSignatureHeader, foundingPaymentIntent, eventFor, startLocalNginx } from "./shims.js";

const nginx = startLocalNginx();

const WEBHOOK_SECRET = "whsec_fixture_only";
const realFetch = globalThis.fetch;

function setup({ sendgridStatus = 202, withSendgrid = true } = {}) {
  const sent = [];
  const stripeObjects = new Map();
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.sendgrid.com/")) {
      sent.push(JSON.parse(init.body));
      return new Response("", { status: sendgridStatus });
    }
    if (u.startsWith("https://api.stripe.com/v1/payment_intents/")) {
      const id = u.split("/").pop();
      const pi = stripeObjects.get(id);
      return pi ? Response.json(pi) : Response.json({ error: { type: "invalid_request_error" } }, { status: 404 });
    }
    if (u.startsWith(nginx.base)) return realFetch(url, init);
    if (u.includes("leadconnectorhq")) throw new Error("HighLevel must never be called by founding-year delivery");
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = {
    CHECKOUT_MODE: "test",
    ALLOWED_ORIGINS: "https://digitalgrandpa.org",
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_PUBLISHABLE_KEY: "pk_test_fixture",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    DG_CHECKOUT_DB: makeD1(),
    FILES_BASE_URL: nginx.base,
    FILES_LINK_SECRET: nginx.secret,
    DOWNLOAD_SIGNING_SECRET: "dl_fixture_secret",
    DELIVERY_BASE_URL: "https://library.test",
    ...(withSendgrid ? { SENDGRID_API_KEY: "SG.fixture", SENDGRID_FROM: "hello@digitalgrandpa.org" } : {}),
  };
  return { env, sent, stripeObjects };
}

async function postEvent(env, event, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(event);
  const req = new Request("https://dg-checkout.test/api/stripe-webhook", { method: "POST", body: raw, headers: { "stripe-signature": stripeSignatureHeader(raw, secret) } });
  return worker.fetch(req, env);
}

const get = (env, url, headers = {}) => worker.fetch(new Request(url, { headers }), env);
const linksIn = (text) => [...text.matchAll(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}\/files\/[^\s"]+/g)].map((m) => m[0].replace(/&amp;/g, "&"));

test.after(() => { globalThis.fetch = realFetch; nginx.stop(); });

test("signed checkout success creates one library, one contact and one email with 12 links", async () => {
  const { env, sent } = setup();
  const pi = foundingPaymentIntent();
  const res = await postEvent(env, eventFor("payment_intent.succeeded", pi));
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  const mail = sent[0];
  assert.equal(mail.personalizations[0].to[0].email, "reader.test@example.com");
  assert.equal(mail.subject, "Your Porch Light Library is ready");
  const text = mail.content.find((c) => c.type === "text/plain").value;
  assert.equal(linksIn(text).length, 12);
  assert.match(text, /https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s|$)/);
  assert.doesNotMatch(text + mail.content[1].value, /Greylock/i);
  const contact = await env.DG_CHECKOUT_DB.prepare("SELECT tags FROM founding_year_contacts WHERE email = ?").bind("reader.test@example.com").first();
  assert.equal(contact.tags, "porch-light-founding-year-purchase");
  const ent = await env.DG_CHECKOUT_DB.prepare("SELECT email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(pi.id).first();
  assert.equal(ent.email_status, "sent");
});

test("webhook retries and replays never send a second email", async () => {
  const { env, sent } = setup();
  const pi = foundingPaymentIntent();
  const ev = eventFor("payment_intent.succeeded", pi);
  assert.equal((await postEvent(env, ev)).status, 200);
  const replay = await postEvent(env, ev);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).duplicate, true);
  // A different event id for the same PaymentIntent (Stripe can resend) still does not re-send.
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", pi))).status, 200);
  assert.equal(sent.length, 1);
  const libs = await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_libraries").first();
  assert.equal(libs.n, 1);
});

test("bad or missing signature is rejected and nothing is recorded", async () => {
  const { env, sent } = setup();
  const res = await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent()), "whsec_wrong");
  assert.equal(res.status, 400);
  assert.equal(sent.length, 0);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_contacts").first()).n, 0);
});

test("wrong amount or wrong mode grants nothing", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ amount: 100 })));
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { checkout_mode: "live" } })));
  assert.equal(sent.length, 0);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_entitlements").first()).n, 0);
});

test("failed payment saves the contact tagged failed-authorization and sends no files", async () => {
  const { env, sent } = setup();
  const pi = foundingPaymentIntent({ status: "requires_payment_method", metadata: { email: "Declined.Test@Example.com", name: "Declined Test" } });
  const res = await postEvent(env, eventFor("payment_intent.payment_failed", pi));
  assert.equal(res.status, 200);
  assert.equal(sent.length, 0);
  const c = await env.DG_CHECKOUT_DB.prepare("SELECT tags FROM founding_year_contacts WHERE email = ?").bind("declined.test@example.com").first();
  assert.equal(c.tags, "failed-authorization");
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_libraries").first()).n, 0);
});

test("same email buying after a failure keeps one contact and one library", async () => {
  const { env, sent } = setup();
  const meta = { email: "again@example.com", name: "Again" };
  await postEvent(env, eventFor("payment_intent.payment_failed", foundingPaymentIntent({ status: "requires_payment_method", metadata: meta })));
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: meta })));
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { ...meta, email: "AGAIN@example.com" } })));
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_contacts").first()).n, 1);
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_libraries").first()).n, 1);
  const c = await env.DG_CHECKOUT_DB.prepare("SELECT tags FROM founding_year_contacts").first();
  assert.deepEqual(c.tags.split(",").sort(), ["failed-authorization", "porch-light-founding-year-purchase"]);
  assert.equal(sent.length, 2); // one receipt per payment, same library link in both
  const urlA = sent[0].content[0].value.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  const urlB = sent[1].content[0].value.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  assert.equal(urlA, urlB);
});

test("SendGrid failure returns 500 so Stripe retries; retry reuses the same library and sends once", async () => {
  const { env, sent } = setup({ sendgridStatus: 500 });
  const pi = foundingPaymentIntent();
  const ev = eventFor("payment_intent.succeeded", pi);
  assert.equal((await postEvent(env, ev)).status, 500);
  const tokenBefore = (await env.DG_CHECKOUT_DB.prepare("SELECT token FROM founding_year_libraries").first()).token;
  // Fix SendGrid and retry the same event (Stripe's automatic retry).
  const ok = setup();
  assert.equal((await postEvent(env, ev)).status, 200);
  const tokenAfter = (await env.DG_CHECKOUT_DB.prepare("SELECT token FROM founding_year_libraries").first()).token;
  assert.equal(tokenBefore, tokenAfter);
  assert.equal(ok.sent.length, 1);
  assert.equal(sent.length, 1); // the one failed attempt
});

test("missing delivery config fails the event (retryable) instead of silently sending nothing", async () => {
  const { env, sent } = setup();
  delete env.FILES_LINK_SECRET;
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent()))).status, 500);
  assert.equal(sent.length, 0);
});

test("library page lists all 12 files, and every link downloads the exact file", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent()));
  const text = sent[0].content[0].value;
  const page = text.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  const res = await get(env, page);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  const html = await res.text();
  const links = linksIn(html);
  assert.equal(links.length, 12);
  for (const title of ["Storm Navigator", "Turn the Page", "Little Things", "Decisive Action", "Digital Focus", "Circle of Influence"]) assert.match(html, new RegExp(title));
  const fs = await import("node:fs");
  const expected = Object.fromEntries(fs.readFileSync(new URL("../droplet/final-buyer-sha256.txt", import.meta.url), "utf8").trim().split("\n").map((l) => { const [h, p] = l.split(/\s+/); return [p.split("/").pop(), h]; }));
  for (const link of links) {
    const hop = await get(env, link);
    assert.equal(hop.status, 302, link);
    const target = hop.headers.get("location");
    assert.match(target, /^http:\/\/127\.0\.0\.1:8797\/pl\/[A-Za-z0-9_-]{43}\/v1\/PL\d_[A-Za-z_]+(_reader\.pdf|\.epub)\?md5=[A-Za-z0-9_-]{22}&expires=\d+$/);
    const dl = await realFetch(target);
    assert.equal(dl.status, 200, target);
    assert.equal(dl.headers.get("cache-control"), "private, no-store");
    const name = dl.headers.get("content-disposition").match(/filename="(.+)"/)[1];
    const buf = Buffer.from(await dl.arrayBuffer());
    assert.equal(crypto.createHash("sha256").update(buf).digest("hex"), expected[name], name);
  }
  assert.equal((await env.DG_CHECKOUT_DB.prepare("SELECT COUNT(*) n FROM founding_year_downloads").first()).n, 12);
});

test("tampered, cross-buyer, expired and revoked links are refused", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "a@example.com" } })));
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "b@example.com" } })));
  const linkA = linksIn(sent[0].content[0].value)[0];
  const tokenB = sent[1].content[0].value.match(/https:\/\/library\.test\/([A-Za-z0-9_-]{43})(?=\s)/)[1];
  assert.equal((await get(env, linkA.replace(/sig=[0-9a-f]+/, "sig=" + "0".repeat(64)))).status, 403);
  assert.equal((await get(env, linkA.replace(/library\.test\/[^/]+\//, `library.test/${tokenB}/`))).status, 403);
  assert.equal((await get(env, linkA.replace(/pl1-epub/, "pl2-epub"))).status, 403);
  // expired: correctly signed but in the past -> redirect to the library page
  const { signDownload } = await import("../src/delivery.js");
  const tokenA = sent[0].content[0].value.match(/https:\/\/library\.test\/([A-Za-z0-9_-]{43})(?=\s)/)[1];
  const exp = Math.floor(Date.now() / 1000) - 10;
  const sig = await signDownload(env.DOWNLOAD_SIGNING_SECRET, tokenA, "pl1-epub", exp);
  const expired = await get(env, `https://library.test/${tokenA}/files/pl1-epub?exp=${exp}&sig=${sig}`);
  assert.equal(expired.status, 302);
  assert.equal(expired.headers.get("location"), `https://library.test/${tokenA}`);
  await env.DG_CHECKOUT_DB.prepare("UPDATE founding_year_libraries SET revoked = 1 WHERE token = ?").bind(tokenA).run();
  assert.equal((await get(env, linkA)).status, 404);
  assert.equal((await get(env, `https://library.test/${tokenA}`)).status, 404);
  assert.equal((await get(env, "https://library.test/not-a-token")).status, 404);
});

test("files added later (MP3, music) appear on the same page without any new email", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent()));
  const page = sent[0].content[0].value.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  await env.DG_CHECKOUT_DB.prepare("INSERT INTO founding_year_files (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, sort_order) VALUES ('pl1-mp3', 1, 'The Storm Navigator’s Guide', 'mp3', 'MP3 narration (read by Bob)', 'v1/PL1.mp3', 'PL1.mp3', 'audio/mpeg', 13)").run();
  await env.DG_CHECKOUT_DB.prepare("INSERT INTO founding_year_files (file_key, book_no, book_title, kind, label, external_url, sort_order) VALUES ('music-spotify', 0, 'Music', 'music_link', 'Listen on Spotify', 'https://open.spotify.com/album/example', 900)").run();
  const html = await (await get(env, page)).text();
  assert.equal(linksIn(html).length, 13);
  assert.match(html, /MP3 narration \(read by Bob\)/);
  assert.match(html, /open\.spotify\.com\/album\/example/);
  assert.equal(sent.length, 1);
});

test("thank-you lookup needs the matching client secret and returns the library link only after the webhook", async () => {
  const { env, stripeObjects } = setup();
  const pi = foundingPaymentIntent();
  stripeObjects.set(pi.id, pi);
  const origin = { origin: "https://digitalgrandpa.org" };
  const q = (cs) => `https://dg-checkout.test/api/checkout/library-link?payment_intent=${pi.id}&client_secret=${encodeURIComponent(cs)}`;
  assert.deepEqual(await (await get(env, q(pi.client_secret), origin)).json(), { ready: false, status: "delivering" });
  await postEvent(env, eventFor("payment_intent.succeeded", pi));
  const ok = await (await get(env, q(pi.client_secret), origin)).json();
  assert.equal(ok.ready, true);
  assert.match(ok.url, /^https:\/\/library\.test\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await get(env, q(`${pi.id}_secret_wrong`), origin)).status, 404);
  assert.equal((await get(env, q(pi.client_secret), { origin: "https://evil.example" })).status, 403);
});

test("the $297 path is untouched: it still ignores founding-year events and requires its own config", async () => {
  const { env } = setup();
  const res = await worker.fetch(new Request("https://dg-checkout.test/api/checkout/config", { headers: { origin: "https://digitalgrandpa.org" } }), env);
  const body = await res.json();
  assert.equal(body.amount, 29700);
  assert.equal(body.ready, false); // HighLevel config absent in this harness
});

test("droplet nginx refuses tampered, re-pointed, cross-buyer, expired and unsigned file URLs", async () => {
  const { env, sent } = setup();
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "x@example.com" } })));
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "y@example.com" } })));
  const tokenY = sent[1].content[0].value.match(/https:\/\/library\.test\/([A-Za-z0-9_-]{43})(?=\s)/)[1];
  const target = (await get(env, linksIn(sent[0].content[0].value)[0])).headers.get("location");
  assert.equal((await realFetch(target)).status, 200);
  const u = new URL(target);
  const swap = (fn) => { const c = new URL(target); fn(c); return c.toString(); };
  assert.equal((await realFetch(swap((c) => c.searchParams.set("md5", "A".repeat(22))))).status, 403, "tampered md5");
  assert.equal((await realFetch(swap((c) => c.searchParams.set("expires", String(Number(u.searchParams.get("expires")) + 3600))))).status, 403, "extended expiry");
  assert.equal((await realFetch(swap((c) => { c.pathname = c.pathname.replace(/PL1_Storm_Navigators_Guide\.epub$/, "PL2_Turn_the_Page.epub"); }))).status, 403, "other file");
  assert.equal((await realFetch(swap((c) => { c.pathname = c.pathname.replace(/\/pl\/[^/]+\//, `/pl/${tokenY}/`); }))).status, 403, "other buyer");
  assert.equal((await realFetch(`${nginx.base}${u.pathname}`)).status, 403, "unsigned");
  assert.equal((await realFetch(`${nginx.base}/pl/${tokenY}/v1/../v1/PL1_Storm_Navigators_Guide.epub`)).status, 403, "path games (client normalises ../, then it is unsigned)");
  assert.equal((await realFetch(`${nginx.base}/`)).status, 404, "no index");
  // correctly signed but already expired
  const { dropletFileUrl } = await import("../src/delivery.js");
  const tokenX = u.pathname.split("/")[2];
  const old = await dropletFileUrl(env, tokenX, "v1/PL1_Storm_Navigators_Guide.epub", Math.floor(Date.now() / 1000) - 3600);
  const gone = await realFetch(old);
  assert.equal(gone.status, 410, "expired");
  assert.match(await gone.text(), /library page/);
});

test("library host serves only library routes", async () => {
  const { env } = setup();
  const root = await get(env, "https://library.test/");
  assert.equal(root.status, 302);
  assert.equal(root.headers.get("location"), "https://digitalgrandpa.org/founding-year");
  assert.equal((await worker.fetch(new Request("https://library.test/api/stripe-webhook", { method: "POST", body: "{}" }), env)).status, 405);
  assert.equal((await get(env, "https://library.test/api/checkout/config")).status, 404);
  assert.match(await (await get(env, "https://library.test/robots.txt")).text(), /Disallow: \//);
});

test("operator e2e secret works only for flagged test-mode events and forces SendGrid sandbox", async () => {
  const { env, sent } = setup();
  env.E2E_WEBHOOK_SECRET = "whsec_e2e_only";
  const flagged = foundingPaymentIntent({ livemode: false, metadata: { delivery_sandbox: "1", email: "e2e@example.com" } });
  const ev = eventFor("payment_intent.succeeded", flagged);
  assert.equal((await postEvent(env, ev, "whsec_e2e_only")).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].mail_settings.sandbox_mode.enable, true);
  // Same secret, unflagged event: refused.
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "nope@example.com" } })), "whsec_e2e_only")).status, 400);
  // Flagged but livemode true: refused.
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ livemode: true, metadata: { delivery_sandbox: "1" } })), "whsec_e2e_only")).status, 400);
  // Secret removed: refused.
  delete env.E2E_WEBHOOK_SECRET;
  assert.equal((await postEvent(env, eventFor("payment_intent.succeeded", flagged), "whsec_e2e_only")).status, 400);
  // Real secret path still never sandboxes a normal purchase.
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email: "real@example.com" } })));
  assert.equal(sent.at(-1).mail_settings, undefined);
});
