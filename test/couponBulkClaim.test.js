const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareFlyerCoupons, claimDocumentId } = require("../services/flyerCoupons");
const { updateCompanyCoupon } = require("../services/companyCouponEditing");

test("legacy and bulk claims coexist without duplicating or exceeding coupon limits", async () => {
  const docs = new Map();
  let beforeTransaction;
  function ref(path) {
    return {
      id: path.split("/").at(-1),
      path,
      collection: (name) => collection(`${path}/${name}`),
      get: async () => snapshot(path),
    };
  }
  function collection(path) {
    return { doc: (id) => ref(`${path}/${id}`) };
  }
  function snapshot(path) {
    return { id: path.split("/").at(-1), ref: ref(path), exists: docs.has(path), data: () => docs.get(path) };
  }
  function apply(refValue, data, merge) {
    const old = docs.get(refValue.path) || {};
    const next = merge ? { ...old } : {};
    for (const [key, value] of Object.entries(data)) {
      next[key] = value && value.__increment !== undefined
        ? (old[key] || 0) + value.__increment : value;
    }
    docs.set(refValue.path, next);
  }
  const db = {
    collection,
    runTransaction: async (callback) => {
      if (beforeTransaction) {
        const callback = beforeTransaction;
        beforeTransaction = null;
        callback();
      }
      const writes = [];
      const transaction = {
        get: async (reference) => snapshot(reference.path),
        set: (reference, data, options) => writes.push(() => apply(reference, data, options?.merge)),
        update: (reference, data) => writes.push(() => apply(reference, data, true)),
      };
      const result = await callback(transaction);
      writes.forEach((write) => write());
      return result;
    },
  };
  const firestore = () => db;
  firestore.FieldValue = { increment: (value) => ({ __increment: value }) };
  const adminPath = require.resolve("firebase-admin/firestore");
  const dbPath = require.resolve("../config/firestore");
  const savedDb = require.cache[dbPath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: () => db } };
  const routerPath = require.resolve("../routes/coupon");
  const savedAdmin = require.cache[adminPath];
  const savedRouter = require.cache[routerPath];
  require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: { FieldValue: firestore.FieldValue } };
  delete require.cache[routerPath];
  try {
    const router = require(routerPath);
    async function invoke(path, userId, couponId) {
      const handler = router.stack.find((layer) => layer.route?.path === path).route.stack[0].handle;
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
      };
      await handler({ user: { userId }, body: { flyerId: "flyer", couponId } }, res);
      return res;
    }
    const flyer = prepareFlyerCoupons({ coupons: [
      { couponType: "fixed", quantity: 2 },
      { couponType: "free", quantity: 1 },
      { couponType: "percentage", expiredDate: "2000-01-01" },
    ] }, "qr");
    docs.set("flyers/flyer", { ...flyer, type: "qr", status: "active", companyId: "merchant" });
    assert.equal((await invoke("/claim", "user1")).statusCode, 201);
    const bulk = await invoke("/claim-all", "user1");
    assert.equal(bulk.statusCode, 200);
    assert.deepEqual(bulk.body.data.skipped.map((entry) => entry.reason), ["already_claimed", "expired"]);
    assert.equal(bulk.body.data.claimed.length, 1);
    assert.ok(docs.has("users/user1/coupons/flyer"));
    assert.ok(docs.has(`users/user1/coupons/${claimDocumentId("flyer", flyer.coupons[1], 1)}`));
    const next = await invoke("/claim-all", "user2");
    assert.equal(next.body.data.claimed.length, 1);
    assert.deepEqual(next.body.data.skipped.map((entry) => entry.reason), ["exhausted", "expired"]);
    const stored = docs.get("flyers/flyer");
    assert.deepEqual(stored.coupons.map((coupon) => coupon.downloadCount), [2, 1, 0]);
    assert.equal(stored.coupon.downloadCount, 2);
    const again = await invoke("/claim-all", "user1");
    assert.equal(again.body.data.claimed.length, 0);
    docs.set("flyers/flyer", { ...stored, status: "inactive" });
    const unavailable = await invoke("/claim-all", "user3");
    assert.equal(unavailable.statusCode, 400);
    assert.equal(docs.has("users/user3/coupons/flyer"), false);
    assert.equal(docs.get("companies/merchant/coupons/flyer").downloadCount, 2);
    assert.equal(docs.get(`companies/merchant/coupons/${claimDocumentId("flyer", flyer.coupons[1], 1)}`).downloadCount, 1);

    const selectable = prepareFlyerCoupons({ coupons: [
      { couponType: "fixed", quantity: 2 },
      { couponType: "free", quantity: 1, termsConditions: "Second coupon terms" },
      { couponType: "percentage", expiredDate: "2000-01-01" },
    ] }, "leaflet");
    docs.set("flyers/flyer", { ...selectable, type: "leaflet", status: "active", companyId: "merchant" });
    const secondId = selectable.coupons[1].id;
    assert.equal((await invoke("/claim-selected", "user4")).statusCode, 400);
    assert.equal((await invoke("/claim-selected", "user4", "unknown")).statusCode, 404);
    const chosen = await invoke("/claim-selected", "user4", secondId);
    assert.equal(chosen.statusCode, 200);
    assert.deepEqual(chosen.body.data.claimed.map((entry) => entry.couponId), [secondId]);
    assert.deepEqual(chosen.body.data.skipped, []);
    assert.equal(docs.has("users/user4/coupons/flyer"), false);
    const secondClaimId = claimDocumentId("flyer", selectable.coupons[1], 1);
    assert.equal(docs.get(`users/user4/coupons/${secondClaimId}`).termsConditions, "Second coupon terms");
    assert.deepEqual(docs.get("flyers/flyer").coupons.map((coupon) => coupon.downloadCount), [0, 1, 0]);
    assert.equal(docs.get("flyers/flyer").coupon.downloadCount, 0);
    assert.equal((await invoke("/claim-selected", "user4", secondId)).body.data.skipped[0].reason, "already_claimed");
    assert.equal((await invoke("/claim-selected", "user5", secondId)).body.data.skipped[0].reason, "exhausted");
    assert.equal((await invoke("/claim-selected", "user4", selectable.coupons[2].id)).body.data.skipped[0].reason, "expired");
    const first = await invoke("/claim-selected", "user4", "primary");
    assert.equal(first.body.data.claimed[0].couponId, "primary");
    assert.deepEqual(docs.get("flyers/flyer").coupons.map((coupon) => coupon.downloadCount), [1, 1, 0]);
    assert.equal(docs.get("flyers/flyer").coupon.downloadCount, 1);
    const user4Stats = [...docs.entries()].find(([path]) => path.startsWith("users/user4/statistics/"))[1];
    assert.equal(user4Stats.couponDownloadCount, 2);

    docs.set("flyers/flyer", { type: "qr", status: "active", coupons: [], coupon: { id: "legacy", couponType: "fixed" } });
    const legacy = await invoke("/claim-selected", "legacy", "primary");
    assert.equal(legacy.body.data.claimed[0].couponId, "primary");
    assert.equal(docs.get("users/legacy/coupons/flyer").flyerCouponId, "primary");

    docs.set("flyers/flyer", {
      type: "qr", status: "active", companyId: "merchant",
      coupon: { couponType: "fixed", termsConditions: "Before edit" },
    });
    beforeTransaction = () => {
      docs.set("flyers/flyer", {
        ...docs.get("flyers/flyer"),
        coupon: { couponType: "free", termsConditions: "After edit" },
      });
    };
    const concurrentClaim = await invoke("/claim", "concurrent");
    assert.equal(concurrentClaim.statusCode, 201);
    assert.equal(concurrentClaim.body.data.termsConditions, "After edit");
    assert.equal(docs.get("users/concurrent/coupons/flyer").couponType, "free");
    await updateCompanyCoupon({
      db, companyId: "merchant", couponId: "flyer",
      changes: { termsConditions: "Edited for future claims", couponType: "fixed" },
    });
    const futureClaim = await invoke("/claim-selected", "after-edit", "primary");
    assert.equal(futureClaim.statusCode, 200);
    assert.equal(docs.get("users/after-edit/coupons/flyer").termsConditions, "Edited for future claims");
    assert.equal(docs.get("users/after-edit/coupons/flyer").couponType, "fixed");
    assert.equal(docs.get("users/concurrent/coupons/flyer").termsConditions, "After edit");
    assert.equal(docs.get("companies/merchant/coupons/flyer").termsConditions, "Edited for future claims");
  } finally {
    if (savedDb) require.cache[dbPath] = savedDb;
    else delete require.cache[dbPath];
    if (savedAdmin) require.cache[adminPath] = savedAdmin;
    else delete require.cache[adminPath];
    if (savedRouter) require.cache[routerPath] = savedRouter;
    else delete require.cache[routerPath];
  }
});
