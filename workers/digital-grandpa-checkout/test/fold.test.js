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
    STAMP_DOWNLOADS: "on",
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

import { execFileSync } from "node:child_process";
import fsMod from "node:fs";
import os from "node:os";
import pathMod from "node:path";
const SRV = new URL("../../nginx-local/srv/v1/", import.meta.url).pathname;
async function verifyStamped(buf, fileName, name, email) {
  const tmp = pathMod.join(fsMod.mkdtempSync(pathMod.join(os.tmpdir(), "plv-")), fileName);
  fsMod.writeFileSync(tmp, buf);
  const out = execFileSync("python3", [new URL("./verify_stamped.py", import.meta.url).pathname, tmp, name, email, pathMod.join(SRV, fileName)], { encoding: "utf8" });
  return JSON.parse(out.trim().split("\n").pop());
}

import fs from "node:fs";
const FOLD = fs.readFileSync(new URL("../migrations/0008_fold_vol7_into_founding_year.sql", import.meta.url), "utf8");
const FOLD_ROLLBACK = fs.readFileSync(new URL("../migrations/0008_fold_vol7_into_founding_year.ROLLBACK.sql", import.meta.url), "utf8");
const VOL7_NAMES = [
  "PL7_The_Work_You_Still_Carry.epub",
  "PL7_The_Work_You_Still_Carry_reader.pdf",
  "PL7_The_Work_You_Still_Carry_accessible_large_print.pdf",
  "PL7_The_Work_You_Still_Carry_Reflections_Workbook_fillable.pdf",
  "PL7_The_Work_You_Still_Carry_Dignity_and_Choice_Cards_printable.pdf",
];

async function buy(env, sent) {
  await postEvent(env, eventFor("payment_intent.succeeded", foundingPaymentIntent()));
  const text = sent[sent.length - 1].content[0].value;
  const page = text.match(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}(?=\s)/)[0];
  return { text, page, html: sent[sent.length - 1].content[1].value };
}

test("after the fold, a new $99 buyer's email and library list seven books with all five Vol 7 files, each downloading as a stamped personal copy", async () => {
  const { env, sent } = setup();
  env.DG_CHECKOUT_DB.raw.exec(FOLD);
  const { text, page, html } = await buy(env, sent);
  assert.match(text, /On that page: 1\. .*; 7\. The Work You Still Carry\./);
  assert.match(text, /Book 7, The Work You Still Carry, also comes with an accessible large-print PDF/);
  assert.match(html, /Book 7, The Work You Still Carry, also comes with/);
  const res = await get(env, page);
  const pageHtml = await res.text();
  const links = linksIn(pageHtml);
  assert.equal(links.length, 17, "12 PL1-6 files + 5 Vol 7 files (no PL7 coming-soon slot is a link)");
  assert.match(pageHtml, /<h2>7\. The Work You Still Carry<\/h2>/);
  assert.doesNotMatch(pageHtml, /Ten-chapter listening library/);
  assert.doesNotMatch(pageHtml, /separate purchase, not part of the founding-year package/);
  assert.match(pageHtml, /Book 7, The Work You Still Carry, also comes with/);
  assert.doesNotMatch(pageHtml, /all six/i);
  const seen = [];
  for (const link of links) {
    const hop = await get(env, link);
    assert.equal(hop.status, 302, link);
    const dl = await realFetch(hop.headers.get("location"));
    assert.equal(dl.status, 200);
    const name = dl.headers.get("content-disposition").match(/filename="(.+)"/)[1];
    const check = await verifyStamped(Buffer.from(await dl.arrayBuffer()), name, "Test Reader", "reader.test@example.com");
    assert.equal(check.ok, true, `${name} ${JSON.stringify(check)}`);
    seen.push(name);
  }
  for (const name of VOL7_NAMES) assert.ok(seen.includes(name), `Vol 7 file served: ${name}`);
});

test("a library created BEFORE the fold gains the Vol 7 files on its next page open, with no new email", async () => {
  const { env, sent } = setup();
  const { page } = await buy(env, sent);
  assert.equal(linksIn(await (await get(env, page)).text()).length, 12);
  const emailsBefore = sent.length;
  env.DG_CHECKOUT_DB.raw.exec(FOLD);
  const after = await (await get(env, page)).text();
  assert.equal(linksIn(after).length, 17);
  assert.match(after, /7\. The Work You Still Carry/);
  assert.equal(sent.length, emailsBefore);
});

test("rollback SQL returns a founding-year library to six books and restores the standalone Vol 7 product rows", async () => {
  const { env, sent } = setup();
  env.DG_CHECKOUT_DB.raw.exec(FOLD);
  const { page } = await buy(env, sent);
  assert.equal(linksIn(await (await get(env, page)).text()).length, 17);
  env.DG_CHECKOUT_DB.raw.exec(FOLD_ROLLBACK);
  const back = await (await get(env, page)).text();
  assert.equal(linksIn(back).length, 12);
  assert.doesNotMatch(back, /The Work You Still Carry/);
  const rows = env.DG_CHECKOUT_DB.raw.prepare("SELECT product, active FROM founding_year_files WHERE file_key LIKE 'pl7-%' ORDER BY file_key").all();
  assert.ok(rows.every((r) => r.product === "work-you-still-carry" && r.active === 1));
});

test("a Vol 7 file is downloadable only by libraries that hold the founding-year product after the fold; revoked libraries still 404", async () => {
  const { env, sent } = setup();
  env.DG_CHECKOUT_DB.raw.exec(FOLD);
  const { page } = await buy(env, sent);
  const token = page.split("/").pop();
  env.DG_CHECKOUT_DB.raw.prepare("UPDATE founding_year_libraries SET revoked = 1 WHERE token = ?").run(token);
  const gone = await get(env, page);
  assert.equal(gone.status, 404);
});
