const test = require("node:test");
const assert = require("node:assert/strict");

test("campaign engagement counts distinct users per flyer and is company scoped", async () => {
  const docs = [
    ["users/u1/coupons/one", { companyId: "shop", flyerId: "one", isUsed: true }],
    ["users/u1/coupons/second", { companyId: "shop", flyerId: "one", isUsed: true }],
    ["users/u2/coupons/one", { companyId: "shop", flyerId: "one", isUsed: false }],
    ["users/u1/coupons/two", { companyId: "shop", flyerId: "two", isUsed: false }],
    ["users/u3/coupons/one", { companyId: "other", flyerId: "one", isUsed: true }],
    ["companies/shop/coupons/one", { companyId: "shop", flyerId: "one", isUsed: true }],
  ];
  let queriedCompany;
  const db = {
    collectionGroup(name) {
      assert.equal(name, "coupons");
      return {
        where(field, op, value) {
          assert.equal(field, "companyId");
          assert.equal(op, "==");
          queriedCompany = value;
          return this;
        },
        orderBy(field, direction) {
          assert.equal(field, "claimedAt");
          assert.equal(direction, "desc");
          return this;
        },
        async get() {
          return { docs: docs.filter(([, data]) => data.companyId === queriedCompany)
            .map(([path, data]) => ({ ref: { path }, data: () => data })) };
        },
      };
    },
  };
  const adminPath = require.resolve("firebase-admin");
  const dbPath = require.resolve("../config/firestore");
  const savedDb = require.cache[dbPath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: () => db } };
  const routerPath = require.resolve("../routes/coupon");
  const savedAdmin = require.cache[adminPath];
  const savedRouter = require.cache[routerPath];
  require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: { firestore: () => db } };
  delete require.cache[routerPath];
  try {
    const router = require(routerPath);
    const handler = router.stack.find((layer) => layer.route?.path === "/campaign-engagement").route.stack[0].handle;
    async function invoke(user, flyerIds = "one,two") {
      const res = {
        status(code) { this.code = code; return this; },
        json(body) { this.body = body; return this; },
      };
      await handler({ user, query: { flyerIds } }, res);
      return res;
    }
    const result = await invoke({ companyId: "shop" });
    assert.equal(result.code, 200);
    assert.deepEqual(result.body.data, {
      one: { downloaders: 2, used: 1 },
      two: { downloaders: 1, used: 0 },
    });
    assert.deepEqual(result.body.summary, { downloaders: 2, used: 1 });
    assert.deepEqual((await invoke({ companyId: "shop" }, "two")).body.summary, { downloaders: 1, used: 0 });
    assert.equal((await invoke({})).code, 400);
    assert.equal((await invoke({ companyId: "shop" }, "")).code, 400);
    db.collectionGroup = () => { throw new Error("query failed"); };
    assert.equal((await invoke({ companyId: "shop" })).code, 500);
  } finally {
    if (savedDb) require.cache[dbPath] = savedDb;
    else delete require.cache[dbPath];
    if (savedAdmin) require.cache[adminPath] = savedAdmin;
    else delete require.cache[adminPath];
    if (savedRouter) require.cache[routerPath] = savedRouter;
    else delete require.cache[routerPath];
  }
});
