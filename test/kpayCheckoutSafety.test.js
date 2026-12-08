const test = require("node:test");
const { describe } = test;
const assert = require("node:assert/strict");

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const collections = new Map();
const collection = (name) => {
  if (!collections.has(name)) collections.set(name, new Map());
  const records = collections.get(name);
  const doc = (id) => ({
    id,
    async get() {
      const value = records.get(id);
      return { exists: value !== undefined, data: () => value };
    },
    async update(value) { records.set(id, { ...records.get(id), ...value }); },
    records,
  });
  return {
    doc,
    where(field, op, value) {
      assert.equal(op, "==");
      const get = async (limit) => {
        const docs = [...records.entries()].filter(([, item]) => item[field] === value)
          .slice(0, limit).map(([id, item]) => ({ id, ref: doc(id), data: () => item }));
        return { empty: docs.length === 0, docs };
      };
      return { get: () => get(records.size), limit: (limit) => ({ get: () => get(limit) }) };
    },
  };
};
const db = {
  collection,
  async runTransaction(fn) {
    return fn({
      get: (ref) => ref.get(),
      set: (ref, value, options) => ref.records.set(ref.id, options?.merge ? { ...ref.records.get(ref.id), ...value } : value),
      update: (ref, value) => ref.records.set(ref.id, { ...ref.records.get(ref.id), ...value }),
      delete: (ref) => ref.records.delete(ref.id),
    });
  },
};
let gatewayCalls = 0;
let queryResult;
let lastCreation;
let lastCheckout;
const queriedOrders = [];
const walletTransactions = [];
stub("../routes/payment/helpers", { db });
stub("../services/companyWalletService", {
  ensureCompanyWalletInTransaction: ({ companyId }) => {
    const ref = collection("wallets").doc(companyId);
    return { ref, data: ref.records.get(companyId) || { creditBalanceHkd: 0 } };
  },
  createCompanyWalletTransaction: (transaction) => walletTransactions.push(transaction),
});
stub("../services/kpayService", {
  getKPayConfig: () => ({ apiBaseUrl: "https://payment.uat.kpay-group.com", merchantCode: "merchant" }),
  buildPublicReturnUrl: (path) => `https://portal.example${path}`,
  buildCheckoutUrl: (checkout) => {
    lastCheckout = checkout;
    return "https://checkout.example";
  },
  createManagedOrder: async (input) => {
    lastCreation = input;
    return { managedOrderNo: `managed-${++gatewayCalls}`, checkoutUrl: "https://checkout.example" };
  },
  getManagedOrderResult: async (outTradeNo) => {
    queriedOrders.push(outTradeNo);
    return typeof queryResult === "function" ? queryResult() : queryResult;
  },
  verifyWebhook: () => true,
});
const orders = require("../routes/payment/kpayRoutes");
const webhook = require("../routes/payment/kpayWebhookRoutes");

async function request(router, method, path, req) {
  const handler = router.stack.find(({ route }) => route?.path === path && route.methods[method])
    .route.stack.at(-1).handle;
  const res = {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    set(name, value) { this.headers[name] = value; return this; },
    end() { return this; },
  };
  await handler(req, res);
  return res;
}

test("company payments stay locked across attempts until a verified paid callback", async () => {
  const user = { userId: "staff", companyId: "company-1" };
  const body = { purpose: "wallet_topup", amount: 100, idempotencyKey: "first" };
  const create = (payload, owner = user) =>
    request(orders, "post", "/kpay/orders", { user: owner, body: payload });
  const first = await create(body);
  assert.equal(first.statusCode, 201);
  const id = first.body.data.paymentId;
  const stored = collections.get("kpayPayments").get(id);
  const second = await create({ ...body, idempotencyKey: "another-tab" });
  assert.equal(second.statusCode, 409);
  assert.equal(second.body.code, "KPAY_UNRESOLVED");
  assert.equal(second.body.data.paymentId, id);
  assert.equal(gatewayCalls, 1);
  assert.equal((await create(body)).statusCode, 200);
  assert.equal(gatewayCalls, 1);
  assert.equal((await create({ ...body, amount: 200 })).statusCode, 409);
  assert.equal(gatewayCalls, 1);

  const payload = {
    merchantCode: "merchant", managedOrderNo: stored.managedOrderNo,
    managedOutTradeNo: stored.managedOutTradeNo, localPayAmount: 100,
    localPayCurrency: "HKD", transactionState: 3,
  };
  const notify = (data) => request(webhook, "post", "/notify", { headers: {}, rawBody: "{}", body: data });
  assert.equal((await notify(payload)).statusCode, 200);
  assert.equal(collections.get("kpayPayments").get(id).status, "RECONCILIATION_REQUIRED");
  assert.equal((await create({ ...body, idempotencyKey: "another-tab" })).statusCode, 409);
  assert.equal(walletTransactions.length, 0);

  payload.transactionState = 2;
  assert.equal((await notify(payload)).statusCode, 200);
  assert.equal((await notify(payload)).statusCode, 200);
  assert.equal(walletTransactions.length, 1);
  assert.equal(collections.get("wallets").get("company-1").creditBalanceHkd, 100);
  assert.equal(collections.get("kpayPaymentLocks").size, 0);
  assert.equal((await create({ ...body, idempotencyKey: "another-tab" })).statusCode, 201);
  assert.equal(gatewayCalls, 2);
});

test("reconciliation verifies paid orders and releases only confirmed unpaid orders", async () => {
  const user = { userId: "staff", companyId: "company-reconcile" };
  const create = (key) => request(orders, "post", "/kpay/orders", {
    user, body: { purpose: "wallet_topup", amount: 100, idempotencyKey: key },
  });
  const first = await create("first-reconcile");
  const id = first.body.data.paymentId;
  const stored = collections.get("kpayPayments").get(id);
  const reconcile = (owner = user) => request(orders, "post", "/kpay/orders/:paymentId/reconcile", {
    user: owner, params: { paymentId: id },
  });
  queryResult = {
    merchantCode: "merchant", managedOrderNo: stored.managedOrderNo,
    managedOutTradeNo: stored.managedOutTradeNo, payAmount: 100, payCurrency: "HKD",
    managedOrderState: 3, paymentOrderList: [{ result: 1 }],
  };
  assert.equal((await reconcile({ userId: "other", companyId: "other" })).statusCode, 404);
  const unverified = await reconcile();
  assert.equal(unverified.statusCode, 409);
  assert.equal(unverified.body.code, "KPAY_ATTEMPT_UNVERIFIED");
  assert.equal((await create("blocked")).statusCode, 409);
  queryResult.paymentOrderList = [];
  queryResult.payAmount = 99;
  assert.equal((await reconcile()).statusCode, 502);
  assert.equal((await create("blocked")).statusCode, 409);
  queryResult.payAmount = 100;
  assert.equal((await reconcile()).body.data.status, "EXPIRED");
  await request(webhook, "post", "/notify", {
    headers: {}, rawBody: "{}", body: {
      merchantCode: "merchant", managedOrderNo: stored.managedOrderNo,
      managedOutTradeNo: stored.managedOutTradeNo, localPayAmount: 100,
      localPayCurrency: "HKD", transactionState: 3,
    },
  });
  assert.equal(collections.get("kpayPayments").get(id).status, "EXPIRED");
  const next = await create("next-reconcile");
  assert.equal(next.statusCode, 201);
  const nextId = next.body.data.paymentId;
  const nextStored = collections.get("kpayPayments").get(nextId);
  queryResult = {
    merchantCode: "merchant", managedOrderNo: nextStored.managedOrderNo,
    managedOutTradeNo: nextStored.managedOutTradeNo, payAmount: 100, payCurrency: "HKD",
    managedOrderState: 2, paymentOrderList: [{ result: 2, orderNo: "order", transactionNo: "transaction" }],
  };
  const nextRequest = { user, params: { paymentId: nextId } };
  assert.equal((await request(orders, "post", "/kpay/orders/:paymentId/reconcile", nextRequest)).body.data.status, "PAID");
  assert.equal((await request(orders, "post", "/kpay/orders/:paymentId/reconcile", nextRequest)).body.data.status, "PAID");
  assert.equal(collections.get("wallets").get(user.companyId).creditBalanceHkd, 100);
  assert.equal(walletTransactions.filter((tx) => tx.companyId === user.companyId).length, 1);
});

test("reconciliation recovers an uncertain creation without making a second order", async () => {
  const user = { userId: "staff", companyId: "company-unknown" };
  const body = { purpose: "wallet_topup", amount: 100, idempotencyKey: "unknown" };
  const create = () => request(orders, "post", "/kpay/orders", { user, body });
  const created = await create();
  const id = created.body.data.paymentId;
  const ref = collection("kpayPayments").doc(id);
  const stored = collections.get("kpayPayments").get(id);
  await ref.update({ status: "CREATION_UNKNOWN", managedOrderNo: null });
  queryResult = {
    merchantCode: "merchant", managedOrderNo: stored.managedOrderNo,
    managedOutTradeNo: stored.managedOutTradeNo, payAmount: 100, payCurrency: "HKD",
    managedOrderState: 1,
  };
  const calls = gatewayCalls;
  const reconciled = await request(orders, "post", "/kpay/orders/:paymentId/reconcile", {
    user, params: { paymentId: id },
  });
  assert.equal(reconciled.body.data.status, "PENDING");
  assert.equal((await create()).body.data.checkoutUrl, "https://checkout.example");
  assert.equal(gatewayCalls, calls);
});

describe("Wallet-only KPay", () => {
  test("customer history paginates by timestamp and ID, without admin UAT or another tenant's orders", async () => {
    const companyId = "company-history";
    const user = { companyId, userId: "staff", role: "super-admin" };
    const idFor = (n) => n.toString(16).padStart(64, "a");
    const records = collection("kpayPayments").doc(idFor(0)).records;
    const createdAt = "2026-12-08T00:00:00.000Z";
    for (let n = 0; n < 23; n++) {
      records.set(idFor(n), {
        companyId, createdAt, status: "PENDING",
        purpose: ["wallet_topup", "bundle_purchase", "target_budget_direct", undefined][n % 4],
        description: "Original payment", idempotencyKey: "not serialized",
      });
    }
    records.set(idFor(24), { companyId, createdAt, purpose: "admin_uat", userId: user.userId });
    records.set(idFor(25), { companyId: "another-history-company", createdAt });
    const history = (query, owner = user) => request(orders, "get", "/kpay/orders", { user: owner, query });
    assert.equal((await history({}, {})).statusCode, 403);
    for (const cursor of ["bad", "", ["array"], "dHJ1ZQ"]) {
      assert.equal((await history({ cursor })).statusCode, 400);
    }
    const first = await history();
    assert.equal(first.statusCode, 200);
    assert.equal(first.headers["Cache-Control"], "no-store");
    assert.equal(first.body.data.orders.length, 20);
    assert.ok(first.body.data.nextCursor);
    records.set(idFor(26), { companyId, createdAt: "2026-12-09T00:00:00.000Z" });
    const { data: second } = (await history({ cursor: first.body.data.nextCursor })).body;
    assert.equal(second.nextCursor, null);
    const all = [...first.body.data.orders, ...second.orders];
    assert.deepEqual(all.map((order) => order.paymentId),
      Array.from({ length: 23 }, (_, n) => idFor(n)).sort().reverse());
    assert.deepEqual([...new Set(all.map((order) => order.purpose))].sort(),
      ["bundle_purchase", "target_budget_direct", "wallet_topup"]);
    assert.equal(all[0].description, "Original payment");
    assert.equal(all[0].checkoutUrl, undefined);
    assert.equal(all[0].idempotencyKey, undefined);
  });

  test("new customer orders return to Wallet; legacy orders remain retryable without creating new ones", async () => {
    const user = { userId: "staff", companyId: "company-wallet-return" };
    const create = (body) => request(orders, "post", "/kpay/orders", { user, body });
    const body = { purpose: "wallet_topup", amount: 100, idempotencyKey: "return", description: "Original payment" };
    const legacyPath = "/flyer/create/leaflet?kpayResult=success";
    const initialCalls = gatewayCalls;
    for (const returnPath of [legacyPath, "//external.example/wallet", "/wallet/../other", "/wallet\\other"]) {
      assert.equal((await create({ ...body, returnPath })).statusCode, 400);
    }
    assert.equal((await create({ ...body, purpose: "target_budget_direct" })).statusCode, 400);
    assert.equal(gatewayCalls, initialCalls);
    const first = await create({ ...body, returnPath: "/wallet?kpayResult=success&custom=retained" });
    assert.equal(first.statusCode, 201);
    assert.equal(lastCreation.orderRemark, "Original payment");
    assert.equal(new URL(lastCreation.returnUrl).pathname, "/wallet");
    assert.equal(new URL(lastCreation.returnUrl).searchParams.get("custom"), "retained");
    const id = first.body.data.paymentId;
    assert.equal(new URL(lastCreation.returnUrl).searchParams.get("kpayPaymentId"), id);

    const ref = collection("kpayPayments").doc(id);
    await ref.update({ returnPath: legacyPath });
    assert.equal((await create({ ...body, returnPath: legacyPath })).statusCode, 200);
    assert.equal((await create(body)).statusCode, 409);
    assert.equal((await ref.get()).data().returnPath, legacyPath);
    assert.equal((await create({ ...body, amount: 75, returnPath: legacyPath })).statusCode, 409);
    await ref.update({ purpose: "target_budget_direct" });
    assert.equal((await create({ ...body, purpose: "target_budget_direct" })).statusCode, 200);
    const legacy = (await ref.get()).data();
    queryResult = {
      merchantCode: "merchant", managedOrderNo: legacy.managedOrderNo, managedOutTradeNo: legacy.managedOutTradeNo,
      payAmount: 100, payCurrency: "HKD", managedOrderState: 5,
    };
    const args = { user, params: { paymentId: id } };
    const checked = await request(orders, "post", "/kpay/orders/:paymentId/resume", args);
    assert.equal(checked.statusCode, 200);
    assert.equal(checked.body.success, true);
    assert.equal(checked.body.data.status, "CANCELLED");
    assert.equal(checked.body.data.checkoutUrl, undefined);
    assert.equal((await request(orders, "get", "/kpay/orders/:paymentId", args)).body.data.status, "CANCELLED");
    assert.equal(gatewayCalls, initialCalls + 1);
  });

  test("resume signs only the exact payable customer order after fresh verification", async () => {
    const user = { userId: "staff", companyId: "company-resume" };
    const created = await request(orders, "post", "/kpay/orders", {
      user, body: { amount: 100, language: "en-US", idempotencyKey: "resume" },
    });
    const id = created.body.data.paymentId;
    const ref = collection("kpayPayments").doc(id);
    const stored = (await ref.get()).data();
    const resume = (owner = user) => request(orders, "post", "/kpay/orders/:paymentId/resume", {
      user: owner, params: { paymentId: id }, body: { amount: 1, managedOrderNo: "different", language: "fr-FR" },
    });
    const calls = gatewayCalls;
    const queries = queriedOrders.length;
    assert.equal((await resume({})).statusCode, 403);
    assert.equal((await resume({ companyId: "elsewhere" })).statusCode, 404);
    await ref.update({ purpose: "admin_uat" });
    assert.equal((await resume({ ...user, role: "super-admin" })).statusCode, 404);
    assert.equal(queriedOrders.length, queries);
    await ref.update({ purpose: "wallet_topup", status: "CREATION_UNKNOWN", managedOrderNo: null });

    const payableResult = {
      merchantCode: "merchant", managedOrderNo: stored.managedOrderNo, managedOutTradeNo: stored.managedOutTradeNo,
      payAmount: 100, payCurrency: "HKD", managedOrderState: 1,
    };
    queryResult = payableResult;
    const resumed = await resume();
    assert.equal(resumed.statusCode, 200);
    assert.equal(resumed.headers["Cache-Control"], "no-store");
    assert.equal(resumed.body.data.amount, 100);
    assert.equal(resumed.body.data.status, "PENDING");
    assert.equal(resumed.body.data.checkoutUrl, "https://checkout.example");
    assert.equal(queriedOrders.at(-1), stored.managedOutTradeNo);
    assert.deepEqual(lastCheckout, { managedOrderNo: stored.managedOrderNo, language: "en-US" });

    for (const overrides of [
      { payAmount: 99 }, { managedOrderNo: "other" }, { managedOrderState: 4 }, { managedOrderState: [1] },
    ]) {
      queryResult = { ...payableResult, ...overrides };
      const refused = await resume();
      assert.equal(refused.statusCode, 502);
      assert.equal(refused.body.data?.checkoutUrl, undefined);
    }
    const reconcile = () => request(orders, "post", "/kpay/orders/:paymentId/reconcile", {
      user, params: { paymentId: id },
    });
    for (const result of [1, 2, undefined]) {
      queryResult = { ...payableResult, paymentOrderList: [{ result }] };
      for (const action of [resume, reconcile]) {
        const refused = await action();
        assert.equal(refused.statusCode, 409);
        assert.equal(refused.body.code, "KPAY_ATTEMPT_UNVERIFIED");
        assert.equal(refused.body.data?.checkoutUrl, undefined);
      }
    }
    queryResult = () => { throw Object.assign(new Error("訂單不存在"), { code: "KPAY_ORDER_NOT_FOUND" }); };
    for (const action of [resume, reconcile]) {
      const refused = await action();
      assert.equal(refused.statusCode, 409);
      assert.equal(refused.body.code, "KPAY_ORDER_NOT_FOUND");
      assert.equal(refused.body.data?.checkoutUrl, undefined);
    }
    assert.equal((await ref.get()).data().status, "PENDING");
    const duplicate = await request(orders, "post", "/kpay/orders", {
      user, body: { amount: 110, idempotencyKey: "new-amount" },
    });
    assert.equal(duplicate.body.code, "KPAY_UNRESOLVED");
    assert.equal(gatewayCalls, calls);
    queryResult = () => { throw new Error("Gateway unavailable"); };
    assert.equal((await resume()).body.code, "KPAY_VERIFICATION_REQUIRED");

    queryResult = { ...payableResult, managedOrderState: 2 };
    const paid = await resume();
    assert.equal(paid.statusCode, 200);
    assert.equal(paid.body.success, true);
    assert.equal(paid.body.data.status, "PAID");
    assert.equal(paid.body.data.checkoutUrl, undefined);
    const queriesAfterPaid = queriedOrders.length;
    assert.equal((await resume()).statusCode, 200);
    assert.equal(queriedOrders.length, queriesAfterPaid);
    assert.equal(walletTransactions.filter((tx) => tx.companyId === user.companyId).length, 1);
    assert.equal(gatewayCalls, calls);
  });

  test("resume cannot clobber a callback racing with a pending query", async () => {
    const user = { userId: "staff", companyId: "company-resume-race" };
    const created = await request(orders, "post", "/kpay/orders", {
      user, body: { amount: 100, idempotencyKey: "race" },
    });
    const paymentId = created.body.data.paymentId;
    const { managedOrderNo, managedOutTradeNo } = created.body.data;
    queryResult = async () => {
      const payment = { merchantCode: "merchant", managedOrderNo, managedOutTradeNo, localPayAmount: 100, localPayCurrency: "HKD" };
      await request(webhook, "post", "/notify", {
        headers: {}, rawBody: "{}", body: { ...payment, transactionState: 3 },
      });
      return { ...payment, managedOrderState: 1 };
    };
    const result = await request(orders, "post", "/kpay/orders/:paymentId/resume", { user, params: { paymentId } });
    assert.equal(result.statusCode, 409);
    assert.equal(result.body.data.status, "RECONCILIATION_REQUIRED");
    assert.equal(result.body.data.checkoutUrl, undefined);
  });

  test("resuming an unlocked legacy order reserves only its own purpose lock", async () => {
    const user = { userId: "staff", companyId: "company-legacy-lock" };
    const create = (key) => request(orders, "post", "/kpay/orders", { user, body: { amount: 100, idempotencyKey: key } });
    const newer = (await create("newer")).body.data;
    const { paymentLockId } = require("../routes/payment/kpayPaymentLock");
    const lock = collection("kpayPaymentLocks").doc(paymentLockId(user.companyId, "wallet_topup"));
    const paymentId = "c".repeat(64);
    const ref = collection("kpayPayments").doc(paymentId);
    const legacy = {
      ...ref.records.get(newer.paymentId), paymentId,
      managedOrderNo: "legacy-order", managedOutTradeNo: "legacy-out-trade-no",
    };
    ref.records.set(paymentId, legacy);
    const resume = () => request(orders, "post", "/kpay/orders/:paymentId/resume", { user, params: { paymentId } });
    queryResult = {
      merchantCode: "merchant", managedOrderNo: legacy.managedOrderNo, managedOutTradeNo: legacy.managedOutTradeNo,
      payAmount: legacy.amount, payCurrency: legacy.currency, managedOrderState: 1,
    };
    assert.equal((await resume()).body.code, "KPAY_NOT_PAYABLE");
    assert.equal((await lock.get()).data().paymentId, newer.paymentId);
    lock.records.delete(lock.id);
    assert.equal((await resume()).body.data.checkoutUrl, "https://checkout.example");
    assert.equal((await lock.get()).data().paymentId, paymentId);
    assert.equal((await create("blocked")).body.code, "KPAY_UNRESOLVED");
    queryResult.managedOrderState = 3;
    const expired = await resume();
    assert.equal(expired.statusCode, 200);
    assert.equal(expired.body.data.status, "EXPIRED");
    assert.equal(expired.body.data.checkoutUrl, undefined);
    assert.equal((await lock.get()).exists, false);
  });
});
