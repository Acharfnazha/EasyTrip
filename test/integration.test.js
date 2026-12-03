import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mysql from "mysql2/promise";
import { setupTestDatabase, TEST_DB } from "../tools/setup-test-db.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3197;
const BASE = `http://127.0.0.1:${PORT}`;
const FIXTURES = path.join(root, "test", "fixtures", "id-documents");

let server;
let output = "";
let db;
let ready = false;
const uploadedImages = [];
const startedAt = Date.now();
const PRIVATE_DIRS = [path.join(root, "private", "documents"), path.join(root, "private", "selfies")];
function testPrivateFiles() {
  return PRIVATE_DIRS.flatMap((dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .map((name) => path.join(dir, name))
    .filter((file) => fs.statSync(file).mtimeMs >= startedAt - 1000));
}

class Client {
  constructor() { this.cookie = ""; }
  async request(method, url, body, isForm) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    let payload;
    if (body !== undefined && !isForm) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
    if (isForm) payload = body;
    const response = await fetch(BASE + url, { method, headers, body: payload, redirect: "manual" });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0];
    const type = response.headers.get("content-type") || "";
    const data = type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data, type };
  }
  get(url) { return this.request("GET", url); }
  post(url, body) { return this.request("POST", url, body ?? {}); }
  put(url, body) { return this.request("PUT", url, body); }
  patch(url, body) { return this.request("PATCH", url, body); }
  form(url, form, method = "POST") { return this.request(method, url, form, true); }
}

async function latestEmail(sql) {
  for (let i = 0; i < 30; i++) {
    const [[row]] = await db.query(sql);
    if (row) return row;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No email row for: " + sql);
}

async function codeFor(email) {
  const pattern = new RegExp(`(?:Login|Password reset) code for ${email.replace(/[.+]/g, "\\$&")}: (\\d{6})`, "g");
  for (let i = 0; i < 40; i++) {
    const matches = [...output.matchAll(pattern)];
    if (matches.length) return matches[matches.length - 1][1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No code printed for " + email);
}

async function login(email, password) {
  const client = new Client();
  const first = await client.post("/api/auth/login", { email, password });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const verified = await client.post("/api/auth/verify-code", { code: await codeFor(email) });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  return client;
}

function photoForm(fields, files) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  for (const [key, file] of Object.entries(files)) {
    const type = file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg";
    form.append(key, new Blob([fs.readFileSync(path.join(FIXTURES, file))], { type }), file);
  }
  return form;
}

async function verifyIdentity(client, documentType, file, overrides = {}) {
  const scan = await client.form("/api/id-document/scan", photoForm({ documentType, consent: "true" }, { document: file }));
  assert.equal(scan.status, 200, JSON.stringify(scan.data));
  const details = { ...scan.data.details, ...overrides };
  const saved = await client.put("/api/id-document", details);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const selfie = await client.form("/api/id-document/selfie", photoForm({ consent: "true" }, { selfie: "passport-valid.jpg" }));
  assert.equal(selfie.status, 200, JSON.stringify(selfie.data));
  return { scan: scan.data, selfie: selfie.data };
}

async function canReachMysql() {
  try {
    const dotenv = await import("dotenv");
    dotenv.config({ path: path.join(root, ".env"), quiet: true });
    const c = await mysql.createConnection({ host: process.env.DB_HOST || "localhost", port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER || "root", password: process.env.DB_PASSWORD || "" });
    await c.end();
    return true;
  } catch {
    return false;
  }
}

before(async () => {
  if (!(await canReachMysql())) return;
  await setupTestDatabase();
  db = await mysql.createConnection({ host: process.env.DB_HOST || "localhost", port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER || "root", password: process.env.DB_PASSWORD || "", database: TEST_DB });
  await new Promise((resolve, reject) => {
    const cli = spawn(process.execPath, [path.join(root, "server", "scripts", "admin.js"), "grant", "ops.admin@example.com"], {
      env: { ...process.env, DB_NAME: TEST_DB }, cwd: root,
    });
    cli.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("admin grant failed"))));
  });
  server = spawn(process.execPath, [path.join(root, "server", "server.js")], {
    cwd: root,
    env: { ...process.env, DB_NAME: TEST_DB, PORT: String(PORT), EMAIL_DELIVERY: "off", SCHEDULER_ENABLED: "false", NODE_ENV: "development", REQUIRE_VERIFIED_ID: "true" },
  });
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  for (let i = 0; i < 300 && !output.includes("EasyTrip is running"); i++) await new Promise((r) => setTimeout(r, 100));
  ready = output.includes("EasyTrip is running");
  if (!ready) throw new Error("The test server did not start:\n" + output);
});

after(async () => {
  if (server) server.kill();
  if (db) await db.end();
  if (ready) {
    const { default: pool } = await import("../server/utils/database.js");
    await pool.end().catch(() => {});
  }
  for (const image of uploadedImages) fs.rmSync(path.join(root, "public", image), { force: true });
  for (const file of testPrivateFiles()) fs.rmSync(file, { force: true });
});

const it = (name, fn) => test(name, async (t) => {
  if (!ready) return t.skip("MySQL is not available");
  await fn(t);
});

const state = {};

it("protects the admin and provider APIs on the server, not only in the page", async () => {
  const visitor = new Client();
  assert.equal((await visitor.get("/api/admin/stats")).status, 401);
  assert.equal((await visitor.get("/api/provider/wallet")).status, 401);
  state.lara = await login("lara.haddad@example.com", "Customer@123");
  assert.equal((await state.lara.get("/api/admin/stats")).status, 403);
  assert.equal((await state.lara.post("/api/admin/users/3/credit", { action: "add", amount: "100" })).status, 403);
  assert.equal((await state.lara.get("/api/provider/listings")).status, 403);
  assert.equal((await state.lara.patch("/api/admin/users/2", { role: "admin" })).status, 403);
  const register = await new Client().post("/api/auth/register", { firstName: "X", lastName: "Y", email: "sneaky@example.com", password: "Sneaky123", role: "admin", accountType: "customer" });
  assert.equal(register.status, 201);
  const [[row]] = await db.query("SELECT role FROM users WHERE email = 'sneaky@example.com'");
  assert.equal(row.role, "customer");
});

it("has no default admin, and the CLI admin sets a password with an emailed code, then logs in with password + code", async () => {
  const [[seed]] = await db.query("SELECT COUNT(*) AS n FROM users WHERE email = 'admin@example.com'");
  assert.equal(seed.n, 0);
  const noPassword = await new Client().post("/api/auth/login", { email: "ops.admin@example.com", password: "Admin@123" });
  assert.equal(noPassword.status, 401);
  const client = new Client();
  assert.equal((await client.post("/api/auth/forgot-password", { email: "ops.admin@example.com" })).status, 200);
  const weak = await client.post("/api/auth/reset-password", { code: await codeFor("ops.admin@example.com"), password: "admin12345" });
  assert.equal(weak.status, 400, "a default-style password is refused");
  const reset = await client.post("/api/auth/reset-password", { code: await codeFor("ops.admin@example.com"), password: "Str0ng-Admin-Pass" });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  state.admin = await login("ops.admin@example.com", "Str0ng-Admin-Pass");
  const stats = await state.admin.get("/api/admin/stats");
  assert.equal(stats.status, 200);
  assert.ok("pendingProviders" in stats.data && "totalDeposits" in stats.data);
});

it("rejects wrong and expired-style codes, and locks an account after repeated wrong passwords", async () => {
  const client = new Client();
  await client.post("/api/auth/login", { email: "karim.saad@example.com", password: "Customer@123" });
  const wrong = await client.post("/api/auth/verify-code", { code: "000000" === (await codeFor("karim.saad@example.com")) ? "111111" : "000000" });
  assert.equal(wrong.status, 401);
  const attacker = new Client();
  for (let i = 0; i < 8; i++) await attacker.post("/api/auth/login", { email: "nour.mansour@example.com", password: "Wrong-pass-" + i });
  const locked = await attacker.post("/api/auth/login", { email: "nour.mansour@example.com", password: "Customer@123" });
  assert.equal(locked.status, 429);
});

it("records a deposit once, with a reference, even when sent twice or concurrently", async () => {
  const key = "dep-" + Date.now();
  const body = { action: "add", amount: "200", externalReference: "BANK-TEST-0001", idempotencyKey: key, note: "Test deposit" };
  const results = await Promise.all([1, 2, 3].map(() => state.admin.post("/api/admin/users/4/credit", body)));
  assert.equal(results.filter((r) => r.status === 201).length, 1, JSON.stringify(results.map((r) => r.data)));
  assert.ok(results.filter((r) => r.status === 201)[0].data.reference.startsWith("ETD-"));
  const again = await state.admin.post("/api/admin/users/4/credit", { ...body, idempotencyKey: key + "b" });
  assert.equal(again.status, 409, "the same bank transfer can't be recorded twice");
  const [[nour]] = await db.query("SELECT credit FROM users WHERE user_id = 4");
  assert.equal(Number(nour.credit), 200);
  const mail = await latestEmail("SELECT status, subject FROM email_outbox WHERE template = 'wallet.deposit' ORDER BY email_id DESC LIMIT 1");
  assert.equal(mail.subject, "Your EasyTrip Wallet Has Been Successfully Credited");
  assert.equal(mail.status, "skipped");
  const removeTooMuch = await state.admin.post("/api/admin/users/4/credit", { action: "remove", amount: "5000", note: "x" });
  assert.equal(removeTooMuch.status, 409, "no negative balance");
});

it("verifies identity with automated checks that send it to a manual review, then the admin approves", async () => {
  const flow = await verifyIdentity(state.lara, "passport", "passport-valid.png", { surname: "HADDAD", givenNames: "LARA" });
  assert.equal(flow.scan.filled, 7);
  assert.equal(flow.selfie.document.stage, "manual_review");
  const detail = await state.admin.get("/api/admin/verifications/2");
  assert.equal(detail.status, 200);
  const checks = detail.data.verification.automatedChecks.checks;
  assert.ok(["fail", "not_evaluated"].includes(checks.find((c) => c.id === "face_match").result));
  assert.equal(checks.find((c) => c.id === "presentation_attack").result, "not_evaluated");
  assert.equal(detail.data.verification.automatedChecks.face.provider, "local");
  assert.equal(checks.find((c) => c.id === "unchanged_from_mrz").result, "warn", "the user edited the names");
  assert.ok(detail.data.verification.reviewReasons.length > 0);
  const photo = await state.admin.get("/api/admin/verifications/2/document");
  assert.equal(photo.status, 200);
  assert.ok(photo.type.startsWith("image/"));
  const stored = process.env.STORAGE_DRIVER === "database"
    ? (await db.query("SELECT data FROM stored_files WHERE area IN ('documents', 'selfies') AND part = 0"))[0].map((row) => row.data)
    : testPrivateFiles().map((file) => fs.readFileSync(file));
  assert.ok(stored.length > 0);
  for (const bytes of stored) {
    assert.equal(bytes.subarray(0, 6).toString(), "ETENC1", "identity photos are encrypted at rest");
  }
  const approve = await state.admin.post("/api/admin/verifications/2", { decision: "approve" });
  assert.equal(approve.status, 200, JSON.stringify(approve.data));
  const me = await state.lara.get("/api/id-document");
  assert.equal(me.data.stage, "identity_verified");
  const mail = await latestEmail("SELECT subject FROM email_outbox WHERE template = 'identity.verified' ORDER BY email_id DESC LIMIT 1");
  assert.equal(mail.subject, "Your Identity Has Been Successfully Verified");
});

it("refuses a booking above the wallet balance, then holds, rejects (releases) and confirms (invoice) a booking", async () => {
  const [[before]] = await db.query("SELECT credit FROM users WHERE user_id = 2");
  const start = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 42 * 86400000).toISOString().slice(0, 10);
  const tooLong = await state.lara.post("/api/bookings", { accId: 4, startDate: start, endDate: new Date(Date.now() + 69 * 86400000).toISOString().slice(0, 10), travelers: 2 });
  assert.equal(tooLong.status, 409);
  assert.equal(tooLong.data.code, "no-credit");

  const first = await state.lara.post("/api/bookings", { accId: 28, startDate: start, endDate: end, travelers: 2 });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.booking.paymentStatus, "held");
  const duplicate = await state.lara.post("/api/bookings", { accId: 28, startDate: start, endDate: end, travelers: 2 });
  assert.equal(duplicate.status, 409);
  const reject = await state.admin.patch(`/api/admin/bookings/${first.data.booking.id}`, { status: "rejected", note: "Closed for maintenance" });
  assert.equal(reject.status, 200, JSON.stringify(reject.data));
  const rejectAgain = await state.admin.patch(`/api/admin/bookings/${first.data.booking.id}`, { status: "rejected", note: "again" });
  assert.equal(rejectAgain.status, 409, "never released twice");
  const [[afterReject]] = await db.query("SELECT credit FROM users WHERE user_id = 2");
  assert.equal(Number(afterReject.credit), Number(before.credit));

  const second = await state.lara.post("/api/bookings", { accId: 28, startDate: start, endDate: end, travelers: 2, specialRequests: "Late arrival" });
  assert.equal(second.status, 201);
  const confirm = await state.admin.patch(`/api/admin/bookings/${second.data.booking.id}`, { status: "confirmed" });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
  assert.equal(confirm.data.booking.paymentStatus, "captured");
  assert.ok(confirm.data.booking.invoice.number.startsWith("INV-"));
  const pdf = await state.lara.get(`/api/invoices/${confirm.data.booking.invoice.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.data.subarray(0, 5).toString(), "%PDF-");
  assert.equal((await state.admin.get(`/api/invoices/${confirm.data.booking.invoice.id}/pdf`)).status, 200);
  const other = await login("karim.saad@example.com", "Customer@123");
  assert.equal((await other.get(`/api/invoices/${confirm.data.booking.invoice.id}/pdf`)).status, 404, "another customer can't read it");
  const mail = await latestEmail("SELECT subject, attachments FROM email_outbox WHERE template = 'stay.confirmed' ORDER BY email_id DESC LIMIT 1");
  assert.equal(mail.subject, "Booking Confirmed — Get Ready for Your Next Experience!");
  assert.ok(JSON.stringify(mail.attachments).includes("invoice"));
  state.confirmedBooking = second.data.booking;

  const cancel = await state.lara.post(`/api/bookings/${second.data.booking.id}/cancel`);
  assert.equal(cancel.status, 200);
  assert.equal(cancel.data.booking.status, "refunded");
  const [[end2]] = await db.query("SELECT credit FROM users WHERE user_id = 2");
  assert.equal(Number(end2.credit), Number(before.credit));
});

it("never double-books the same nights when two requests race", async () => {
  const start = new Date(Date.now() + 80 * 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 81 * 86400000).toISOString().slice(0, 10);
  const karim = await login("karim.saad@example.com", "Customer@123");
  await db.query("UPDATE id_documents SET status = 'verified' WHERE user_id = 2");
  await db.query(`INSERT INTO id_documents (user_id, document_type, surname, given_names, document_number, issuing_country, nationality, date_of_birth, expiry_date, read_method, same_as_read, check_digits_valid, status)
                  VALUES (3, 'passport', 'SAAD', 'KARIM', 'T0000001', 'LBN', 'LBN', '1990-01-01', '2030-01-01', 'machine_code', 1, 1, 'verified')`);
  const results = await Promise.all([state.lara, karim].map((client) => client.post("/api/bookings", { accId: 30, startDate: start, endDate: end, travelers: 1 })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
});

it("keeps identity verification and business approval separate for a service provider", async () => {
  const provider = new Client();
  const reg = await provider.post("/api/auth/register", { firstName: "Sample", lastName: "Tester", email: "chalet.owner@example.com", password: "Provider123", accountType: "provider" });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.needsCode, true);
  assert.equal((await provider.post("/api/auth/verify-code", { code: await codeFor("chalet.owner@example.com") })).status, 200);
  const profile = { legalName: "Sample Rose Tester", phone: "+961 3 123 456", businessName: "Cedar Test Chalets", category: "chalet", location: "Faraya, Lebanon", description: "Two wooden chalets near the ski slopes, for families and groups." };
  const early = await provider.put("/api/provider/profile", { ...profile, submit: true });
  assert.equal(early.status, 409, "identity first");
  assert.equal((await provider.get("/api/provider/listings")).status, 403);

  await verifyIdentity(provider, "driving_licence", "driving-licence.png", { issuingCountry: "LBN" });
  const submitted = await provider.put("/api/provider/profile", { ...profile, submit: true });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
  assert.equal(submitted.data.profile.phone, "+9613123456");
  const [[{ user_id: providerId }]] = await db.query("SELECT user_id FROM users WHERE email = 'chalet.owner@example.com'");
  state.providerId = providerId;

  const tooEarly = await state.admin.post(`/api/admin/providers/${providerId}/decision`, { decision: "approve" });
  assert.equal(tooEarly.status, 409, "identity must be verified before the business");
  assert.equal((await state.admin.post(`/api/admin/verifications/${providerId}`, { decision: "approve" })).status, 200);
  assert.equal((await provider.get("/api/provider/listings")).status, 403, "identity verified is not enough");
  const me = await provider.get("/api/provider/me");
  assert.equal(me.data.stage, "pending_business_approval");
  assert.equal((await state.admin.post(`/api/admin/providers/${providerId}/decision`, { decision: "approve" })).status, 200);
  assert.equal((await provider.get("/api/provider/listings")).status, 200);
  state.provider = provider;
});

it("lets an approved provider publish a listing, confirm a booking, earn, and withdraw with separate approval and payment", async () => {
  const form = photoForm({
    name: "Cedar Test Chalet", type: "chalet", destId: "9", category: "Cabin", setting: "mountain", price: "150",
    description: "A test chalet.", imageAlt: "A wooden chalet", maxGuests: "4", cancellationPolicy: "Free cancellation up to 7 days before arrival.",
    checkInTime: "14:00", checkOutTime: "11:00",
  }, { image: "passport-valid.jpg" });
  const created = await state.provider.form("/api/provider/listings", form);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  uploadedImages.push(created.data.listing.image);
  const served = await new Client().get("/" + created.data.listing.image);
  assert.equal(served.status, 200, "the uploaded photo is served");
  assert.equal(served.type, "image/jpeg");
  const accId = created.data.listing.id;
  assert.equal((await new Client().get(`/api/stays/${accId}`)).status, 200, "published");

  const start = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 22 * 86400000).toISOString().slice(0, 10);
  const tooMany = await state.lara.post("/api/bookings", { accId, startDate: start, endDate: end, travelers: 6 });
  assert.equal(tooMany.status, 409);
  const booking = await state.lara.post("/api/bookings", { accId, startDate: start, endDate: end, travelers: 2 });
  assert.equal(booking.status, 201, JSON.stringify(booking.data));
  assert.equal((await state.provider.patch(`/api/provider/bookings/${state.confirmedBooking.id}`, { status: "confirmed" })).status, 404, "not their listing");
  const confirmed = await state.provider.patch(`/api/provider/bookings/${booking.data.booking.id}`, { status: "confirmed" });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  let wallet = (await state.provider.get("/api/provider/wallet")).data.wallet;
  assert.equal(wallet.pending, 300);
  assert.equal(wallet.available, 0);
  assert.equal((await state.provider.post("/api/provider/withdrawals", { amount: "50", payoutMethod: "bank_transfer", payoutDetails: "Test Bank, IBAN XX00 TEST" })).status, 409, "nothing available yet");

  await db.query("UPDATE bookings SET start_date = CURDATE() - INTERVAL 3 DAY, end_date = CURDATE() - INTERVAL 1 DAY WHERE booking_id = ?", [booking.data.booking.id]);
  process.env.DB_NAME = TEST_DB;
  process.env.EMAIL_DELIVERY = "off";
  const { runReservationJobs } = await import("../server/utils/scheduler.js");
  const report = await runReservationJobs();
  assert.ok(report.completed >= 1);
  const second = await runReservationJobs();
  assert.equal(second.feedback, 0, "the feedback email is queued only once");
  wallet = (await state.provider.get("/api/provider/wallet")).data.wallet;
  assert.equal(wallet.pending, 0);
  assert.equal(wallet.available, 300);
  const [[feedback]] = await db.query("SELECT COUNT(*) AS n FROM email_outbox WHERE template = 'stay.feedback'");
  assert.equal(feedback.n, 1);

  const over = await state.provider.post("/api/provider/withdrawals", { amount: "300.01", payoutMethod: "bank_transfer", payoutDetails: "Test Bank" });
  assert.equal(over.status, 409, "never more than available");
  const requested = await state.provider.post("/api/provider/withdrawals", { amount: "200", payoutMethod: "bank_transfer", payoutDetails: "Test Bank, IBAN XX00 TEST" });
  assert.equal(requested.status, 201);
  wallet = (await state.provider.get("/api/provider/wallet")).data.wallet;
  assert.deepEqual([wallet.available, wallet.reserved], [100, 200]);
  const id = requested.data.withdrawal.id;
  assert.equal((await state.admin.patch(`/api/admin/withdrawals/${id}`, { status: "approved" })).status, 200);
  wallet = (await state.provider.get("/api/provider/wallet")).data.wallet;
  assert.equal(wallet.totalWithdrawn, 0, "approval is not payment");
  assert.equal((await state.admin.patch(`/api/admin/withdrawals/${id}`, { status: "completed" })).status, 400, "a payment reference is required");
  const done = await state.admin.patch(`/api/admin/withdrawals/${id}`, { status: "completed", externalReference: "TRANSFER-TEST-77" });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal((await state.admin.patch(`/api/admin/withdrawals/${id}`, { status: "completed", externalReference: "X" })).status, 409, "never paid twice");
  wallet = (await state.provider.get("/api/provider/wallet")).data.wallet;
  assert.deepEqual([wallet.available, wallet.reserved, wallet.totalWithdrawn], [100, 0, 200]);
  const mail = await latestEmail("SELECT subject FROM email_outbox WHERE template = 'withdrawal.completed' ORDER BY email_id DESC LIMIT 1");
  assert.equal(mail.subject, "Your EasyTrip Withdrawal Has Been Successfully Processed");

  const another = await state.provider.post("/api/provider/withdrawals", { amount: "100", payoutMethod: "other", payoutDetails: "Cash pickup" });
  const rejected = await state.admin.patch(`/api/admin/withdrawals/${another.data.withdrawal.id}`, { status: "rejected", note: "Missing bank details" });
  assert.equal(rejected.status, 200);
  wallet = (await state.provider.get("/api/provider/wallet")).data.wallet;
  assert.deepEqual([wallet.available, wallet.reserved], [100, 0], "a rejected withdrawal releases the reserved amount");
  const [[check]] = await db.query("SELECT available_balance, reserved_balance FROM provider_wallets WHERE provider_id = ?", [state.providerId]);
  const [[last]] = await db.query("SELECT available_after, reserved_after FROM provider_transactions WHERE provider_id = ? ORDER BY transaction_id DESC LIMIT 1", [state.providerId]);
  assert.equal(String(check.available_balance), String(last.available_after), "the ledger matches the wallet");
});

it("suspends a provider: listings disappear and its business tools stop", async () => {
  const suspend = await state.admin.post(`/api/admin/providers/${state.providerId}/decision`, { decision: "suspend", note: "Test suspension" });
  assert.equal(suspend.status, 200);
  assert.equal((await state.provider.get("/api/provider/wallet")).status, 403);
  const search = await new Client().get("/api/search?q=Cedar%20Test");
  assert.equal(search.data.results.filter((r) => r.title === "Cedar Test Chalet").length, 0);
});

it("suspends an account and blocks it at once; admins see the audit log and the email log", async () => {
  assert.equal((await state.admin.patch("/api/admin/users/4/status", { status: "suspended", reason: "Test" })).status, 200);
  const nourLogin = await new Client().post("/api/auth/login", { email: "nour.mansour@example.com", password: "Customer@123" });
  assert.ok([403, 429].includes(nourLogin.status));
  const audit = await state.admin.get("/api/admin/audit?limit=100");
  const actions = audit.data.entries.map((e) => e.action);
  for (const action of ["wallet.deposit", "identity.approve", "provider.approve", "withdrawal.completed", "account.suspended", "identity.document_photo_viewed"]) {
    assert.ok(actions.includes(action), action);
  }
  const emails = await state.admin.get("/api/admin/emails?limit=100");
  assert.ok(emails.data.emails.length > 5);
  assert.ok(emails.data.emails.every((e) => e.status === "skipped"), "no email was really sent by the tests");
});

it("the header search finds real listings and destinations", async () => {
  const result = await new Client().get("/api/search?q=Faraya");
  assert.equal(result.status, 200);
  assert.ok(result.data.results.some((r) => r.kind === "destination"));
  assert.ok(result.data.results.some((r) => r.kind === "chalet" || r.kind === "hotel"));
  assert.ok(result.data.results.some((r) => r.kind === "flight"));
});
