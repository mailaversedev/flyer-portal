const test = require("node:test");
const assert = require("node:assert/strict");

const authPath = require.resolve("../routes/auth");
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { authenticateToken() {} } };
const firebasePath = require.resolve("firebase-admin");
const state = {};
const firebase = { firestore: () => ({
  collection: (...args) => state.db.collection(...args),
  runTransaction: (...args) => state.db.runTransaction(...args),
}) };
firebase.firestore.FieldValue = { increment: (value) => value };
require.cache[firebasePath] = { id: firebasePath, filename: firebasePath, loaded: true, exports: firebase };
const dbPath = require.resolve("../config/firestore");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: firebase.firestore } };
const router = require("../routes/lottery");
const { SCAN_SESSIONS, getJetsoScanUrl, sessionId } = require("../services/jetsoScanRewards");

function harness({ website = "https://example.com/", failCommit = false, commitError, jetso = false } = {}) {
  const flyer = { type: "qr", status: "active", website, rewardPolicy: jetso ? "qr_jetso_v1" : "qr_scan_v1", lottery: {}, targetBudget: { budget: 500 } };
  if (jetso) flyer.companyId = "merchant";
  const sessions = new Map();
  let savedClaim;
  const writes = [];
  const claimRef = { kind: "claim" };
  const flyerRef = { kind: "flyer", get: async () => ({ exists: true, data: () => flyer }) };
  const poolRef = { kind: "pool", collection: () => ({ doc: () => claimRef }) };
  const walletRef = { kind: "wallet" };
  const db = {
    collection(name) {
      if (name === "flyers") return { doc: () => flyerRef };
      if (name === "lottery") return { doc: () => poolRef };
      if (name === "wallets") return { where: () => ({ limit: () => ({ get: async () => ({ empty: false, docs: [{ ref: walletRef }] }) }) }) };
      if (name === "transactions") return { doc: () => ({ kind: "transaction" }) };
      if (name === "users") return { doc: () => ({ collection: () => ({ doc: () => ({ kind: "stats" }) }) }) };
      if (name === "companies") return { doc: () => ({ collection: () => ({ doc: () => ({ kind: "stats" }) }) }) };
      if (name === SCAN_SESSIONS) return { doc: (id) => ({ kind: "session", id, create: async (data) => sessions.set(id, data) }) };
      throw new Error(`Unexpected collection: ${name}`);
    },
    async runTransaction(fn) {
      const result = await fn({
        async get(ref) {
          if (ref.kind === "flyer") return { exists: true, data: () => flyer };
          if (ref.kind === "session") return { exists: sessions.has(ref.id), data: () => sessions.get(ref.id) };
          if (ref.kind === "claim") return { exists: Boolean(savedClaim), data: () => savedClaim };
          if (ref.kind === "stats") return { exists: false };
          if (ref.kind === "pool") return { exists: true, data: () => ({ claims: 0, remaining: 1, lotteryMoney: 100, maxUsers: 2 }) };
          if (ref.kind === "wallet") return { exists: true, id: "wallet", data: () => ({ balance: 0 }) };
          throw new Error(`Unexpected read: ${ref.kind}`);
        },
        update(ref, data) { writes.push({ kind: ref.kind, data }); },
        set(ref, data) { writes.push({ kind: ref.kind, data }); },
      });
      if (commitError) throw commitError;
      if (failCommit) throw new Error("commit failed");
      savedClaim = writes.find((entry) => entry.kind === "claim")?.data;
      return result;
    },
  };
  state.db = db;
  const invoke = async (method, scannedValue, { path = "/", userId = "user", verifiedAppCheck, jetsoClaim } = {}) => {
    const handler = router.stack.find((layer) => layer.route?.path === path && layer.route.methods[method.toLowerCase()]).route.stack.at(-1).handle;
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await handler({ method, user: { userId }, verifiedAppCheck, query: { flyerId: "flyer" }, body: { flyerId: "flyer", scannedValue, jetsoClaim } }, res);
    return res;
  };
  return { invoke, writes, sessions };
}

test("new scan rewards reject GET and unrelated QR contents", async () => {
  const f = harness();
  assert.equal((await f.invoke("GET")).statusCode, 403);
  assert.equal((await f.invoke("POST", "https://wrong.example/")).statusCode, 403);
  assert.equal(f.writes.length, 0);
});

test("matching scan claims no more than the remaining pool", async () => {
  const f = harness();
  const res = await f.invoke("POST", "https://example.com/");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.reward, 1);
  assert.equal(f.writes.find((entry) => entry.kind === "wallet").data.balance, 1);
});

test("a failed transaction commit does not return a successful reward", async () => {
  const f = harness({ failCommit: true });
  const res = await f.invoke("POST", "https://example.com/");
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { success: false, message: "Internal server error" });
});

test("unexpected errors with status codes do not expose exception details", async () => {
  const f = harness({ commitError: Object.assign(new Error("private database detail"), { status: 503 }) });
  const res = await f.invoke("POST", "https://example.com/");
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { success: false, message: "Internal server error" });
});

test("known claim errors retain their safe status and message", async () => {
  for (const [status, message] of [
    [409, "Flyer is no longer eligible for this scan reward"],
    [404, "User wallet not found"],
  ]) {
    const f = harness({ commitError: Object.assign(new Error(message), { status }) });
    const res = await f.invoke("POST", "https://example.com/");
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, { success: false, message });
  }
});

test("Jetso scans do not pay until an attested, account-bound page claim", async () => {
  const website = getJetsoScanUrl("merchant", "https://jetso.example");
  const f = harness({ website, jetso: true });
  const options = { verifiedAppCheck: true };
  assert.equal((await f.invoke("GET")).statusCode, 403);
  assert.equal((await f.invoke("POST", website, options)).statusCode, 403);
  assert.equal((await f.invoke("POST", website, { path: "/jetso-scan" })).statusCode, 403);
  assert.equal((await f.invoke("POST", "https://other.example", { ...options, path: "/jetso-scan" })).statusCode, 409);
  const scan = await f.invoke("POST", website, { ...options, path: "/jetso-scan" });
  assert.equal(scan.statusCode, 200);
  assert.deepEqual(Object.keys(scan.body).sort(), ["success", "ticket"]);
  const { ticket } = scan.body;
  const session = f.sessions.get(sessionId(ticket));
  const jetsoClaim = `${ticket}.${session.proof}`;
  assert.equal((await f.invoke("POST", null, { ...options, jetsoClaim: `${ticket}.${"x".repeat(43)}` })).statusCode, 409);
  assert.equal((await f.invoke("POST", null, { ...options, jetsoClaim, userId: "other" })).statusCode, 409);
  assert.equal((await f.invoke("POST", null, { jetsoClaim })).statusCode, 403);
  assert.equal(f.writes.length, 0);
  const result = await f.invoke("POST", null, { ...options, jetsoClaim });
  assert.equal(result.body.reward, 1);
  assert.equal(f.writes.find((entry) => entry.kind === "wallet").data.balance, 1);
  const repeated = await f.invoke("POST", null, { ...options, jetsoClaim });
  assert.equal(repeated.body.message, "Already claimed");
  assert.equal(f.writes.filter((entry) => entry.kind === "wallet").length, 1);
  session.expiresAtMs = Date.now() - 1;
  assert.equal((await f.invoke("POST", null, { ...options, jetsoClaim })).statusCode, 409);
});
