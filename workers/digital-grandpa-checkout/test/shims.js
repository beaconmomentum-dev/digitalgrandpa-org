// Local stand-ins for Cloudflare bindings: D1 (node:sqlite), R2 (files on disk).
import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync, statSync, createReadStream } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));

export function makeD1(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec(readFileSync(path.join(here, "..", "schema.sql"), "utf8"));
  db.exec(readFileSync(path.join(here, "..", "migrations", "0002_founding_year_delivery.sql"), "utf8"));
  db.exec(readFileSync(path.join(here, "..", "migrations", "0005_product_columns.sql"), "utf8"));
  db.exec(readFileSync(path.join(here, "..", "migrations", "0006_pl7_files.sql"), "utf8"));
  db.exec(readFileSync(path.join(here, "..", "migrations", "0004_sharing_protection.sql"), "utf8"));
  db.exec(readFileSync(path.join(here, "..", "migrations", "0010_music_support.sql"), "utf8"));
  db.exec(readFileSync(path.join(here, "..", "migrations", "0011_music_support_notices.sql"), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...values) => stmt(sql, values),
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    _exec() { return db.prepare(sql).run(...args); },
  });
  return {
    prepare: (sql) => stmt(sql),
    async batch(list) { db.exec("BEGIN"); try { for (const s of list) s._exec(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } return []; },
    raw: db,
  };
}

// object_key "founding-year/v1/<name>" -> FINAL-BUYER/<Book>/<name>
export function makeR2FromFinalBuyer(root = "/workspace/porch-light/FINAL-BUYER") {
  const folders = ["Storm", "Turn_the_Page", "Its_the_Little_Things", "Decisive_Action", "Digital_Focus", "Circle_of_Influence"];
  return {
    async get(key) {
      const name = key.split("/").pop();
      for (const folder of folders) {
        const p = path.join(root, folder, name);
        if (existsSync(p)) return { size: statSync(p).size, body: Readable.toWeb(createReadStream(p)) };
      }
      return null;
    },
  };
}

export function stripeSignatureHeader(rawBody, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return `t=${timestamp},v1=${sig}`;
}

export function foundingPaymentIntent(overrides = {}) {
  const id = overrides.id || `pi_test${crypto.randomBytes(8).toString("hex")}`;
  return {
    id,
    object: "payment_intent",
    amount: 9900,
    currency: "usd",
    status: "succeeded",
    client_secret: `${id}_secret_fixture`,
    livemode: false,
    metadata: {
      offer: "porch-light-founding-year-digital",
      offering: "porch-light-founding-year-digital",
      sku: "PL-ALL6-DIGITAL-FY2026",
      checkout_mode: "test",
      checkout_attempt_id: crypto.randomUUID(),
      email: "reader.test@example.com",
      name: "Test Reader",
      ...(overrides.metadata || {}),
    },
    ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k !== "metadata")),
  };
}

export function eventFor(type, paymentIntent, id = `evt_test${crypto.randomBytes(8).toString("hex")}`) {
  return { id, object: "event", type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object: paymentIntent } };
}

// Cloudflare Workers support MD5 in crypto.subtle.digest; Node's WebCrypto does not. Add it for tests only.
const realDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
globalThis.crypto.subtle.digest = async (algorithm, data) => {
  const name = typeof algorithm === "string" ? algorithm : algorithm?.name;
  if (String(name).toUpperCase() === "MD5") {
    const out = crypto.createHash("md5").update(Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data)).digest();
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  }
  return realDigest(algorithm, data);
};

// Starts the local nginx built from the STAGED droplet config (nginx-local/), returns { base, secret, stop }.
import { execFileSync, spawn } from "node:child_process";
export function startLocalNginx() {
  const dir = path.join(here, "..", "..", "nginx-local");
  const secret = `local_test_secret_${crypto.randomBytes(12).toString("hex")}`;
  execFileSync("python3", [path.join(dir, "make-conf.py"), secret]);
  const bin = path.join(dir, "pkg/root/usr/sbin/nginx");
  const args = ["-p", dir, "-c", path.join(dir, "conf/nginx.conf")];
  try { execFileSync(bin, [...args, "-s", "stop"], { stdio: "ignore" }); } catch {}
  execFileSync(bin, args);
  // Droplet stamper on 127.0.0.1:8796 (production uses 8798), same code that would run on the droplet.
  const stamper = spawn("python3", [path.join(here, "..", "..", "droplet", "stamper", "porch_light_stamper.py"), "serve"], {
    env: { ...process.env, PL_SRC_DIR: path.join(dir, "srv/v1"), PL_STAMP_DIR: path.join(dir, "srv/stamped"),
      PL_SECRET_FILE: path.join(dir, "conf/secure-link-secret.conf"), PL_PORT: "8796", PL_CACHE_HOURS: "48" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  stamper.stderr.on("data", (d) => { if (process.env.STAMPER_LOG) process.stderr.write(d); });
  execFileSync("python3", ["-c", "import socket,time\nfor _ in range(50):\n  try: socket.create_connection(('127.0.0.1',8796),0.2).close(); break\n  except OSError: time.sleep(0.1)"]);
  return { base: "http://127.0.0.1:8799", secret, stampDir: path.join(dir, "srv/stamped"), stop: () => { try { stamper.kill(); } catch {} try { execFileSync(bin, [...args, "-s", "stop"]); } catch {} } };
}
