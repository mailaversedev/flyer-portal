const test = require("node:test");
const assert = require("node:assert/strict");

function harness(initialPhone = "+85291234567") {
  const user = {
    username: "user",
    displayName: "User",
    phoneNumber: initialPhone,
    profile: { gender: "Female", district: "Central" },
    onboardingGiftGrantedAt: "2026-01-01",
  };
  const wallet = { id: "wallet-id", ref: { collection: "wallets" }, data: () => ({ balance: 50 }) };
  const db = {
    collection(name) {
      return {
        doc(id) {
          return {
            collection: name,
            id,
            get: async () => ({ id, exists: true, data: () => user }),
          };
        },
        where() {
          return { collection: name, limit() { return this; } };
        },
      };
    },
    async runTransaction(fn) {
      await fn({
        async get(ref) {
          if (ref.collection === "users") return { exists: true, data: () => user };
          if (ref.collection === "wallets") return { empty: false, docs: [wallet] };
          if (ref.collection === "transactions") return { docs: [] };
          throw new Error("Unexpected read");
        },
        set(ref, updates) {
          assert.equal(ref.collection, "users");
          Object.assign(user, updates, {
            profile: { ...user.profile, ...updates.profile },
          });
        },
        update() { assert.fail("Existing onboarding gift must not be granted twice"); },
      });
    },
  };

  const adminPath = require.resolve("firebase-admin");
  const dbPath = require.resolve("../config/firestore");
  const originalDb = require.cache[dbPath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: () => db } };
  const userPath = require.resolve("../routes/user");
  const originalAdmin = require.cache[adminPath];
  const originalUser = require.cache[userPath];
  require.cache[adminPath] = {
    id: adminPath,
    filename: adminPath,
    loaded: true,
    exports: { firestore: () => db },
  };
  delete require.cache[userPath];
  let router;
  try {
    router = require(userPath);
  } finally {
    if (originalDb) require.cache[dbPath] = originalDb;
    else delete require.cache[dbPath];
    if (originalAdmin) require.cache[adminPath] = originalAdmin;
    else delete require.cache[adminPath];
    if (originalUser) require.cache[userPath] = originalUser;
    else delete require.cache[userPath];
  }
  async function invoke(method, body = {}) {
    const handler = router.stack.find((layer) =>
      layer.route?.path === "/profile" && layer.route.methods[method],
    ).route.stack[0].handle;
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; },
    };
    await handler({ user: { userId: "user-id" }, body }, res);
    return res;
  }
  return { user, invoke };
}

test("profile returns, updates, and clears the top-level phone number", async () => {
  const fixture = harness();
  assert.equal((await fixture.invoke("get")).body.data.phoneNumber, "+85291234567");
  assert.equal((await fixture.invoke("put", {
    displayName: "New name", phoneNumber: " +14155552671 ", gender: "Male",
  })).statusCode, 200);
  assert.equal(fixture.user.phoneNumber, "+14155552671");
  assert.equal(fixture.user.displayName, "New name");
  assert.deepEqual(fixture.user.profile, { gender: "Male", district: "Central" });
  assert.equal("phoneNumber" in fixture.user.profile, false);
  assert.equal((await fixture.invoke("get")).body.data.phoneNumber, "+14155552671");
  assert.equal((await fixture.invoke("put", { phoneNumber: " " })).statusCode, 200);
  assert.equal((await fixture.invoke("get")).body.data.phoneNumber, "");
});

test("profile updates from older clients leave the phone number untouched", async () => {
  const fixture = harness();
  assert.equal((await fixture.invoke("put", { gender: "Male" })).statusCode, 200);
  assert.equal(fixture.user.phoneNumber, "+85291234567");
});

test("profile rejects malformed numbers without writing any fields", async () => {
  for (const phoneNumber of [null, 123, "91234567", "+012345", "+1", "+1234567890123456", "+852 91234567"]) {
    const fixture = harness();
    const response = await fixture.invoke("put", { phoneNumber, gender: "Male" });
    assert.equal(response.statusCode, 400, String(phoneNumber));
    assert.equal(fixture.user.phoneNumber, "+85291234567");
    assert.equal(fixture.user.profile.gender, "Female");
  }
});
