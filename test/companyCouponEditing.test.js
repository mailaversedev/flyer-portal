const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { claimDocumentId } = require("../services/flyerCoupons");

function loadCompanyRouter() {
  const authPath = require.resolve("../routes/auth");
  const routerPath = require.resolve("../routes/flyer/company");
  const savedAuth = require.cache[authPath];
  const savedRouter = require.cache[routerPath];
  require.cache[authPath] = {
    id: authPath, filename: authPath, loaded: true,
    exports: {
      authenticateToken: (req, res, next) => {
        if (!req.headers.authorization) return res.status(401).json({ success: false });
        req.user = { companyId: req.headers.authorization };
        next();
      },
    },
  };
  delete require.cache[routerPath];
  try {
    return require(routerPath);
  } finally {
    if (savedAuth) require.cache[authPath] = savedAuth;
    else delete require.cache[authPath];
    if (savedRouter) require.cache[routerPath] = savedRouter;
    else delete require.cache[routerPath];
  }
}

function createDb(docs) {
  function snapshot(ref) {
    return {
      id: ref.id, ref, exists: docs.has(ref.path),
      data: () => structuredClone(docs.get(ref.path)),
    };
  }
  function collection(path) {
    return {
      doc: (id) => ref(`${path}/${id}`),
      where: (field, op, value) => ({
        isQuery: true,
        get: async () => ({
          docs: [...docs.keys()]
            .filter((key) => key.startsWith(`${path}/`) && key.split("/").length === 2)
            .map((key) => snapshot(ref(key)))
            .filter((doc) => doc.data()[field] === value),
        }),
      }),
    };
  }
  function ref(path) {
    return {
      path, id: path.split("/").at(-1),
      collection: (name) => collection(`${path}/${name}`),
      get: async () => snapshot(ref(path)),
    };
  }
  return {
    collection,
    async runTransaction(callback) {
      const writes = [];
      const transaction = {
        get: async (target) => target.isQuery ? target.get() : snapshot(target),
        update: (target, data) => writes.push(() => docs.set(target.path, { ...docs.get(target.path), ...data })),
        set: (target, data, options) => writes.push(() => docs.set(
          target.path, options?.merge ? { ...docs.get(target.path), ...data } : data,
        )),
        delete: (target) => writes.push(() => docs.delete(target.path)),
      };
      const result = await callback(transaction);
      writes.forEach((write) => write());
      return result;
    },
  };
}

async function setup(t) {
  const coupons = [
    { id: "primary", couponType: "fixed", termsConditions: "Old", downloadCount: 2, quantity: 3 },
    { id: "second", couponType: "free", termsConditions: "Second", downloadCount: 1, quantity: 2 },
  ];
  const secondaryId = claimDocumentId("flyer-a", coupons[1], 1);
  const docs = new Map([
    ["flyers/flyer-a", { companyId: "company-a", type: "qr", coupon: coupons[0], coupons }],
    ["companies/company-a/coupons/flyer-a", { ...coupons[0], updatedAt: "rev1" }],
    [`companies/company-a/coupons/${secondaryId}`, { ...coupons[1], updatedAt: "rev2" }],
    ["users/user-a/coupons/flyer-a", { termsConditions: "Old", couponType: "fixed" }],
  ]);
  const app = express();
  app.use(express.json());
  app.use(loadCompanyRouter()({ db: createDb(docs) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const request = (id, method = "GET", body, company = "company-a") =>
    fetch(`http://127.0.0.1:${server.address().port}/company/me/coupons/${id}`, {
      method,
      headers: { "Content-Type": "application/json", ...(company ? { Authorization: company } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return { docs, secondaryId, request };
}

test("editing a primary coupon updates the flyer and library but not prior claims", async (t) => {
  const { docs, request } = await setup(t);
  const loaded = await request("flyer-a");
  assert.equal(loaded.status, 200);
  assert.equal((await loaded.json()).data.termsConditions, "Old");
  const response = await request("flyer-a", "PATCH", {
    expectedUpdatedAt: "rev1",
    coupon: { couponType: "percentage", termsConditions: "New", discountValue: "20", quantity: 4 },
  });
  assert.equal(response.status, 200);
  const flyer = docs.get("flyers/flyer-a");
  assert.equal(flyer.coupon.termsConditions, "New");
  assert.deepEqual(flyer.coupon, flyer.coupons[0]);
  assert.equal(flyer.coupon.downloadCount, 2);
  assert.equal(flyer.coupons[1].termsConditions, "Second");
  const library = docs.get("companies/company-a/coupons/flyer-a");
  assert.equal(library.termsConditions, "New");
  assert.equal(library.flyerId, "flyer-a");
  assert.equal(docs.get("users/user-a/coupons/flyer-a").termsConditions, "Old");
});

test("legacy secondary entries resolve their flyer and only edit the selected coupon", async (t) => {
  const { docs, secondaryId, request } = await setup(t);
  const response = await request(secondaryId, "PATCH", {
    expectedUpdatedAt: "rev2", coupon: { termsConditions: "Updated second" },
  });
  assert.equal(response.status, 200);
  const flyer = docs.get("flyers/flyer-a");
  assert.equal(flyer.coupon.termsConditions, "Old");
  assert.equal(flyer.coupons[1].termsConditions, "Updated second");
  assert.equal(docs.get(`companies/company-a/coupons/${secondaryId}`).flyerId, "flyer-a");
});

test("rejects unauthorized, invalid, stale, exhausted, missing, and unlinked updates", async (t) => {
  const { docs, request } = await setup(t);
  assert.equal((await request("flyer-a", "PATCH", { coupon: { termsConditions: "X" } }, "")).status, 401);
  assert.equal((await request("flyer-a", "PATCH", { coupon: { termsConditions: "X" } }, "other")).status, 404);
  assert.equal((await request("missing")).status, 404);
  for (const coupon of [
    { downloadCount: 0 }, { quantity: -1 }, { expiredDate: "2026-02-31" },
    { couponFile: "data:image/png;base64,abc" }, { couponType: "invalid" },
  ]) {
    assert.equal((await request("flyer-a", "PATCH", { coupon })).status, 400);
  }
  assert.equal((await request("flyer-a", "PATCH", { expectedUpdatedAt: "old", coupon: { termsConditions: "X" } })).status, 409);
  assert.equal((await request("flyer-a", "PATCH", { coupon: { quantity: 1 } })).status, 409);
  docs.delete("flyers/flyer-a");
  assert.equal((await request("flyer-a", "PATCH", { coupon: { termsConditions: "X" } })).status, 409);
  assert.equal(docs.get("companies/company-a/coupons/flyer-a").termsConditions, "Old");
});

test("edits legacy single coupons and permits clearing fields", async (t) => {
  const { docs, request } = await setup(t);
  docs.set("flyers/flyer-a", { companyId: "company-a", type: "qr", coupon: { couponType: "free", termsConditions: "Old" } });
  const response = await request("flyer-a", "PATCH", {
    coupon: { termsConditions: "", couponFile: null, quantity: null },
  });
  assert.equal(response.status, 200);
  assert.equal(docs.get("flyers/flyer-a").coupon.termsConditions, "");
  assert.equal(docs.get("companies/company-a/coupons/flyer-a").quantity, null);
});

test("deletion protects primary and legacy secondary coupons linked to any flyer status", async (t) => {
  const { docs, secondaryId, request } = await setup(t);
  docs.get("flyers/flyer-a").status = "expired";
  for (const id of ["flyer-a", secondaryId]) {
    const response = await request(id, "DELETE");
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "COUPON_LINKED");
    assert.ok(docs.has(`companies/company-a/coupons/${id}`));
  }
});

test("deletes only unlinked coupons in the authenticated company and rejects stale revisions", async (t) => {
  const { docs, request } = await setup(t);
  docs.set("companies/company-a/coupons/orphan", { updatedAt: "rev1", flyerId: "deleted-flyer" });
  docs.set("flyers/other-flyer", { companyId: "company-b", coupon: { couponType: "free" } });
  docs.set("companies/company-a/coupons/other-flyer", { updatedAt: "rev1" });
  assert.equal((await request("orphan", "DELETE", null, "")).status, 401);
  assert.equal((await request("orphan", "DELETE", null, "other")).status, 404);
  assert.equal((await request("missing", "DELETE")).status, 404);
  const stale = await request("orphan", "DELETE", { expectedUpdatedAt: "old" });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "COUPON_CHANGED");
  assert.ok(docs.has("companies/company-a/coupons/orphan"));
  assert.equal((await request("orphan", "DELETE", { expectedUpdatedAt: "rev1" })).status, 200);
  assert.equal(docs.has("companies/company-a/coupons/orphan"), false);
  assert.equal((await request("other-flyer", "DELETE")).status, 200);
  assert.ok(docs.has("flyers/other-flyer"));
});
