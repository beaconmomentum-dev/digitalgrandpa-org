// Founding-year delivery: private per-buyer library page + expiring signed download links.
// Staged 2026-11-30 (droplet revision). Files live on the Beacon droplet in a private folder outside
// any web root. The worker checks the buyer's token, logs the download, then redirects to a
// 10-minute nginx secure_link URL on FILES_BASE_URL (files.digitalgrandpa.org).

export const EMAIL_LINK_TTL_SECONDS = 7 * 24 * 60 * 60; // links inside the email
export const PAGE_LINK_TTL_SECONDS = 24 * 60 * 60; // links minted each time the page is opened
export const FILE_LINK_TTL_SECONDS = 10 * 60; // droplet redirect links
export const SUPPORT_EMAIL = "support@beaconmomentum.com";
export const PUBLISHER_LINE = "Beacon Momentum LLC, Sheridan, Wyoming";
// Sharing protection (staged 2026-11-30). Each can be changed with a worker var, no code change.
export const DEFAULT_DOWNLOAD_LIMIT = 5; // DOWNLOAD_LIMIT_PER_FILE; "0" = unlimited
export const DEFAULT_REPEAT_WINDOW_MINUTES = 10; // DOWNLOAD_REPEAT_WINDOW_MINUTES: same file + same IP inside this window counts once
export const DEFAULT_HEAVY_USE_IPS = 3; // HEAVY_USE_DISTINCT_IPS: lock (or flag) when a library is used from MORE than this many networks in 24 h
// Bob-approved buyer wording (2026-11-30).
export const FILE_LIMIT_NOTE = "This file has reached its download limit. If you've changed devices or need another copy, write support@beaconmomentum.com and we'll reset it.";
const FILE_LIMIT_NOTE_HTML = FILE_LIMIT_NOTE.replace("support@beaconmomentum.com", '<a href="mailto:support@beaconmomentum.com?subject=Porch%20Light%20download%20reset">support@beaconmomentum.com</a>');
export const LIBRARY_PAUSED_NOTE = "Your library is paused for a quick check. We noticed downloads from more places than usual in a short time, so we paused it to keep your copy safe. If that was you (a new phone, a trip, a different network), write support@beaconmomentum.com and we'll restore it.";
const BOOK7_EXTRAS = "Book 7, The Work You Still Carry, also comes with an accessible large-print PDF, a fillable reflections workbook, and printable Dignity and Choice cards.";
const STAMPED_KINDS = new Set(["epub", "reader_pdf"]);

function intVar(value, fallback) {
  const n = Number.parseInt(String(value ?? ""), 10);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

export function downloadLimitFor(env, library) {
  if (library && Number.isInteger(library.download_limit) && library.download_limit >= 0) return library.download_limit;
  return intVar(env.DOWNLOAD_LIMIT_PER_FILE, DEFAULT_DOWNLOAD_LIMIT);
}

export function sharingNote(env, limit) {
  const parts = [];
  if (stampingOn(env)) parts.push("Your EPUB and PDF copies carry your name.");
  if (limit > 0) parts.push(`Each file can be downloaded up to ${limit} times, so save a copy once it's on your device.`);
  return parts.join(" ");
}

// "lock" (default): sharing pattern pauses the whole library. "flag": record it only.
export function sharingAction(env) {
  return String(env.SHARING_ACTION || "lock").toLowerCase() === "flag" ? "flag" : "lock";
}

export function stampingOn(env) {
  return ["on", "true", "1"].includes(String(env.STAMP_DOWNLOADS || "").toLowerCase());
}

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

export const PRODUCT_FOUNDING = "founding-year";
export const PRODUCT_WYSC = "work-you-still-carry";
// Volumes 1-6 sold one at a time: product "pl<N>-single", files are the pl<N>s-* mirror rows (migration 0010).
export function singleVolumeProduct(volume) {
  return `pl${volume}-single`;
}
export function isSingleVolumeProduct(product) {
  return /^pl[1-6]-single$/.test(String(product || ""));
}

function fileIsReady(file) {
  return Number(file?.available ?? 1) === 1 && Boolean(file?.object_key);
}

export async function entitledProducts(env, email) {
  const result = await env.DG_CHECKOUT_DB.prepare(
    "SELECT DISTINCT product FROM founding_year_entitlements WHERE email = ?",
  ).bind(email).all();
  const products = [...new Set((result.results || []).map((row) => row.product).filter(Boolean))];
  return products.length ? products : [PRODUCT_FOUNDING];
}

export async function activeFiles(env, email = null, product = null) {
  const columns = "file_key, book_no, book_title, kind, label, object_key, download_name, content_type, size_bytes, external_url, sort_order, product, available";
  let sql = `SELECT ${columns} FROM founding_year_files WHERE active = 1`;
  const params = [];
  if (product) {
    sql += " AND product = ?";
    params.push(product);
  } else if (email) {
    const products = await entitledProducts(env, email);
    sql += ` AND product IN (${products.map(() => "?").join(",")})`;
    params.push(...products);
    // The standalone rows (pl1s-* … pl7s-*) mirror founding-year files. A library that also holds the founding-year package lists each book once.
    if (products.includes(PRODUCT_FOUNDING) && products.length > 1) sql += " AND file_key NOT GLOB 'pl[1-7]s-*'";
  } else {
    sql += " AND product = ?";
    params.push(PRODUCT_FOUNDING);
  }
  sql += " ORDER BY sort_order";
  const statement = env.DG_CHECKOUT_DB.prepare(sql);
  const result = await (params.length ? statement.bind(...params) : statement).all();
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
    const key = `${file.product || PRODUCT_FOUNDING}:${file.book_no}`;
    if (!books.has(key)) books.set(key, { book_no: file.book_no, title: file.book_title, product: file.product || PRODUCT_FOUNDING, files: [] });
    books.get(key).files.push(file);
  }
  const rank = (product) => (product === PRODUCT_FOUNDING ? 0 : product === PRODUCT_WYSC ? 2 : 1);
  return [...books.values()].sort((a, b) => {
    if (rank(a.product) !== rank(b.product)) return rank(a.product) - rank(b.product);
    return a.book_no - b.book_no;
  });
}

async function withLinks(env, token, files, ttl, nowSeconds) {
  return Promise.all(files.map(async (file) => ({
    ...file,
    url: file.kind === "music_link"
      ? file.external_url
      : fileIsReady(file)
        ? await downloadUrl(env, token, file.file_key, ttl, nowSeconds)
        : null,
  })));
}

// ---------- email ----------

export async function buildDeliveryEmail(env, { name, token, email = null, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const files = await activeFiles(env, email, PRODUCT_FOUNDING);
  const books = groupByBook(files);
  const hasMp3 = files.some((f) => f.kind === "mp3");
  const hasBook7 = books.some((book) => book.book_no === 7);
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
    `On that page: ${books.map((book) => `${book.book_no}. ${book.title}`).join("; ")}.`,
  ];
  lines.push(
    "",
    "Which file should I use?",
    "- EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.",
    "- Reader PDF: the book as laid out for print. Good on a computer, and you can print it for yourself.",
    ...(hasBook7 ? [`- ${BOOK7_EXTRAS}`] : []),
    "",
    hasMp3 ? "Narrations: on your library page now." : "Narrations: I'm recording them in my own voice. Each one will appear on your library page as it's ready.",
    music.length ? `The music: ${music.map((m) => m.external_url).join("  ")}` : "The music: the album comes out December 23 on Spotify and Apple Music. The links will be on your library page that day.",
    "",
    "These files are for your own reading and listening. Please don't share the files or this link; if a friend would like the books, point them to digitalgrandpa.org.",
    ...(sharingNote(env, downloadLimitFor(env, null)) ? [sharingNote(env, downloadLimitFor(env, null))] : []),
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

  // Delivery email links only to the library page (no direct file links), so download counts and
  // the personal stamp always go through the page. Approved by Bob 2026-11-30.
  const bookHtml = books.map((book) => `<li>${book.book_no}. ${escapeHtml(book.title)}</li>`).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f6f1e7">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f1e7"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;padding:28px">
    <tr><td style="font:15px/1.55 Arial,sans-serif;color:#1f2a37">
      <p style="font:600 13px Arial,sans-serif;letter-spacing:.08em;color:#9a5b13;text-transform:uppercase;margin:0 0 10px">The Porch Light Library · Founding year</p>
      <p>${escapeHtml(first)},</p>
      <p>Thank you. Your payment for the Porch Light Library founding-year package is confirmed, and your books are ready.</p>
      <p style="text-align:center;margin:22px 0"><a href="${escapeHtml(page)}" style="background:#1f2a37;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:6px;font-weight:600;display:inline-block">Open my library</a></p>
      <p>Bookmark that page. It's yours to keep, and anything we add later, like the narrations and the music, will show up there too. You won't need a new email or a new link.</p>
      <p style="margin-bottom:0"><strong>On your library page</strong></p>
      <ul style="margin-top:4px">${bookHtml}</ul>
      <p style="margin-top:20px"><strong>Which file should I use?</strong><br>EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.<br>Reader PDF: the book as laid out for print. Good on a computer, and you can print it for yourself.${hasBook7 ? `<br>${BOOK7_EXTRAS}` : ""}</p>
      <p>${hasMp3 ? "<strong>Narrations:</strong> on your library page now." : "<strong>Narrations:</strong> I'm recording them in my own voice. Each one will appear on your library page as it's ready."}<br>
      ${music.length ? `<strong>The music:</strong> ${music.map((m) => `<a href="${escapeHtml(m.external_url)}">${escapeHtml(m.label)}</a>`).join(" · ")}` : "<strong>The music:</strong> the album comes out December 23 on Spotify and Apple Music. The links will be on your library page that day."}</p>
      <p>These files are for your own reading and listening. Please don't share the files or this link; if a friend would like the books, point them to <a href="https://digitalgrandpa.org">digitalgrandpa.org</a>. ${escapeHtml(sharingNote(env, downloadLimitFor(env, null)))}</p>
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
    categories: [message.category || "porch-light-founding-year-delivery"],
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
    "INSERT INTO founding_year_entitlements (payment_intent_id, email, amount, currency, event_id, product) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(payment_intent_id) DO NOTHING",
  ).bind(paymentIntent.id, email, paymentIntent.amount, paymentIntent.currency, event.id, PRODUCT_FOUNDING).run();
  const entitlement = await env.DG_CHECKOUT_DB.prepare("SELECT email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
  if (entitlement?.email_status === "sent") return { token, email: "already-sent" };

  const message = await buildDeliveryEmail(env, { name, token, email });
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

export async function buildWyscDeliveryEmail(env, { name, token, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const files = await activeFiles(env, null, PRODUCT_WYSC);
  const books = groupByBook(files);
  const page = libraryUrl(env, token);
  const first = String(name || "Reader").trim().split(/\s+/)[0] || "Reader";
  const ready = files.filter((file) => fileIsReady(file));
  const coming = files.filter((file) => !fileIsReady(file) && file.kind !== "music_link");

  const lines = [
    `${first},`,
    "",
    "Thank you. Your payment for The Work You Still Carry is confirmed, and your files are ready.",
    "",
    "Your private library page (bookmark it, it's yours to keep):",
    page,
    "",
    "Everything in this package is on that page. You won't need a new email or a new link.",
    "",
    `On that page: ${files.filter((f) => f.kind !== "music_link").map((f) => fileIsReady(f) ? f.label : `${f.label} (coming soon)`).join("; ")}.`,
  ];
  lines.push(
    "",
    "Which file should I use?",
    "- EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.",
    "- Reader PDF: the designed visual edition. Good on a computer, and you can print it for yourself.",
    "- Accessible large-print PDF: a clearer, larger-type companion.",
    "- Reflections workbook: a fillable PDF for the ten private reflections.",
    "- Dignity and Choice cards: a printable set of twelve pause-and-reflect cards.",
    "",
    "These files are for your own reading. Please don't share the files or this link; if a friend would like the book, point them to digitalgrandpa.org/volume-7.html.",
    ...(sharingNote(env, downloadLimitFor(env, null)) ? [sharingNote(env, downloadLimitFor(env, null))] : []),
    "",
    `Trouble downloading? Reply to this email or write to ${SUPPORT_EMAIL} and a person will help.`,
    "If this package isn't a good fit, you can ask for a refund review within 14 days: https://digitalgrandpa.org/porch-light-policies.html#refunds",
    "",
    "If you're in crisis in the United States, call or text 988, any hour.",
    "",
    "With gratitude,",
    "Bob Burr, Digital Grandpa",
    "",
    `Payment was processed by Stripe. Digital Grandpa does not receive or store card numbers. Publisher: ${PUBLISHER_LINE}.`,
  );

  // Library page only, no direct file links (approved by Bob 2026-11-30).
  const fileHtml = files.filter((f) => f.kind !== "music_link").map((file) => fileIsReady(file)
    ? `<li>${escapeHtml(file.label)}</li>`
    : `<li style="color:#4b5563">${escapeHtml(file.label)} — coming soon, delivered free to your library page when it's ready.</li>`).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f6f1e7">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f1e7"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;padding:28px">
    <tr><td style="font:15px/1.55 Arial,sans-serif;color:#1f2a37">
      <p style="font:600 13px Arial,sans-serif;letter-spacing:.08em;color:#9a5b13;text-transform:uppercase;margin:0 0 10px">The Work You Still Carry</p>
      <p>${escapeHtml(first)},</p>
      <p>Thank you. Your payment for The Work You Still Carry is confirmed, and your files are ready.</p>
      <p style="text-align:center;margin:22px 0"><a href="${escapeHtml(page)}" style="background:#1f2a37;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:6px;font-weight:600;display:inline-block">Open my library</a></p>
      <p>Bookmark that page. It's yours to keep. You won't need a new email or a new link.</p>
      <p style="margin-bottom:0"><strong>On your library page</strong></p>
      <ul style="margin-top:4px">${fileHtml}</ul>
      <p style="margin-top:20px"><strong>Which file should I use?</strong><br>EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.<br>Reader PDF: the designed visual edition. Good on a computer, and you can print it for yourself.<br>Accessible large-print PDF: a clearer, larger-type companion.<br>Reflections workbook: a fillable PDF for the ten private reflections.<br>Dignity and Choice cards: a printable set of twelve pause-and-reflect cards.</p>
      <p>These files are for your own reading. Please don't share the files or this link; if a friend would like the book, point them to <a href="https://digitalgrandpa.org/volume-7.html">digitalgrandpa.org/volume-7.html</a>. ${escapeHtml(sharingNote(env, downloadLimitFor(env, null)))}</p>
      <p>Trouble downloading? Reply to this email or write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and a person will help. If this package isn't a good fit, you can ask for a <a href="https://digitalgrandpa.org/porch-light-policies.html#refunds">refund review</a> within 14 days.</p>
      <p>If you're in crisis in the United States, call or text 988, any hour.</p>
      <p>With gratitude,<br>Bob Burr, Digital Grandpa</p>
      <p style="font-size:12px;color:#6b7280;border-top:1px solid #eee;padding-top:12px">Payment was processed by Stripe. Digital Grandpa does not receive or store card numbers. Publisher: ${PUBLISHER_LINE}.</p>
    </td></tr></table></td></tr></table></body></html>`;

  return { subject: "Your copy of The Work You Still Carry is ready", text: lines.join("\n"), html, libraryUrl: page, fileCount: ready.length, comingCount: coming.length, category: "porch-light-wysc-delivery" };
}

export async function fulfillWorkYouStillCarryPurchase(env, { event, paymentIntent, email, name }) {
  const token = await ensureLibrary(env, email, name);
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_entitlements (payment_intent_id, email, amount, currency, event_id, product) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(payment_intent_id) DO NOTHING",
  ).bind(paymentIntent.id, email, paymentIntent.amount, paymentIntent.currency, event.id, PRODUCT_WYSC).run();
  const entitlement = await env.DG_CHECKOUT_DB.prepare("SELECT email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
  if (entitlement?.email_status === "sent") return { token, email: "already-sent" };

  const message = await buildWyscDeliveryEmail(env, { name, token });
  let status;
  try {
    const sandbox = paymentIntent.livemode === false && paymentIntent.metadata?.delivery_sandbox === "1";
    status = await sendDeliveryEmail(sandbox ? { ...env, SENDGRID_SANDBOX: "1" } : env, email, message);
  } catch (error) {
    await env.DG_CHECKOUT_DB.prepare("UPDATE founding_year_entitlements SET email_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE payment_intent_id = ?").bind(paymentIntent.id).run();
    throw error;
  }
  const stored = status === "skipped" ? "skipped" : "sent";
  await env.DG_CHECKOUT_DB.prepare(
    "UPDATE founding_year_entitlements SET email_status = ?, email_sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE payment_intent_id = ?",
  ).bind(stored, paymentIntent.id).run();
  return { token, email: status };
}

export async function buildSingleVolumeDeliveryEmail(env, { name, token, volume }) {
  const files = await activeFiles(env, null, singleVolumeProduct(volume));
  const title = files[0]?.book_title || `Volume ${volume}`;
  const page = libraryUrl(env, token);
  const first = String(name || "Reader").trim().split(/\s+/)[0] || "Reader";
  const listed = files.filter((f) => f.kind !== "music_link");
  const ready = listed.filter((file) => fileIsReady(file));
  const hasMp3 = listed.some((f) => f.kind === "mp3");
  const lines = [
    `${first},`,
    "",
    `Thank you. Your payment for ${title} (Porch Light Library, Volume ${volume}) is confirmed, and your files are ready.`,
    "",
    "Your private library page (bookmark it, it's yours to keep):",
    page,
    "",
    "Everything you bought is on that page. You won't need a new email or a new link.",
    "",
    `On that page: ${listed.map((f) => fileIsReady(f) ? f.label : `${f.label} (coming soon)`).join("; ")}.`,
    "",
    "Which file should I use?",
    "- EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.",
    "- Reader PDF: the book as laid out for print. Good on a computer, and you can print it for yourself.",
    ...(hasMp3 ? ["- Narration (MP3 zip): the book read in my own voice. Download it on a computer or phone and open the zip to get the numbered tracks."] : []),
    "",
    "These files are for your own reading and listening. Please don't share the files or this link; if a friend would like the book, point them to digitalgrandpa.org/books.html.",
    ...(sharingNote(env, downloadLimitFor(env, null)) ? [sharingNote(env, downloadLimitFor(env, null))] : []),
    "",
    `Trouble downloading? Reply to this email or write to ${SUPPORT_EMAIL} and a person will help.`,
    "If this book isn't a good fit, you can ask for a refund review within 14 days: https://digitalgrandpa.org/porch-light-policies.html#refunds",
    "",
    "If you're in crisis in the United States, call or text 988, any hour.",
    "",
    "With gratitude,",
    "Bob Burr, Digital Grandpa",
    "",
    `Payment was processed by Stripe. Digital Grandpa does not receive or store card numbers. Publisher: ${PUBLISHER_LINE}.`,
  ];
  // Library page only, no direct file links.
  const fileHtml = listed.map((file) => fileIsReady(file)
    ? `<li>${escapeHtml(file.label)}</li>`
    : `<li style="color:#4b5563">${escapeHtml(file.label)} — coming soon, delivered free to your library page when it's ready.</li>`).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f6f1e7">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f1e7"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;padding:28px">
    <tr><td style="font:15px/1.55 Arial,sans-serif;color:#1f2a37">
      <p style="font:600 13px Arial,sans-serif;letter-spacing:.08em;color:#9a5b13;text-transform:uppercase;margin:0 0 10px">The Porch Light Library · Volume ${volume}</p>
      <p>${escapeHtml(first)},</p>
      <p>Thank you. Your payment for ${escapeHtml(title)} is confirmed, and your files are ready.</p>
      <p style="text-align:center;margin:22px 0"><a href="${escapeHtml(page)}" style="background:#1f2a37;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:6px;font-weight:600;display:inline-block">Open my library</a></p>
      <p>Bookmark that page. It's yours to keep. You won't need a new email or a new link.</p>
      <p style="margin-bottom:0"><strong>On your library page</strong></p>
      <ul style="margin-top:4px">${fileHtml}</ul>
      <p style="margin-top:20px"><strong>Which file should I use?</strong><br>EPUB: best on a phone, tablet, Kindle (send it with Send to Kindle) or Apple Books.<br>Reader PDF: the book as laid out for print. Good on a computer, and you can print it for yourself.${hasMp3 ? "<br>Narration (MP3 zip): the book read in my own voice. Download it on a computer or phone and open the zip to get the numbered tracks." : ""}</p>
      <p>These files are for your own reading and listening. Please don't share the files or this link; if a friend would like the book, point them to <a href="https://digitalgrandpa.org/books.html">digitalgrandpa.org/books.html</a>. ${escapeHtml(sharingNote(env, downloadLimitFor(env, null)))}</p>
      <p>Trouble downloading? Reply to this email or write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and a person will help. If this book isn't a good fit, you can ask for a <a href="https://digitalgrandpa.org/porch-light-policies.html#refunds">refund review</a> within 14 days.</p>
      <p>If you're in crisis in the United States, call or text 988, any hour.</p>
      <p>With gratitude,<br>Bob Burr, Digital Grandpa</p>
      <p style="font-size:12px;color:#6b7280;border-top:1px solid #eee;padding-top:12px">Payment was processed by Stripe. Digital Grandpa does not receive or store card numbers. Publisher: ${PUBLISHER_LINE}.</p>
    </td></tr></table></td></tr></table></body></html>`;
  return { subject: `Your copy of ${title} is ready`, text: lines.join("\n"), html, libraryUrl: page, fileCount: ready.length, comingCount: listed.length - ready.length, category: `porch-light-vol${volume}-delivery` };
}

export async function fulfillSingleVolumePurchase(env, { event, paymentIntent, email, name, volume }) {
  const product = singleVolumeProduct(volume);
  if (!isSingleVolumeProduct(product)) throw new Error("unknown single volume");
  const token = await ensureLibrary(env, email, name);
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_entitlements (payment_intent_id, email, amount, currency, event_id, product) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(payment_intent_id) DO NOTHING",
  ).bind(paymentIntent.id, email, paymentIntent.amount, paymentIntent.currency, event.id, product).run();
  const entitlement = await env.DG_CHECKOUT_DB.prepare("SELECT email_status FROM founding_year_entitlements WHERE payment_intent_id = ?").bind(paymentIntent.id).first();
  if (entitlement?.email_status === "sent") return { token, email: "already-sent" };

  const message = await buildSingleVolumeDeliveryEmail(env, { name, token, volume });
  let status;
  try {
    const sandbox = paymentIntent.livemode === false && paymentIntent.metadata?.delivery_sandbox === "1";
    status = await sendDeliveryEmail(sandbox ? { ...env, SENDGRID_SANDBOX: "1" } : env, email, message);
  } catch (error) {
    await env.DG_CHECKOUT_DB.prepare("UPDATE founding_year_entitlements SET email_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE payment_intent_id = ?").bind(paymentIntent.id).run();
    throw error;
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
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link not found</title><body style="font:16px/1.5 Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1f2a37"><h1 style="font-family:Georgia,serif">This link isn't working</h1><p>It may be mistyped or no longer active. Write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> with “Digital Grandpa library” in the subject and a person will send you a fresh link.</p></body>`, { status: 404, headers: PAGE_HEADERS });
}

async function libraryByToken(env, token) {
  if (!isLibraryToken(token)) return null;
  const row = await env.DG_CHECKOUT_DB.prepare("SELECT email, name, revoked, download_limit, locked_at, unlocked_at FROM founding_year_libraries WHERE token = ?").bind(token).first();
  if (!row || row.revoked === 1) return null;
  return row;
}

function fileItem(f) {
  if (f.kind === "music_link") return "";
  if (!f.url) {
    return `<li><span class="dl coming">${escapeHtml(f.label)}</span> <span class="size">Coming soon. Included with your purchase; it will appear here, free, when it's ready.</span></li>`;
  }
  return `<li><a class="dl" href="${escapeHtml(f.url)}">${escapeHtml(f.label)}</a> <span class="size">${sizeLabel(f.size_bytes)}</span></li>`;
}

export async function renderLibraryPage(env, token, nowSeconds = Math.floor(Date.now() / 1000)) {
  const library = await libraryByToken(env, token);
  if (!library) return notFoundPage();
  if (library.locked_at) return libraryPausedPage();
  const files = await withLinks(env, token, await activeFiles(env, library.email), PAGE_LINK_TTL_SECONDS, nowSeconds);
  const books = groupByBook(files);
  const music = files.filter((f) => f.kind === "music_link");
  const products = new Set(files.map((f) => f.product));
  const hasFounding = products.has(PRODUCT_FOUNDING);
  const hasWysc = products.has(PRODUCT_WYSC);
  const hasSingles = [...products].some(isSingleVolumeProduct);
  const hasReadyMp3 = files.some((f) => f.kind === "mp3" && fileIsReady(f));
  const hasComingAudio = files.some((f) => f.kind === "mp3" && !fileIsReady(f));
  const first = String(library.name || "Reader").trim().split(/\s+/)[0];
  const kicker = (hasFounding && hasWysc) || (hasSingles && hasWysc)
    ? "Digital Grandpa"
    : hasWysc
      ? "The Work You Still Carry"
      : hasFounding
        ? "The Porch Light Library · Founding year"
        : "The Porch Light Library";
  const pageTitle = (hasFounding && hasWysc) || (hasSingles && hasWysc)
    ? "Your Digital Grandpa library"
    : hasWysc
      ? "Your copy of The Work You Still Carry"
      : "Your Porch Light Library";
  const comingParts = [];
  if (hasFounding) {
    comingParts.push(hasReadyMp3
      ? "<p>Narrations that are ready are listed with each founding-year book above.</p>"
      : "<p><strong>Narrations:</strong> I'm recording the narrations in my own voice, book by book. Each one appears here, next to its book, as it's ready.</p>");
    comingParts.push(music.length
      ? `<p><strong>The music:</strong> ${music.map((m) => `<a href="${escapeHtml(m.url)}" rel="noopener">${escapeHtml(m.label)}</a>`).join(" · ")}</p>`
      : "<p><strong>The music:</strong> the album comes out December 23 on Spotify and Apple Music. The links appear here that day.</p>");
  }
  if (hasWysc) {
    comingParts.push(hasComingAudio
      ? "<p><strong>The ten-chapter listening library</strong> for The Work You Still Carry is coming soon, recorded in my own voice. It's included with that purchase and will appear here, free, when it's ready.</p>"
      : hasReadyMp3 && !hasFounding
        ? "<p>The ten-chapter listening library is listed with the book above.</p>"
        : hasReadyMp3
          ? "<p>The ten-chapter listening library for The Work You Still Carry is listed with that book above.</p>"
          : "");
  }
  const singlesNarration = hasSingles && !hasFounding && hasReadyMp3
    ? " <strong>Narration (MP3 zip)</strong> is the book read in my own voice; download it on a computer or phone and open the zip to get the numbered tracks."
    : "";
  const guide = hasWysc
    ? `<p><strong>EPUB</strong> is best on a phone, tablet, Kindle (use Send to Kindle) or Apple Books. <strong>Reader PDF</strong> is the designed visual edition; it's good on a computer and you can print it for yourself. The Work You Still Carry package also includes an accessible large-print PDF, a fillable reflections workbook, and printable Dignity and Choice cards.${singlesNarration}</p>`
    : `<p><strong>EPUB</strong> is best on a phone, tablet, Kindle (use Send to Kindle) or Apple Books. <strong>Reader PDF</strong> is the book as laid out for print; it's good on a computer and you can print it for yourself.${books.some((book) => book.book_no === 7 && book.product === PRODUCT_FOUNDING) ? ` ${BOOK7_EXTRAS}` : ""}${singlesNarration}</p>`;
  const refundHref = hasFounding && !hasWysc
    ? "https://digitalgrandpa.org/porch-light-policies.html#founding-year"
    : "https://digitalgrandpa.org/porch-light-policies.html#refunds";
  const limit = downloadLimitFor(env, library);
  const used = limit > 0 ? await countedDownloads(env, token) : new Map();
  const itemFor = (f) => {
    if (f.kind === "music_link" || !f.url) return fileItem(f);
    const left = limit > 0 ? Math.max(0, limit - (used.get(f.file_key) || 0)) : null;
    if (left === 0) {
      return `<li><span class="dl off">${escapeHtml(f.label)}</span> <span class="size">${FILE_LIMIT_NOTE_HTML}</span></li>`;
    }
    const leftNote = left === null ? "" : ` · ${left} of ${limit} downloads left`;
    return `<li><a class="dl" href="${escapeHtml(f.url)}">${escapeHtml(f.label)}</a> <span class="size">${sizeLabel(f.size_bytes)}${leftNote}</span></li>`;
  };
  const foundingBooks = books.filter((book) => book.product !== PRODUCT_WYSC);
  const wyscBooks = books.filter((book) => book.product === PRODUCT_WYSC);
  const foundingCards = foundingBooks.map((book) => `
    <section class="book"><h2>${book.book_no}. ${escapeHtml(book.title)}</h2>
      <ul>${book.files.map(itemFor).join("")}</ul>
    </section>`).join("");
  const wyscCards = wyscBooks.map((book) => `
    <section class="book"><h2>${escapeHtml(book.title)}</h2>
      <ul>${book.files.map(itemFor).join("")}</ul>
    </section>`).join("");
  const bookCards = `${foundingCards}${hasFounding && hasWysc ? `<p class="note">The Work You Still Carry is a separate purchase, not part of the founding-year package.</p>` : ""}${wyscCards}`;
  const shareHref = hasWysc && !hasFounding && !hasSingles ? "https://digitalgrandpa.org/the-work-you-still-carry" : hasSingles && !hasFounding ? "https://digitalgrandpa.org/books.html" : "https://digitalgrandpa.org";
  const shareLine = hasWysc && !hasFounding && !hasSingles
    ? `If a friend would like the book, point them to <a href="${shareHref}">digitalgrandpa.org/the-work-you-still-carry</a>.`
    : hasSingles && !hasFounding
      ? `If a friend would like a book, point them to <a href="${shareHref}">digitalgrandpa.org/books.html</a>.`
      : `If a friend would like the books, point them to <a href="${shareHref}">digitalgrandpa.org</a>.`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${escapeHtml(pageTitle)}</title>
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
.dl.coming{display:inline-block;background:#d8d2c4;color:#4b5563;padding:8px 14px;border-radius:6px;font-weight:600}
.dl.off{display:inline-block;background:#d8d2c4;color:#4b5563;padding:8px 14px;border-radius:6px;font-weight:600}
.size{color:#6b7280;font-size:14px;margin-left:6px}
.note{color:#4b5563;font-size:14px}
footer{color:#6b7280;font-size:13px;margin-top:26px;border-top:1px solid #e5dccb;padding-top:12px}
</style></head><body><main>
<p class="kicker">${escapeHtml(kicker)}</p>
<h1>Welcome, ${escapeHtml(first)}. Your library is ready.</h1>
<p>Bookmark this page. It's yours to keep, and new pieces of your package show up here as they're ready. Download buttons refresh each time you open the page.</p>
${bookCards}
${comingParts.some(Boolean) || !hasSingles ? `<section class="panel"><h2>Coming to this page</h2>
${comingParts.join("")}
</section>` : ""}
<section class="panel"><h2>Which file should I use?</h2>
${guide}
<p class="note">These files are for your own reading and listening. Please don't share them or this page. ${shareLine} ${escapeHtml(sharingNote(env, limit))}</p>
<p class="note">Trouble downloading? Write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and a person will help. Refund review within 14 days: <a href="${refundHref}">reader policies</a>. If you're in crisis in the United States, call or text 988.</p>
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

function base64UrlUtf8(text) {
  let binary = "";
  for (const b of encoder.encode(text)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// licence = { name, email } adds &lic=<base64url JSON>&lsig=<HMAC> for the droplet stamper, which
// re-checks lsig with the same files-link secret (domain-separated) before stamping the copy.
export async function dropletFileUrl(env, token, objectKey, nowSeconds = Math.floor(Date.now() / 1000), licence = null) {
  const expires = nowSeconds + FILE_LINK_TTL_SECONDS;
  const uri = `/pl/${token}/${objectKey}`;
  const md5 = await md5Base64Url(`${expires}${uri} ${env.FILES_LINK_SECRET}`);
  let url = `${String(env.FILES_BASE_URL).replace(/\/$/, "")}${uri}?md5=${md5}&expires=${expires}`;
  if (licence) {
    const lic = base64UrlUtf8(JSON.stringify({ n: String(licence.name || "").slice(0, 80), e: String(licence.email || "").slice(0, 120) }));
    const lsig = await hmacHex(env.FILES_LINK_SECRET, `pl-stamp.v1|${token}|${objectKey}|${expires}|${lic}`);
    url += `&lic=${lic}&lsig=${lsig}`;
  }
  return url;
}

// ---------- download limit, logging and heavy-use flags ----------

function kindPage(title, bodyHtml, status) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><body style="margin:0;background:#f6f1e7;font:16px/1.55 Arial,sans-serif;color:#1f2a37"><main style="max-width:560px;margin:40px auto;padding:24px;background:#fff;border-radius:10px"><p style="font:600 12px Arial,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#9a5b13;margin:0">Digital Grandpa</p><h1 style="font:600 26px/1.2 Georgia,serif;margin:6px 0 12px">${escapeHtml(title)}</h1>${bodyHtml}</main></body></html>`, { status, headers: PAGE_HEADERS });
}

function limitReachedPage(label) {
  return kindPage("Download limit reached", `<p>${label ? `<strong>${escapeHtml(label)}</strong><br>` : ""}${FILE_LIMIT_NOTE_HTML}</p><p style="color:#6b7280;font-size:14px">Your other files are still on your library page.</p>`, 429);
}

function libraryPausedPage() {
  return kindPage("Your library is paused", `<p>${LIBRARY_PAUSED_NOTE.replace("support@beaconmomentum.com", '<a href="mailto:support@beaconmomentum.com?subject=Porch%20Light%20library%20paused">support@beaconmomentum.com</a>')}</p><p style="color:#6b7280;font-size:14px">A person reads every message.</p>`, 423);
}

// Privacy relays hand one person a new address on almost every request (Cloudflare WARP, iCloud
// Private Relay egress on Akamai/Cloudflare/Fastly). Treat each relay as one network so a single
// buyer on a relay isn't flagged as "many places" and their double-clicks still count once.
const RELAY_ASNS = new Set([13335, 36183, 20940, 54113]);

export function networkKey(ip, asn) {
  if (!ip) return null;
  if (RELAY_ASNS.has(Number(asn))) return `asn:${Number(asn)}`;
  if (ip.includes(":")) {
    // IPv6: the first 48 bits (a home or office network), expanded so "::" forms compare equal.
    const [head, tail = ""] = ip.split("::");
    const h = head ? head.split(":") : [];
    const t = tail ? tail.split(":") : [];
    const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
    return `v6:${full.slice(0, 3).map((x) => x.toLowerCase().padStart(4, "0")).join(":")}`;
  }
  return `v4:${ip.split(".").slice(0, 3).join(".")}`; // IPv4 /24
}

// Stored as a keyed hash of the network, never the raw IP.
async function ipHash(env, request) {
  const key = networkKey(request.headers.get("cf-connecting-ip") || "", request.cf?.asn);
  if (!key) return null;
  return (await hmacHex(env.DOWNLOAD_SIGNING_SECRET, `fy-net.v1.${key}`)).slice(0, 16);
}

async function logDownload(env, token, fileKey, outcome, hash, request) {
  const country = request.cf?.country || null;
  const asn = Number.isInteger(request.cf?.asn) ? request.cf.asn : null;
  const ua = (request.headers.get("user-agent") || "").slice(0, 160) || null;
  const r = await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_downloads (token, file_key, ip_hash, country, asn, user_agent, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(token, fileKey, hash, country, asn, ua, outcome).run();
  return r?.meta?.last_row_id ?? null;
}

async function addFlag(env, token, email, reason, detail) {
  await env.DG_CHECKOUT_DB.prepare(
    "INSERT INTO founding_year_download_flags (token, email, reason, flag_day, detail) VALUES (?, ?, ?, date('now'), ?) ON CONFLICT(token, reason, flag_day) DO UPDATE SET detail = excluded.detail",
  ).bind(token, email, reason, detail).run();
}

// Returns true when the library is (now) locked. Networks seen before the last unlock don't count.
export async function checkHeavyUse(env, token, library) {
  const threshold = intVar(env.HEAVY_USE_DISTINCT_IPS, DEFAULT_HEAVY_USE_IPS);
  const row = await env.DG_CHECKOUT_DB.prepare(
    "SELECT COUNT(DISTINCT ip_hash) AS ips, COUNT(DISTINCT asn) AS asns, COUNT(*) AS hits, GROUP_CONCAT(DISTINCT country) AS countries FROM founding_year_downloads WHERE token = ? AND ip_hash IS NOT NULL AND downloaded_at >= datetime('now', '-24 hours') AND downloaded_at >= COALESCE(?, '')",
  ).bind(token, library.unlocked_at || null).first();
  if (!row || row.ips <= threshold) return false;
  const detail = `${row.ips} distinct networks, ${row.asns} providers, ${row.hits} download requests in 24h; countries ${row.countries || "unknown"}`;
  // download_limit = 0 marks a staff/owner-preview library: no per-file cap and never locked (flag only).
  if (sharingAction(env) === "flag" || library.download_limit === 0) {
    await addFlag(env, token, library.email, "many_ips_24h", detail);
    return false;
  }
  await env.DG_CHECKOUT_DB.prepare(
    "UPDATE founding_year_libraries SET locked_at = CURRENT_TIMESTAMP, lock_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE token = ? AND locked_at IS NULL",
  ).bind(detail, token).run();
  await addFlag(env, token, library.email, "library_locked", detail);
  return true;
}

const AFTER_RESET = "d.downloaded_at > COALESCE((SELECT MAX(r.reset_at) FROM founding_year_download_resets r WHERE r.token = d.token AND r.file_key IN (d.file_key, '*')), '')";

export async function countedDownloads(env, token) {
  const result = await env.DG_CHECKOUT_DB.prepare(
    `SELECT file_key, COUNT(*) AS n FROM founding_year_downloads d WHERE token = ? AND outcome = 'ok' AND ${AFTER_RESET} GROUP BY file_key`,
  ).bind(token).all();
  return new Map((result.results || []).map((r) => [r.file_key, Number(r.n)]));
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
    "SELECT kind, label, object_key, download_name, content_type, size_bytes, product, available FROM founding_year_files WHERE file_key = ? AND active = 1 AND object_key IS NOT NULL",
  ).bind(fileKey).first();
  if (!file || Number(file.available ?? 1) !== 1) return notFoundPage();
  if (library.locked_at) return libraryPausedPage();
  const allowed = await entitledProducts(env, library.email);
  if (!allowed.includes(file.product)) return notFoundPage();
  if (!/^v[0-9]+\/[A-Za-z0-9_.-]+$/.test(file.object_key) || file.object_key.includes("..")) return notFoundPage();

  // Download limit: N counted downloads per file per buyer. A second click on the same file from the
  // same IP inside the repeat window (double-click, resumed download) is logged as 'repeat' and not counted.
  const hash = await ipHash(env, request);
  const limit = downloadLimitFor(env, library);
  const windowMinutes = intVar(env.DOWNLOAD_REPEAT_WINDOW_MINUTES, DEFAULT_REPEAT_WINDOW_MINUTES);
  let outcome = "ok";
  if (hash && windowMinutes > 0) {
    const recent = await env.DG_CHECKOUT_DB.prepare(
      "SELECT 1 AS hit FROM founding_year_downloads WHERE token = ? AND file_key = ? AND ip_hash = ? AND outcome IN ('ok', 'repeat') AND downloaded_at >= datetime('now', ?) LIMIT 1",
    ).bind(token, fileKey, hash, `-${windowMinutes} minutes`).first();
    if (recent) outcome = "repeat";
  }
  if (outcome === "ok" && limit > 0) {
    const used = await env.DG_CHECKOUT_DB.prepare(
      `SELECT COUNT(*) AS n FROM founding_year_downloads d WHERE token = ? AND file_key = ? AND outcome = 'ok' AND ${AFTER_RESET}`,
    ).bind(token, fileKey).first();
    if (Number(used?.n || 0) >= limit) {
      await logDownload(env, token, fileKey, "limit", hash, request);
      await addFlag(env, token, library.email, "limit_reached", fileKey);
      return limitReachedPage(file.label);
    }
  }
  const rowId = await logDownload(env, token, fileKey, outcome, hash, request);
  if (await checkHeavyUse(env, token, library)) {
    // The download that tipped the library into a lock is refused, so it must not use up one of the file's 5.
    if (rowId != null) await env.DG_CHECKOUT_DB.prepare("UPDATE founding_year_downloads SET outcome = 'limit' WHERE id = ?").bind(rowId).run();
    return libraryPausedPage();
  }
  const licence = stampingOn(env) && (STAMPED_KINDS.has(file.kind) || /\.(pdf|epub)$/i.test(file.object_key)) ? { name: library.name, email: library.email } : null;
  const location = await dropletFileUrl(env, token, file.object_key, nowSeconds, licence);
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
}
