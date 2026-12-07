const test = require("node:test");
const assert = require("node:assert/strict");

const authPath = require.resolve("../routes/auth");
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { authenticateToken() {} } };
const createSearchRouter = require("../routes/flyer/search");

function harness({ rows = [], companyId = "shop", fail = false } = {}) {
  const calls = { filters: [], sorts: [] };
  const pipeline = {
    collection(name) { calls.collection = name; return this; },
    search(options) { calls.search = options; return this; },
    where(value) { calls.filters.push(value); return this; },
    sort(...values) { calls.sorts = values; return this; },
    limit(value) { calls.limit = value; return this; },
    async execute() {
      if (fail) throw new Error("Firestore unavailable");
      return { results: rows.map((row) => ({ id: row.id, data: () => row })) };
    },
  };
  const db = {
    pipeline: () => pipeline,
    collection(name) {
      return { doc: (id) => ({
        path: `${name}/${id}`,
        async get() {
          assert.equal(name, "staffs");
          return { exists: !!companyId, data: () => ({ companyId }) };
        },
      }) };
    },
    async getAll(...refs) {
      return refs.map(() => ({ exists: true, data: () => ({ claims: 1 }) }));
    },
  };
  const handler = createSearchRouter({ db }).stack[0].route.stack.at(-1).handle;
  const invoke = async (query, user = { userId: "staff", aud: "flyer-portal-staff", companyId: "forged" }) => {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ user, query }, res);
    return res;
  };
  return { calls, invoke };
}

test("search scopes title, type and company before pagination", async () => {
  const rows = Array.from({ length: 26 }, (_, i) => ({
    id: `id${i}`, companyId: "shop", type: "leaflet", createdAt: "2026-01-01",
    logoImage: "removed", header: "Summer sale",
  }));
  const { calls, invoke } = harness({ rows });
  const first = await invoke({ q: "Summer -sale", type: "leaflet" });
  assert.equal(first.code, 200);
  assert.equal(first.body.data.length, 25);
  assert.equal(first.body.data[0].lottery.claims, 1);
  assert.equal(first.body.data[0].logoImage, undefined);
  assert.equal(calls.collection, "flyers");
  assert.equal(calls.search.query._expr.params[0].value, "header:Summer header:sale");
  assert.deepEqual(calls.filters.map((filter) => filter._expr.params[1].value), ["shop", "leaflet"]);
  assert.equal(calls.limit, 26);
  assert.equal(calls.sorts.length, 2);
  assert.deepEqual(JSON.parse(Buffer.from(first.body.pagination.nextCursor, "base64url").toString()), {
    id: "id24", createdAt: "2026-01-01",
  });
  calls.filters.length = 0;
  const second = await invoke({ q: "Summer", type: "leaflet", cursor: first.body.pagination.nextCursor });
  assert.equal(second.code, 200);
  assert.equal(calls.filters[2]._expr._methodName, "or");
});

test("search rejects invalid input, non-staff accounts, and missing companies", async () => {
  const { invoke } = harness();
  assert.equal((await invoke({ q: "sale", type: "qr" }, { userId: "user", aud: "flyer-portal-users" })).code, 403);
  for (const query of [
    { q: "", type: "qr" }, { q: "!", type: "qr" }, { q: "x".repeat(101), type: "qr" },
    { q: "sale", type: "event" }, { q: "sale", type: "qr", cursor: "bad!" },
  ]) assert.equal((await invoke(query)).code, 400);
  assert.equal((await harness({ companyId: null }).invoke({ q: "sale", type: "qr" })).code, 403);
});

test("search fails closed on other-company results and Firestore errors", async () => {
  const oldError = console.error;
  console.error = () => {};
  try {
    const row = { id: "other", companyId: "other", type: "qr", createdAt: "2026" };
    assert.equal((await harness({ rows: [row] }).invoke({ q: "sale", type: "qr" })).code, 500);
    assert.equal((await harness({ fail: true }).invoke({ q: "sale", type: "qr" })).code, 500);
  } finally {
    console.error = oldError;
  }
});
