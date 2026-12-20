// Sharing protection (staged 2026-11-30): personal stamp, per-file download limit, logging, heavy-use flags.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { makeD1, stripeSignatureHeader, foundingPaymentIntent, eventFor, startLocalNginx } from "./shims.js";

const nginx = startLocalNginx();
const WEBHOOK_SECRET = "whsec_fixture_only";
const realFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = realFetch; nginx.stop(); });

function setup(extra = {}) {
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.sendgrid.com/")) { sent.push(JSON.parse(init.body)); return new Response("", { status: 202 }); }
    if (u.startsWith(nginx.base)) return realFetch(url, init);
    if (u.includes("leadconnectorhq")) throw new Error("HighLevel must never be called");
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = {
    CHECKOUT_MODE: "test", ALLOWED_ORIGINS: "https://digitalgrandpa.org",
    STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_PUBLISHABLE_KEY: "pk_test_fixture", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    DG_CHECKOUT_DB: makeD1(), FILES_BASE_URL: nginx.base, FILES_LINK_SECRET: nginx.secret,
    DOWNLOAD_SIGNING_SECRET: "dl_fixture_secret", DELIVERY_BASE_URL: "https://library.test",
    SENDGRID_API_KEY: "SG.fixture", SENDGRID_FROM: "hello@digitalgrandpa.org", STAMP_DOWNLOADS: "on",
    ...extra,
  };
  return { env, sent };
}

async function buy(env, sent, email = "reader.test@example.com", name = "Test Reader") {
  const raw = JSON.stringify(eventFor("payment_intent.succeeded", foundingPaymentIntent({ metadata: { email, name } })));
  const res = await worker.fetch(new Request("https://dg-checkout.test/api/stripe-webhook", { method: "POST", body: raw, headers: { "stripe-signature": stripeSignatureHeader(raw, WEBHOOK_SECRET) } }), env);
  assert.equal(res.status, 200);
  const text = sent.at(-1).content[0].value;
  const token = text.match(/https:\/\/library\.test\/([A-Za-z0-9_-]{43})(?=\s)/)[1];
  return { token, page: `https://library.test/${token}` };
}

const linksIn = (text) => [...text.matchAll(/https:\/\/library\.test\/[A-Za-z0-9_-]{43}\/files\/[^\s"]+/g)].map((m) => m[0].replace(/&amp;/g, "&"));
const get = (env, url, ip = "203.0.113.10") => worker.fetch(new Request(url, { headers: { "cf-connecting-ip": ip, "user-agent": "test-agent" } }), env);
async function pageLinks(env, page) { return linksIn(await (await get(env, page)).text()); }
const linkFor = (links, key) => links.find((l) => l.includes(`/files/${key}?`));
// The email no longer carries file links, so tests that need a link for a spent file sign one directly.
const signedLink = async (env, page, key) => (await import("../src/delivery.js")).downloadUrl(env, page.split("/").pop(), key, 3600);
const q = (env, sql, ...args) => env.DG_CHECKOUT_DB.prepare(sql).bind(...args).all().then((r) => r.results);
// Push existing log rows outside the repeat window, as if each download happened on a different day.
const age = (env) => env.DG_CHECKOUT_DB.raw.exec("UPDATE founding_year_downloads SET downloaded_at = datetime('now', '-11 minutes')");

test("5 counted downloads per file, then a friendly limit page naming the support address; other files unaffected", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  for (let i = 1; i <= 5; i += 1) {
    const link = linkFor(await pageLinks(env, page), "pl1-epub");
    const res = await get(env, link);
    assert.equal(res.status, 302, `download ${i}`);
    age(env);
  }
  const sixth = await get(env, await signedLink(env, page, "pl1-epub"));
  assert.equal(sixth.status, 429);
  const html = await sixth.text();
  assert.match(html, /Download limit reached/);
  assert.match(html, /This file has reached its download limit\. If you've changed devices or need another copy, write <a [^>]+>support@beaconmomentum\.com<\/a> and we'll reset it\./);
  assert.match(html, /support@beaconmomentum\.com/);
  assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl1-reader-pdf"))).status, 302, "other files still work");
  const rows = await q(env, "SELECT outcome, COUNT(*) n FROM founding_year_downloads WHERE token = ? AND file_key = 'pl1-epub' GROUP BY outcome ORDER BY outcome", token);
  assert.deepEqual(rows.map((r) => [r.outcome, r.n]), [["limit", 1], ["ok", 5]]);
  const flags = await q(env, "SELECT reason, detail FROM founding_year_download_flags WHERE token = ?", token);
  assert.deepEqual(flags.map((f) => [f.reason, f.detail]), [["limit_reached", "pl1-epub"]]);
  // Library page shows the spent file without a button, and counts on the others.
  const lib = await (await get(env, page)).text();
  assert.match(lib, /dl off">EPUB[^<]*<\/span> <span class="size">This file has reached its download limit\. If you've changed devices or need another copy, write <a [^>]+>support@beaconmomentum\.com<\/a> and we'll reset it\./);
  assert.doesNotMatch(lib, /library is paused/, "a file limit alone never locks the library");
  assert.match(lib, /4 of 5 downloads left/); // the reader PDF
  assert.match(lib, /5 of 5 downloads left/);
  assert.match(lib, /Your EPUB and PDF copies carry your name\. Each file can be downloaded up to 5 times/);
});

test("double-clicks / resumes from the same network inside 10 minutes count once; a different network counts again", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  const link = linkFor(await pageLinks(env, page), "pl2-reader-pdf");
  for (let i = 0; i < 4; i += 1) assert.equal((await get(env, link, "198.51.100.7")).status, 302);
  assert.equal((await get(env, link, "203.0.114.8")).status, 302);
  const rows = await q(env, "SELECT outcome, COUNT(*) n FROM founding_year_downloads WHERE token = ? GROUP BY outcome ORDER BY outcome", token);
  assert.deepEqual(rows.map((r) => [r.outcome, r.n]), [["ok", 2], ["repeat", 3]]);
});

test("limit is configurable: worker var, per-buyer override, and 0 = unlimited", async () => {
  {
    const { env, sent } = setup({ DOWNLOAD_LIMIT_PER_FILE: "2" });
    const { page } = await buy(env, sent);
    for (let i = 0; i < 2; i += 1) { assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl3-epub"))).status, 302); age(env); }
    assert.equal((await get(env, await signedLink(env, page, "pl3-epub"))).status, 429);
    assert.match(sent[0].content[0].value, /up to 2 times/);
  }
  {
    const { env, sent } = setup({ DOWNLOAD_LIMIT_PER_FILE: "2" });
    const { token, page } = await buy(env, sent);
    env.DG_CHECKOUT_DB.raw.prepare("UPDATE founding_year_libraries SET download_limit = 4 WHERE token = ?").run(token);
    for (let i = 0; i < 4; i += 1) { assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl3-epub"))).status, 302); age(env); }
    assert.equal((await get(env, await signedLink(env, page, "pl3-epub"))).status, 429);
  }
  {
    const { env, sent } = setup({ DOWNLOAD_LIMIT_PER_FILE: "0" });
    const { page } = await buy(env, sent);
    for (let i = 0; i < 8; i += 1) { assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl3-epub"))).status, 302); age(env); }
    assert.doesNotMatch(await (await get(env, page)).text(), /downloads left/);
  }
});

test("SHARING_ACTION=flag: more than 3 distinct networks in 24 h raises one flag per day; 3 does not; raw IPs are never stored", async () => {
  const { env, sent } = setup({ SHARING_ACTION: "flag" });
  const { token, page } = await buy(env, sent);
  const links = await pageLinks(env, page);
  const keys = ["pl1-epub", "pl2-epub", "pl3-epub", "pl4-epub", "pl5-epub"];
  for (let i = 0; i < 3; i += 1) await get(env, linkFor(links, keys[i]), `198.51.${i + 1}.20`);
  await get(env, linkFor(links, keys[0]), "198.51.1.99"); // same /24 as the first: same network
  assert.equal((await q(env, "SELECT * FROM founding_year_download_flags WHERE token = ?", token)).length, 0);
  await get(env, linkFor(links, keys[3]), "2001:db8:aaaa:1::5");
  await get(env, linkFor(links, keys[4]), "2001:db8:bbbb::7");
  const flags = await q(env, "SELECT reason, detail, email FROM founding_year_download_flags WHERE token = ?", token);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].reason, "many_ips_24h");
  assert.equal(flags[0].email, "reader.test@example.com");
  assert.match(flags[0].detail, /^5 distinct networks, 0 providers, 6 download requests in 24h; countries unknown$/);
  const logged = await q(env, "SELECT ip_hash, user_agent FROM founding_year_downloads WHERE token = ?", token);
  assert.ok(logged.every((r) => /^[0-9a-f]{16}$/.test(r.ip_hash) && r.user_agent === "test-agent"));
  assert.ok(!JSON.stringify(logged).includes("198.51.") && !JSON.stringify(logged).includes("2001:db8"));
  // The report query in scripts/sharing-report.sql (2) finds this buyer.
  const report = await q(env, `SELECT l.email, COUNT(DISTINCT d.ip_hash) AS distinct_ips FROM founding_year_downloads d JOIN founding_year_libraries l ON l.token = d.token
    WHERE d.downloaded_at >= datetime('now', '-24 hours') AND d.ip_hash IS NOT NULL GROUP BY d.token HAVING COUNT(DISTINCT d.ip_hash) > 3`);
  assert.deepEqual(report.map((r) => ({ ...r })), [{ email: "reader.test@example.com", distinct_ips: 5 }]);
});

test("network key: IPv4 /24, IPv6 /48 (with :: expansion), privacy relays collapse to one network", async () => {
  const { networkKey } = await import("../src/delivery.js");
  assert.equal(networkKey("203.0.113.9", 7922), "v4:203.0.113");
  assert.equal(networkKey("2001:db8:12::1", 7922), networkKey("2001:0db8:0012:ffff::9", 7922));
  assert.notEqual(networkKey("2001:db8:12::1", 7922), networkKey("2001:db8:13::1", 7922));
  assert.equal(networkKey("2a09:bac5:c9b3:3ae6::5de:21", 13335), networkKey("2a09:bac1:76a1:6f10::23d:a3", 13335));
  assert.equal(networkKey("", 1), null);
});

test("a buyer on a privacy relay (rotating addresses) is not flagged and double-clicks still count once", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  const link = linkFor(await pageLinks(env, page), "pl4-epub");
  for (const ip of ["2a09:bac5:c9b3:3ae6::5de:21", "2a09:bac1:76a1:6f10::23d:a3", "2a09:bac5:c9b6:188c::272:2f", "2a09:bac5:c9b7:a0::10:4a9", "104.28.1.2"]) {
    const req = new Request(link, { headers: { "cf-connecting-ip": ip } });
    Object.defineProperty(req, "cf", { value: { asn: 13335, country: "US" } });
    assert.equal((await worker.fetch(req, env)).status, 302);
  }
  const rows = await q(env, "SELECT outcome, COUNT(*) n FROM founding_year_downloads WHERE token = ? GROUP BY outcome ORDER BY outcome", token);
  assert.deepEqual(rows.map((r) => [r.outcome, r.n]), [["ok", 1], ["repeat", 4]]);
  assert.equal((await q(env, "SELECT * FROM founding_year_download_flags WHERE token = ?", token)).length, 0);
});

test("revocation still wins: revoked library page and downloads stop at once, even under the limit", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  const link = linkFor(await pageLinks(env, page), "pl1-epub");
  env.DG_CHECKOUT_DB.raw.prepare("UPDATE founding_year_libraries SET revoked = 1 WHERE token = ?").run(token);
  assert.equal((await get(env, link)).status, 404);
  assert.equal((await get(env, page)).status, 404);
});

test("droplet stamper: personal copy per buyer; stripped, altered or swapped licences are refused", async () => {
  const { env, sent } = setup();
  const a = await buy(env, sent, "ann@example.com", "Ann Ã–sterberg");
  const b = await buy(env, sent, "bob@example.com", "Bob Example");
  const targetA = (await get(env, linkFor(await pageLinks(env, a.page), "pl1-reader-pdf"))).headers.get("location");
  const targetB = (await get(env, linkFor(await pageLinks(env, b.page), "pl1-reader-pdf"))).headers.get("location");
  const dlA = await realFetch(targetA);
  assert.equal(dlA.status, 200);
  const bufA = Buffer.from(await dlA.arrayBuffer());
  const bufB = Buffer.from(await (await realFetch(targetB)).arrayBuffer());
  assert.notDeepEqual(bufA, bufB, "each buyer gets a different file");
  // Range request (resume) on the cached personal copy.
  const part = await realFetch(targetA, { headers: { range: "bytes=0-99" } });
  assert.equal(part.status, 206);
  const swap = (target, fn) => { const c = new URL(target); fn(c); return c.toString(); };
  assert.equal((await realFetch(swap(targetA, (c) => { c.searchParams.delete("lic"); c.searchParams.delete("lsig"); }))).status, 403, "licence stripped");
  assert.equal((await realFetch(swap(targetA, (c) => c.searchParams.set("lic", new URL(targetB).searchParams.get("lic"))))).status, 403, "someone else's licence");
  assert.equal((await realFetch(swap(targetA, (c) => c.searchParams.set("lic", Buffer.from('{"n":"Nobody","e":"x@y.z"}').toString("base64url"))))).status, 403, "forged licence");
  assert.equal((await realFetch(swap(targetA, (c) => c.searchParams.set("lsig", "0".repeat(64))))).status, 403, "bad lsig");
  const help = await realFetch(swap(targetA, (c) => c.searchParams.delete("lic")));
  assert.match(await help.text(), /library page/, "refusals show the friendly link-help page");
});

test("narration zip is served as-is (not stamped) and still counts toward the limit", async () => {
  const { env, sent } = setup();
  env.DG_CHECKOUT_DB.raw.exec(`INSERT INTO founding_year_files (file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, sort_order)
    VALUES ('pl1-mp3-zip', 1, 'The Storm Navigator’s Guide', 'mp3', 'Narration (MP3 zip)', 'v1/The_Storm_Navigators_Guide_Narration_Bob_Burr.zip', 'The_Storm_Navigators_Guide_Narration_Bob_Burr.zip', 'application/zip', 1, 13)`);
  const { token, page } = await buy(env, sent);
  const target = (await get(env, linkFor(await pageLinks(env, page), "pl1-mp3-zip"))).headers.get("location");
  assert.doesNotMatch(target, /lic=/);
  const dl = await realFetch(target);
  assert.equal(dl.status, 200);
  const fs = await import("node:fs");
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), fs.readFileSync(new URL("../../nginx-local/srv/v1/The_Storm_Navigators_Guide_Narration_Bob_Burr.zip", import.meta.url)));
  assert.equal((await q(env, "SELECT COUNT(*) n FROM founding_year_downloads WHERE token = ? AND file_key = 'pl1-mp3-zip' AND outcome = 'ok'", token))[0].n, 1);
});

test("STAMP_DOWNLOADS off: links carry no licence (and the strict droplet stamper refuses them)", async () => {
  const { env, sent } = setup({ STAMP_DOWNLOADS: "off" });
  const { page } = await buy(env, sent);
  const target = (await get(env, linkFor(await pageLinks(env, page), "pl1-epub"))).headers.get("location");
  assert.doesNotMatch(target, /lic=/);
  assert.equal((await realFetch(target)).status, 403);
  assert.doesNotMatch(await (await get(env, page)).text(), /carry your name/);
});

test("pre-existing download rows (live v35 schema had no outcome) count as downloads after the migration", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  for (let i = 0; i < 5; i += 1) env.DG_CHECKOUT_DB.raw.prepare("INSERT INTO founding_year_downloads (token, file_key, downloaded_at) VALUES (?, 'pl6-epub', datetime('now','-2 days'))").run(token);
  assert.equal(linkFor(await pageLinks(env, page), "pl6-epub"), undefined, "page shows it as spent");
  assert.equal((await get(env, await signedLink(env, page, "pl6-epub"))).status, 429);
});

test("sharing lock: a 4th network in 24 h pauses the whole library with a kind note; one-line unlock restores it; earlier networks don't re-lock", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  const links = await pageLinks(env, page);
  const keys = ["pl1-epub", "pl2-epub", "pl3-epub", "pl4-epub", "pl5-epub"];
  for (let i = 0; i < 3; i += 1) assert.equal((await get(env, linkFor(links, keys[i]), `198.51.${i + 1}.20`)).status, 302);
  const fourth = await get(env, linkFor(links, keys[3]), "2001:db8:aaaa:1::5");
  assert.equal(fourth.status, 423, "the download that crosses the line is not served");
  const tipped = await q(env, "SELECT outcome FROM founding_year_downloads WHERE token = ? AND file_key = ?", token, keys[3]);
  assert.deepEqual(tipped.map((r) => r.outcome), ["limit"], "the refused download doesn't count toward that file's limit");
  const note = await fourth.text();
  assert.match(note, /Your library is paused/);
  assert.match(note, /paused for a quick check/);
  assert.match(note, /write <a [^>]+>support@beaconmomentum\.com<\/a> and we'll restore it/);
  assert.equal((await get(env, page)).status, 423, "library page shows the paused note");
  assert.equal((await get(env, linkFor(links, keys[0]), "198.51.1.20")).status, 423, "every file is paused, even from a known network");
  const lib = (await q(env, "SELECT locked_at, lock_reason FROM founding_year_libraries WHERE token = ?", token))[0];
  assert.ok(lib.locked_at);
  assert.match(lib.lock_reason, /^4 distinct networks/);
  const flags = await q(env, "SELECT reason, email FROM founding_year_download_flags WHERE token = ?", token);
  assert.deepEqual(flags.map((f) => [f.reason, f.email]), [["library_locked", "reader.test@example.com"]]);

  // Support unlock (scripts/sharing-report.sql "UNLOCK"): one line.
  env.DG_CHECKOUT_DB.raw.exec("UPDATE founding_year_downloads SET downloaded_at = datetime('now', '-1 minutes')");
  env.DG_CHECKOUT_DB.raw.prepare("UPDATE founding_year_libraries SET locked_at = NULL, lock_reason = NULL, unlocked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE email = ?").run("reader.test@example.com");
  assert.equal((await get(env, page)).status, 200);
  const fresh = await pageLinks(env, page);
  assert.equal((await get(env, linkFor(fresh, keys[4]), "192.0.2.50")).status, 302, "networks from before the unlock don't count again");
  assert.equal((await get(env, linkFor(fresh, keys[4]), "192.0.3.50")).status, 302);
  assert.equal((await get(env, linkFor(fresh, keys[4]), "192.0.4.50")).status, 302);
  assert.equal((await get(env, linkFor(fresh, keys[3]), "192.0.5.50")).status, 423, "a new pattern after the unlock locks again");
});

test("revoke stays separate from the lock: revoked = 404 'link not working', not the paused note", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  env.DG_CHECKOUT_DB.raw.prepare("UPDATE founding_year_libraries SET revoked = 1 WHERE token = ?").run(token);
  const res = await get(env, page);
  assert.equal(res.status, 404);
  assert.doesNotMatch(await res.text(), /paused/);
});

test("support reset: one line clears the count for one file or every file", async () => {
  const { env, sent } = setup({ DOWNLOAD_LIMIT_PER_FILE: "1" });
  const { token, page } = await buy(env, sent);
  assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl1-epub"))).status, 302);
  assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl2-epub"))).status, 302);
  env.DG_CHECKOUT_DB.raw.exec("UPDATE founding_year_downloads SET downloaded_at = datetime('now', '-11 minutes')");
  assert.equal((await get(env, await signedLink(env, page, "pl1-epub"))).status, 429);
  env.DG_CHECKOUT_DB.raw.prepare("INSERT INTO founding_year_download_resets (token, file_key, note) SELECT token, ?, 'support reset' FROM founding_year_libraries WHERE email = ?").run("pl1-epub", "reader.test@example.com");
  assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl1-epub"))).status, 302, "reset file works again");
  assert.equal((await get(env, await signedLink(env, page, "pl2-epub"))).status, 429, "other file still spent");
  env.DG_CHECKOUT_DB.raw.prepare("INSERT INTO founding_year_download_resets (token, file_key, note) SELECT token, '*', 'support reset' FROM founding_year_libraries WHERE email = ?").run("reader.test@example.com");
  assert.equal((await get(env, linkFor(await pageLinks(env, page), "pl2-epub"))).status, 302, "'*' resets every file");
  assert.match(await (await get(env, page)).text(), /1 of 1 downloads left|0 of 1/);
  void token;
});

test("owner-preview style library (download_limit = 0) is never locked, only flagged", async () => {
  const { env, sent } = setup();
  const { token, page } = await buy(env, sent);
  env.DG_CHECKOUT_DB.raw.prepare("UPDATE founding_year_libraries SET download_limit = 0 WHERE token = ?").run(token);
  const links = await pageLinks(env, page);
  for (let i = 0; i < 5; i += 1) assert.equal((await get(env, linkFor(links, "pl1-epub"), `198.51.${i + 1}.20`)).status, 302);
  assert.equal((await get(env, page)).status, 200);
  const flags = await q(env, "SELECT reason FROM founding_year_download_flags WHERE token = ?", token);
  assert.deepEqual(flags.map((f) => f.reason), ["many_ips_24h"]);
});
