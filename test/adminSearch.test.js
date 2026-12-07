const test = require("node:test");
const assert = require("node:assert/strict");
const { Firestore } = require("@google-cloud/firestore");
const createRouter = require("../routes/admin/search");

function harness(records = {}) {
  const calls = [];
  const firestore = new Firestore({ projectId: "test", databaseId: "test" });
  const db = {
    collection(name) {
      return {
        doc: (id) => firestore.collection(name).doc(id),
        where() { return this; },
        async get() { return { docs: [] }; },
      };
    },
    pipeline() {
      let source;
      const call = { filters: [] };
      return {
        collection(name) { source = name; call.source = name; return this; },
        search(options) { call.query = options.query._expr.params[0].value; return this; },
        where(value) { call.filters.push(value); return this; },
        sort(value) { call.sort = value; return this; },
        limit(value) { call.limit = value; return this; },
        async execute() {
          calls.push(call);
          const rows = records[source] || [];
          const cursor = call.filters.find((filter) => filter._expr._methodName === "greater_than");
          const after = cursor?._expr.params[1].value.path.split("/").at(-1);
          return { results: rows.filter((row) => !after || row.id > after).slice(0, call.limit)
            .map((row) => ({ id: row.id, data: () => row })) };
        },
      };
    },
    async getAll(...refs) { return refs.map(() => ({ exists: true, data: () => ({ pool: 1 }) })); },
  };
  const serialize = (source) => (doc) => ({ id: doc.id, source, ...doc.data() });
  const handler = createRouter({ db, serializeAdminUser: serialize("user"), serializeCrmContact: serialize("crm_contact") })
    .stack[0].route.stack[0].handle;
  async function invoke(page, query, user = { role: "super-admin" }) {
    const res = {
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; this.code ||= 200; return this; },
    };
    await handler({ params: { page }, query, user }, res);
    return res;
  }
  return { calls, invoke };
}

test("admin search scopes each page and serializes flyers and blogs", async () => {
  const { calls, invoke } = harness({
    flyers: [{ id: "flyer1", header: "Summer sale" }],
    jetsoPosts: [{ id: "post1", kind: "blog", channel: "jetso", draft: { header: "Sale" } }],
  });
  const flyers = await invoke("flyers", { q: "Summer -sale" });
  assert.equal(flyers.code, 200);
  assert.equal(calls[0].source, "flyers");
  assert.equal(calls[0].query, "Summer sale");
  assert.equal(flyers.body.data[0].lottery.pool, 1);
  const blog = await invoke("jetso-blog", { q: "sale" });
  assert.equal(blog.body.data[0].draft.header, "Sale");
  assert.equal(calls[1].source, "jetsoPosts");
  assert.equal(calls[1].filters.length, 2);
  for (const [page, source] of [["companies", "companies"], ["credit-requests", "creditRequests"]]) {
    assert.equal((await invoke(page, { q: "sale" })).code, 200);
    assert.equal(calls.at(-1).source, source);
  }
  await invoke("credit-requests", { q: "bank_transfer" });
  assert.equal(calls.at(-1).query, "bank_transfer");
});

test("users search paginates across registered users and CRM contacts", async () => {
  for (const userCount of [24, 25, 26]) {
    const users = Array.from({ length: userCount }, (_, i) => ({ id: `u${String(i).padStart(2, "0")}` }));
    const contacts = [{ id: "c01" }, { id: "c02" }];
    const { invoke } = harness({ users, crm_contacts: contacts });
    const first = await invoke("users", { q: "Jane" });
    assert.equal(first.body.data.length, 25);
    assert.ok(first.body.pagination.nextCursor);
    const second = await invoke("users", { q: "Jane", cursor: first.body.pagination.nextCursor });
    assert.deepEqual(
      [...first.body.data, ...second.body.data].map((entry) => entry.id),
      [...users, ...contacts].map((entry) => entry.id),
    );
    assert.equal(second.body.pagination.nextCursor, null);
  }
});

test("admin search rejects invalid pages, terms, and cursors", async () => {
  const { invoke } = harness();
  assert.equal((await invoke("users", { q: "name" }, { role: "staff" })).code, 403);
  for (const [page, query] of [
    ["__proto__", { q: "name" }], ["wallets", { q: "name" }],
    ["users", { q: "!" }], ["users", { q: "a".repeat(101) }],
    ["users", { q: "name", cursor: "bad!" }],
    ["users", { q: "name", cursor: Buffer.from(JSON.stringify({ source: "flyers", id: "a" })).toString("base64url") }],
  ]) assert.equal((await invoke(page, query)).code, 400);
});
