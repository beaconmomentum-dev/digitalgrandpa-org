// Founding-year delivery: private per-buyer library page + expiring signed download links.
// Staged 2026-11-30 (droplet revision). Files live on the Beacon droplet in a private folder outside
// any web root. The worker checks the buyer's token, logs the download, then redirects to a
// 10-minute nginx secure_link URL on FILES_BASE_URL (files.digitalgrandpa.org).

export const EMAIL_LINK_TTL_SECONDS = 7 * 24 * 60 * 60; // links inside the email
export const PAGE_LINK_TTL_SECONDS = 24 * 60 * 60; // links minted each time the page is opened
export const FILE_LINK_TTL_SECONDS = 10 * 60; // droplet redirect links
export const SUPPORT_EMAIL = "support@beaconmomentum.com";
export const PUBLISHER_LINE = "Beacon Momentum LLC, Sheridan, Wyoming";

const encoder = new TextEncoder();

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newLibraryToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isLibraryToken(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signDownload(secret, token, fileKey, exp) {
  return hmacHex(secret, `fy-dl.v1.${token}.${fileKey}.${exp}`);
}

export async function downloadUrl(env, token, fileKey, ttlSeconds, nowSeconds = Math.floor(Date.now() / 1000)) {
  const exp = nowSeconds + ttlSeconds;
  const sig = await signDownload(env.DOWNLOAD_SIGNING_SECRET, token, fileKey, exp);
  return `${baseUrl(env)}/${token}/files/${encodeURIComponent(fileKey)}?exp=${exp}&sig=${sig}`;
}

export function baseUrl(env) {
  return String(env.DELIVERY_BASE_URL || "").replace(/\/$/, "");
}

export function libraryUrl(env, token) {
  return `${baseUrl(env)}/${token}`;
}

export function missingDeliveryConfig(env) {
  return ["DOWNLOAD_SIGNING_SECRET", "DELIVERY_BASE_URL", "FILES_BASE_URL", "FILES_LINK_SECRET"].filter((name) => !env[name]);
}

export async function ensureLibrary(env, email, name) {
  const existing = await env.DG_CHECKOUT_DB.prepare("SELECT token, revoked FROM founding_year_libraries WHERE email = ?").bind(email).first();
  if (existing?.token) return existing.token;
  const token = newLibraryToken();
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_libraries (email, token, name) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING",
  ).bind(email, token, name || "Reader").run();
  const row = await env.DG_CHECKOUT_DB.prepare("SELECT token FROM founding_year_libraries WHERE email = ?").bind(email).first();
  return row.token;
}

export async function activeFiles(env) {
  const result = await env.DG_CHECKOUT_DB.prepare(
    "SELECT file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, external_url, sort_order FROM founding_year_files WHERE active = 1 ORDER BY sort_order",
  ).all();
  return result.results || [];
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function sizeLabel(bytes) {
  if (!bytes) return "";
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function groupByBook(files) {
  const books = new Map();
  for (const file of files) {
    if (file.kind === "music_link") continue;
    if (!books.has(file.book_no)) books.set(file.book_no, { book_no: file.book_no, title: file.book_title, files: [] });
    books.get(file.book_no).files.push(file);
  }
  return [...books.values()].sort((a, b) => a.book_no - b.book_no);
}

async function withLinks(env, token, files, ttl, nowSeconds) {
  return Promise.all(files.map(async (file) => ({
    ...file,
    url: file.kind === "music_link" ? file.external_url : await downloadUrl(env, token, file.file_key, ttl, nowSeconds),
  })));
}

// ---------- email ----------

export async function buildDeliveryEmail(env, { name, token, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const files = await withLinks(env, token, await activeFiles(env), EMAIL_LINK_TTL_SECONDS, nowSeconds);
  const books = groupByBook(files);
  const hasMp3 = files.some((f) => f.kind === "mp3");
  const music = files.filter((f) => f.kind === "music_link");
  const page = libraryUrl(env, token);
  const first = String(name || "Reader").trim().split(/\s+/)[0] || "Reader";

  const lines = [
    `${first},`,
    "",
    "Thank you. Your payment for the Porch Light Library founding-year package is confirmed, and your books are ready.",
    "",
    "Your private library page (bookmark it, it's yours to keep):",
    page,
    "",
    "Everything is on that page, and anything we add later, like the narrations and the music, will show up there too. You won't need a new email or a new link.",
    "",
    "Direct downloads (these links work for 7 days; the library page always makes fresh ones):",
  ];
  for (const book of books) {
    lines.push("", `${book.book_no}. ${book.title}`);
    for (const file of book.files) lines.push(`   ${file.label}: ${file.url}`);
  }
  lines.push(
    "",
    "Which file should I use?",
    "- EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.",
    "- Reader PDF: the book as laid out for print. Good on a computer, and you can print it for yourself.",
    "",
    hasMp3 ? "Narrations: on your library page now." : "Narrations: I'm recording them in my own voice. Each one will appear on your library page as it's ready.",
    music.length ? `The music: ${music.map((m) => m.url).join("  ")}` : "The music: the album comes out December 23 on Spotify and Apple Music. The links will be on your library page that day.",
    "",
    "These files are for your own reading and listening. Please don't share the files or this link; if a friend would like the books, point them to digitalgrandpa.org.",
    "",
    `Trouble downloading? Reply to this email or write to ${SUPPORT_EMAIL} and a person will help.`,
    "If this package isn't a good fit, you can ask for a refund review within 14 days: https://digitalgrandpa.org/porch-light-policies.html#founding-year",
    "",
    "If you're in crisis in the United States, call or text 988, any hour.",
    "",
    "With gratitude,",
    "Bob Burr, Digital Grandpa",
    "",
    `Payment was processed by Stripe. Digital Grandpa does not receive or store card numbers. Publisher: ${PUBLISHER_LINE}.`,
  );

  const bookHtml = books.map((book) => `
      <tr><td style="padding:14px 0 4px;font:600 17px Georgia,serif;color:#1f2a37">${book.book_no}. ${escapeHtml(book.title)}</td></tr>
      ${book.files.map((file) => `<tr><td style="padding:2px 0 2px 14px;font:15px Arial,sans-serif"><a href="${escapeHtml(file.url)}" style="color:#9a5b13">${escapeHtml(file.label)}</a> <span style="color:#6b7280">${sizeLabel(file.size_bytes)}</span></td></tr>`).join("")}`).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f6f1e7">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f1e7"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;padding:28px">
    <tr><td style="font:15px/1.55 Arial,sans-serif;color:#1f2a37">
      <p style="font:600 13px Arial,sans-serif;letter-spacing:.08em;color:#9a5b13;text-transform:uppercase;margin:0 0 10px">The Porch Light Library · Founding year</p>
      <p>${escapeHtml(first)},</p>
      <p>Thank you. Your payment for the Porch Light Library founding-year package is confirmed, and your books are ready.</p>
      <p style="text-align:center;margin:22px 0"><a href="${escapeHtml(page)}" style="background:#1f2a37;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:6px;font-weight:600;display:inline-block">Open my library</a></p>
      <p>Bookmark that page. It's yours to keep, and anything we add later, like the narrations and the music, will show up there too. You won't need a new email or a new link.</p>
      <p style="margin-bottom:0"><strong>Direct downloads</strong> <span style="color:#6b7280">(these links work for 7 days; the library page always makes fresh ones)</span></p>
      <table role="presentation" cellpadding="0" cellspacing="0">${bookHtml}</table>
      <p style="margin-top:20px"><strong>Which file should I use?</strong><br>EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.<br>Reader PDF: the book as laid out for print. Good on a computer, and you can print it for yourself.</p>
      <p>${hasMp3 ? "<strong>Narrations:</strong> on your library page now." : "<strong>Narrations:</strong> I'm recording them in my own voice. Each one will appear on your library page as it's ready."}<br>
      ${music.length ? `<strong>The music:</strong> ${music.map((m) => `<a href="${escapeHtml(m.url)}">${escapeHtml(m.label)}</a>`).join(" · ")}` : "<strong>The music:</strong> the album comes out December 23 on Spotify and Apple Music. The links will be on your library page that day."}</p>
      <p>These files are for your own reading and listening. Please don't share the files or this link; if a friend would like the books, point them to <a href="https://digitalgrandpa.org">digitalgrandpa.org</a>.</p>
      <p>Trouble downloading? Reply to this email or write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and a person will help. If this package isn't a good fit, you can ask for a <a href="https://digitalgrandpa.org/porch-light-policies.html#founding-year">refund review</a> within 14 days.</p>
      <p>If you're in crisis in the United States, call or text 988, any hour.</p>
      <p>With gratitude,<br>Bob Burr, Digital Grandpa</p>
      <p style="font-size:12px;color:#6b7280;border-top:1px solid #eee;padding-top:12px">Payment was processed by Stripe. Digital Grandpa does not receive or store card numbers. Publisher: ${PUBLISHER_LINE}.</p>
    </td></tr></table></td></tr></table></body></html>`;

  return { subject: "Your Porch Light Library is ready", text: lines.join("\n"), html, libraryUrl: page, fileCount: files.length };
}

export async function sendDeliveryEmail(env, email, message) {
  if (!env.SENDGRID_API_KEY || !env.SENDGRID_FROM) return "skipped";
  const body = {
    personalizations: [{ to: [{ email }] }],
    from: { email: env.SENDGRID_FROM, name: "Digital Grandpa" },
    reply_to: { email: SUPPORT_EMAIL },
    subject: message.subject,
    content: [{ type: "text/plain", value: message.text }, { type: "text/html", value: message.html }],
    categories: ["porch-light-founding-year-delivery"],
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

// ---------- fulfillment (called from the signed webhook) ----------

export async function fulfillFoundingPurchase(env, { event, paymentIntent, email, name }) {
  const token = await ensureLibrary(env, email, name);
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_entitlements (payment_intent_id, email, amount, currency, event_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT(payment_intent_id) DO NOTHING",
  ).bind(paymentIntent.id, email, paymentIntent.amount, paymentIntent.currency, event.id).run();
  const entitlement = await env.DG_CHECKOUT_DB.prepare("SELECT email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
  if (entitlement?.email_status === "sent") return { token, email: "already-sent" };

  const message = await buildDeliveryEmail(env, { name, token });
  let status;
  try {
    const sandbox = paymentIntent.livemode === false && paymentIntent.metadata?.delivery_sandbox === "1";
    status = await sendDeliveryEmail(sandbox ? { ...env, SENDGRID_SANDBOX: "1" } : env, email, message);
  } catch (error) {
    await env.DG_CHECKOUT_DB.prepare("UPDATE founding_year_entitlements SET email_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE payment_intent_id = ?").bind(paymentIntent.id).run();
    throw error; // event is marked failed; Stripe retries; the same library token is reused.
  }
  const stored = status === "skipped" ? "skipped" : "sent";
  await env.DG_CHECKOUT_DB.prepare(
    "UPDATE founding_year_entitlements SET email_status = ?, email_sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE payment_intent_id = ?",
  ).bind(stored, paymentIntent.id).run();
  return { token, email: status };
}

// ---------- public routes ----------

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://digitalgrandpa.org; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function notFoundPage() {
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link not found</title><body style="font:16px/1.5 Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1f2a37"><h1 style="font-family:Georgia,serif">This link isn't working</h1><p>It may be mistyped or no longer active. Write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> with “Digital Grandpa founding-year package” in the subject and a person will send you a fresh link.</p></body>`, { status: 404, headers: PAGE_HEADERS });
}

async function libraryByToken(env, token) {
  if (!isLibraryToken(token)) return null;
  const row = await env.DG_CHECKOUT_DB.prepare("SELECT email, name, revoked FROM founding_year_libraries WHERE token = ?").bind(token).first();
  if (!row || row.revoked === 1) return null;
  return row;
}

export async function renderLibraryPage(env, token, nowSeconds = Math.floor(Date.now() / 1000)) {
  const library = await libraryByToken(env, token);
  if (!library) return notFoundPage();
  const files = await withLinks(env, token, await activeFiles(env), PAGE_LINK_TTL_SECONDS, nowSeconds);
  const books = groupByBook(files);
  const music = files.filter((f) => f.kind === "music_link");
  const hasMp3 = files.some((f) => f.kind === "mp3");
  const first = String(library.name || "Reader").trim().split(/\s+/)[0];
  const bookCards = books.map((book) => `
    <section class="book"><h2>${book.book_no}. ${escapeHtml(book.title)}</h2>
      <ul>${book.files.map((f) => `<li><a class="dl" href="${escapeHtml(f.url)}">${escapeHtml(f.label)}</a> <span class="size">${sizeLabel(f.size_bytes)}</span></li>`).join("")}</ul>
    </section>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Your Porch Light Library</title>
<style>
body{margin:0;background:#f6f1e7;color:#1f2a37;font:16px/1.55 Arial,Helvetica,sans-serif}
main{max-width:720px;margin:0 auto;padding:28px 18px 48px}
.kicker{font:600 12px Arial,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#9a5b13;margin:0}
h1{font:600 30px/1.2 Georgia,serif;margin:6px 0 10px}
h2{font:600 19px Georgia,serif;margin:0 0 6px}
.book,.panel{background:#fff;border-radius:10px;padding:16px 18px;margin:12px 0;box-shadow:0 1px 2px rgba(0,0,0,.06)}
ul{list-style:none;padding:0;margin:0}
li{margin:6px 0}
a.dl{display:inline-block;background:#1f2a37;color:#fff;text-decoration:none;padding:8px 14px;border-radius:6px;font-weight:600}
.size{color:#6b7280;font-size:14px;margin-left:6px}
.note{color:#4b5563;font-size:14px}
footer{color:#6b7280;font-size:13px;margin-top:26px;border-top:1px solid #e5dccb;padding-top:12px}
</style></head><body><main>
<p class="kicker">The Porch Light Library · Founding year</p>
<h1>Welcome, ${escapeHtml(first)}. Your library is ready.</h1>
<p>Bookmark this page. It's yours to keep, and new pieces of your package show up here as they're ready. Download buttons refresh each time you open the page.</p>
${bookCards}
<section class="panel"><h2>Coming to this page</h2>
<p>${hasMp3 ? "Narrations are listed with each book above." : "<strong>Narrations:</strong> I'm recording all six books in my own voice. Each one appears here, next to its book, as it's ready."}</p>
<p>${music.length ? `<strong>The music:</strong> ${music.map((m) => `<a href="${escapeHtml(m.url)}" rel="noopener">${escapeHtml(m.label)}</a>`).join(" · ")}` : "<strong>The music:</strong> the album comes out December 23 on Spotify and Apple Music. The links appear here that day."}</p>
</section>
<section class="panel"><h2>Which file should I use?</h2>
<p><strong>EPUB</strong> is best on a phone, tablet, Kindle (use Send to Kindle) or Apple Books. <strong>Reader PDF</strong> is the book as laid out for print; it's good on a computer and you can print it for yourself.</p>
<p class="note">These files are for your own reading and listening. Please don't share them or this page. If a friend would like the books, point them to <a href="https://digitalgrandpa.org">digitalgrandpa.org</a>.</p>
<p class="note">Trouble downloading? Write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and a person will help. Refund review within 14 days: <a href="https://digitalgrandpa.org/porch-light-policies.html#founding-year">reader policies</a>. If you're in crisis in the United States, call or text 988.</p>
</section>
<footer>Bob Burr, writing as Digital Grandpa · Publisher: ${PUBLISHER_LINE} · Payment processed by Stripe; Digital Grandpa does not store card numbers.</footer>
</main></body></html>`;
  return new Response(html, { status: 200, headers: PAGE_HEADERS });
}

// nginx secure_link: md5 = base64url(MD5("<expires><uri> <secret>")), matching
//   secure_link_md5 "$secure_link_expires$uri <secret>";
// MD5 is nginx's only built-in option; the link lives 10 minutes and is bound to one buyer path.
async function md5Base64Url(text) {
  const digest = await crypto.subtle.digest("MD5", encoder.encode(text)); // supported in Cloudflare Workers
  let binary = "";
  for (const b of new Uint8Array(digest)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function dropletFileUrl(env, token, objectKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  const expires = nowSeconds + FILE_LINK_TTL_SECONDS;
  const uri = `/pl/${token}/${objectKey}`;
  const md5 = await md5Base64Url(`${expires}${uri} ${env.FILES_LINK_SECRET}`);
  return `${String(env.FILES_BASE_URL).replace(/\/$/, "")}${uri}?md5=${md5}&expires=${expires}`;
}

export async function serveDownload(env, request, token, fileKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  const url = new URL(request.url);
  const exp = Number(url.searchParams.get("exp"));
  const sig = url.searchParams.get("sig") || "";
  if (!isLibraryToken(token) || !/^[a-z0-9-]{1,64}$/.test(fileKey) || !Number.isInteger(exp)) return notFoundPage();
  const expected = await signDownload(env.DOWNLOAD_SIGNING_SECRET, token, fileKey, exp);
  if (!safeEqualHex(expected, sig)) return new Response("Invalid link", { status: 403, headers: { "cache-control": "no-store" } });
  const library = await libraryByToken(env, token);
  if (!library) return notFoundPage();
  if (exp < nowSeconds) {
    // Expired: send the buyer to their library page, which mints fresh links.
    return new Response(null, { status: 302, headers: { location: libraryUrl(env, token), "cache-control": "no-store" } });
  }
  const file = await env.DG_CHECKOUT_DB.prepare(
    "SELECT object_key, download_name, content_type, size_bytes FROM founding_year_files WHERE file_key = ? AND active = 1 AND object_key IS NOT NULL",
  ).bind(fileKey).first();
  if (!file) return notFoundPage();
  if (!/^v[0-9]+\/[A-Za-z0-9_.-]+$/.test(file.object_key) || file.object_key.includes("..")) return notFoundPage();
  await env.DG_CHECKOUT_DB.prepare("INSERT INTO founding_year_downloads (token, file_key) VALUES (?, ?)").bind(token, fileKey).run();
  const location = await dropletFileUrl(env, token, file.object_key, nowSeconds);
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
}
