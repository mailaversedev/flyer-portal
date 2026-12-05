const test = require("node:test");
const assert = require("node:assert/strict");
const createRegisterRouter = require("../routes/auth/register");

function harness() {
  const writes = [];
  const db = {
    collection(name) {
      return {
        where() {
          return { limit: () => ({ get: async () => ({ empty: true }) }) };
        },
        doc() { return { id: `${name}-id`, name }; },
      };
    },
    async runTransaction(fn) {
      return fn({ set(ref, data) { writes.push({ ref, data }); } });
    },
  };
  const router = createRegisterRouter({
    db,
    JWT_SECRET: "test-secret",
    JWT_OPTIONS: {},
    LEGACY_JWT_OPTIONS: {},
    ROTATING_SESSION_MODE: "rotating",
    normalizeEmail: (email) => email.trim().toLowerCase(),
    isValidEmail: (email) => /\S+@\S+\.\S+/.test(email),
    findUserByEmail: async () => null,
    createRefreshSession: async () => ({
      refreshToken: "refresh",
      expiresAt: "2099-01-01",
    }),
  });
  const handler = router.stack.find((layer) => layer.route?.path === "/register")
    .route.stack[0].handle;
  return {
    writes,
    async register(phoneNumber, includePhone = true) {
      const body = {
        username: "user",
        email: "user@example.com",
        password: "password",
        sessionMode: "rotating",
      };
      if (includePhone) body.phoneNumber = phoneNumber;
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; },
      };
      await handler({ body, get: () => null }, res);
      return res;
    },
  };
}

test("registration stores an optional international number", async () => {
  const fixture = harness();
  const response = await fixture.register(" +85291234567 ");
  assert.equal(response.statusCode, 201);
  assert.equal(fixture.writes[0].ref.name, "users");
  assert.equal(fixture.writes[0].data.phoneNumber, "+85291234567");
  assert.equal(response.body.data.refreshToken, "refresh");
  assert.equal("phoneNumber" in response.body.data.user, false);
});

test("older clients and blank phone numbers remain supported", async () => {
  for (const [value, include] of [[undefined, false], ["", true], ["  ", true]]) {
    const fixture = harness();
    const response = await fixture.register(value, include);
    assert.equal(response.statusCode, 201);
    assert.equal("phoneNumber" in fixture.writes[0].data, false);
  }
});

test("invalid phone numbers are rejected before creating a user", async () => {
  for (const value of [null, 123, "91234567", "+012345", "+1", "+1234567890123456", "+852 91234567", "+85291234567\nx"]) {
    const fixture = harness();
    const response = await fixture.register(value);
    assert.equal(response.statusCode, 400, String(value));
    assert.equal(fixture.writes.length, 0);
  }
});
