const test = require("node:test");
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
    where(field, _op, value) {
      return { limit: () => ({ get: async () => {
        const found = [...records.entries()].find(([, item]) => item[field] === value);
        return found ? { empty: false, docs: [{ ref: doc(found[0]) }] } : { empty: true };
      } }) };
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
  buildCheckoutUrl: () => "https://checkout.example",
  createManagedOrder: async () => ({
    managedOrderNo: `managed-${++gatewayCalls}`, checkoutUrl: "https://checkout.example",
  }),
  getManagedOrderResult: async () => queryResult,
  verifyWebhook: () => true,
});
const orders = require("../routes/payment/kpayRoutes");
const webhook = require("../routes/payment/kpayWebhookRoutes");

async function request(router, method, path, req) {
  const handler = router.stack.find(({ route }) => route?.path === path && route.methods[method])
    .route.stack.at(-1).handle;
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    set() { return this; },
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
  assert.equal((await reconcile()).statusCode, 502);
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
