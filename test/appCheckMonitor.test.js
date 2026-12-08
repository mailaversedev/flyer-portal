const test = require("node:test");
const assert = require("node:assert/strict");
const { createAppCheckMonitor } = require("../services/appCheckMonitor");

async function run(headers, verifyToken) {
  const entries = [];
  let continued = 0;
  const middleware = createAppCheckMonitor({
    verifyToken,
    log: (entry) => entries.push(entry),
  });
  await middleware(
    { method: "POST", get: (name) => headers[name] },
    {},
    () => { continued++; },
  );
  assert.equal(continued, 1);
  return entries;
}

test("ignores unmarked legacy and web requests", async () => {
  const entries = await run({}, () => assert.fail("unexpected verification"));
  assert.deepEqual(entries, []);
});

test("records missing, valid and failed tokens without blocking", async () => {
  const mobile = { "X-Mailaverse-Client": "mobile" };
  assert.equal((await run(mobile, () => assert.fail())).at(0).outcome, "missing");

  const verified = await run(
    { ...mobile, "X-Firebase-AppCheck": "secret-token" },
    async (token) => {
      assert.equal(token, "secret-token");
      return { app_id: "mobile-app-id" };
    },
  );
  assert.equal(verified[0].outcome, "verified");
  assert.equal(verified[0].appId, "mobile-app-id");

  const failed = await run(
    { ...mobile, "X-Firebase-AppCheck": "secret-token" },
    async () => { throw Object.assign(new Error("secret-token"), { code: "app-check/invalid-argument" }); },
  );
  assert.equal(failed[0].outcome, "verification_failed");
  assert.equal(failed[0].errorCode, "app-check/invalid-argument");
  assert.ok(!JSON.stringify([...verified, ...failed]).includes("secret-token"));
});

test("verifies tokens even without the mobile marker", async () => {
  const entries = await run(
    { "X-Firebase-AppCheck": "token" },
    async () => ({ app_id: "app" }),
  );
  assert.equal(entries[0].client, "other");
  assert.equal(entries[0].outcome, "verified");
});

test("continues if verification stalls", async () => {
  const entries = [];
  let continued = 0;
  const middleware = createAppCheckMonitor({
    verifyToken: () => new Promise(() => {}),
    verificationTimeoutMs: 5,
    log: (entry) => entries.push(entry),
  });
  await middleware(
    { method: "POST", get: (name) => name === "X-Firebase-AppCheck" ? "token" : undefined },
    {},
    () => { continued++; },
  );
  assert.equal(continued, 1);
  assert.equal(entries[0].errorCode, "verification-timeout");
});
