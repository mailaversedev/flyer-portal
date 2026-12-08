const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-only-signing-key";
const firestorePath = require.resolve("../config/firestore");
require.cache[firestorePath] = {
  id: firestorePath, filename: firestorePath, loaded: true,
  exports: { getDb: () => ({}) },
};
const { authenticateToken } = require("../routes/auth/context");
const authPath = require.resolve("../routes/auth");
require.cache[authPath] = {
  id: authPath, filename: authPath, loaded: true, exports: { authenticateToken },
};
const createListingRouter = require("../routes/flyer/listing");

const records = {
  published: { companyId: "shop", type: "leaflet", logoImage: "large", scheduledAt: "2020-01-01T00:00:00Z" },
  unscheduled: { companyId: "shop", type: "leaflet" },
  future: { companyId: "shop", type: "leaflet", scheduledAt: "2999-01-01T00:00:00Z" },
  invalid: { companyId: "shop", type: "leaflet", scheduledAt: "invalid" },
};

const db = {
  collection(name) {
    return {
      doc(id) {
        return {
          async get() {
            if (name === "lottery") {
              return { exists: id === "published", data: () => ({ remaining: 5 }) };
            }
            return { id, exists: !!records[id], data: () => records[id] };
          },
        };
      },
    };
  },
};

const router = createListingRouter({ db });
const token = (claims, options = {}) => jwt.sign(claims, "test-only-signing-key", {
  issuer: "flyer-portal", audience: "flyer-portal-users", expiresIn: "1h", ...options,
});

async function request(flyerId, authorization) {
  const route = router.stack.find((layer) => layer.route?.path === "/flyer/:flyerId").route;
  const req = { params: { flyerId }, headers: {} };
  if (authorization !== undefined) req.headers.authorization = authorization;
  const res = {
    headers: {},
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  for (const layer of route.stack) {
    let next = false;
    await layer.handle(req, res, () => { next = true; });
    if (!next) break;
  }
  assert.equal(res.headers["Cache-Control"], "private, no-store");
  return res;
}

test("public flyer lookup supports guests and includes listing metadata", async () => {
  const response = await request("published");
  assert.equal(response.code, 200);
  assert.equal(response.body.data.id, "published");
  assert.deepEqual(response.body.data.lottery, { remaining: 5 });
  assert.equal(response.body.data.logoImage, undefined);
  assert.equal((await request("unscheduled")).code, 200);
  assert.equal((await request("published", `Bearer ${token({ companyId: "other" })}`)).code, 200);
});

test("public lookup hides missing, future and invalid-schedule flyers", async () => {
  for (const id of ["missing", "future", "invalid"]) {
    assert.equal((await request(id)).code, 404, id);
    assert.equal((await request(id, `Bearer ${token({ companyId: "other" })}`)).code, 404, id);
  }
});

test("verified owners and admins can read scheduled flyers", async () => {
  assert.equal((await request("future", `Bearer ${token({ companyId: "shop" })}`)).code, 200);
  assert.equal((await request("future", `Bearer ${token({ role: "super-admin" })}`)).code, 200);
});

test("invalid, expired and forged tokens cannot grant privileged access", async () => {
  const forged = jwt.sign({ role: "super-admin" }, "wrong-key", {
    issuer: "flyer-portal", audience: "flyer-portal-users",
  });
  const expired = token({ role: "super-admin" }, { expiresIn: -1 });
  for (const authorization of ["Bearer invalid", `Bearer ${forged}`, `Bearer ${expired}`, "Bearer"]) {
    assert.equal((await request("future", authorization)).code, 401);
  }
});
