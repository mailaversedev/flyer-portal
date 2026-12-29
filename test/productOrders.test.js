const { test } = require("node:test");
const assert = require("node:assert/strict");
const { prepareFlyerProducts } = require("../services/flyerProducts");
const {
  finalizeProductOrderPaidInTransaction,
  generateRedemptionCode,
} = require("../services/productOrderService");

function createMockDb(seed = {}) {
  const companies = seed.companies || new Map();
  const flyers = seed.flyers || new Map();
  const productOrders = seed.productOrders || new Map();
  const kpayPayments = seed.kpayPayments || new Map();
  const reservationsByFlyer = seed.reservationsByFlyer || new Map();

  const makeDoc = (id, store) => ({
    id,
    _store: store,
    async get() {
      const val = store.get(id);
      return { id, exists: val !== undefined, data: () => (val ? structuredClone(val) : undefined) };
    },
  });

  const db = {
    collection(name) {
      if (name === "companies") {
        return {
          doc(companyId) {
            return {
              collection(sub) {
                assert.equal(sub, "products");
                const map = companies.get(companyId) || new Map();
                return {
                  doc(productId) {
                    return makeDoc(productId, map);
                  },
                };
              },
            };
          },
        };
      }
      if (name === "flyers") {
        return {
          doc(flyerId) {
            const base = makeDoc(flyerId, flyers);
            return {
              ...base,
              collection(sub) {
                assert.equal(sub, "productReservations");
                if (!reservationsByFlyer.has(flyerId)) {
                  reservationsByFlyer.set(flyerId, new Map());
                }
                const resMap = reservationsByFlyer.get(flyerId);
                return {
                  doc(userId) {
                    return makeDoc(userId, resMap);
                  },
                };
              },
            };
          },
        };
      }
      if (name === "productOrders") {
        return { doc: (id) => makeDoc(id, productOrders) };
      }
      if (name === "kpayPayments") {
        return { doc: (id) => makeDoc(id, kpayPayments) };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  return { db, flyers, productOrders, kpayPayments, reservationsByFlyer };
}

test("prepareFlyerProducts validates leaflet-only, HKD-only, mutual exclusivity, and snapshots product", async () => {
  const companyProducts = new Map([
    [
      "prod-hkd",
      {
        name: "Coffee Set",
        currency: "HKD",
        price: "100.00",
        discountedPrice: "78.00",
        active: true,
        url: "",
        image: "https://images.example/coffee.jpg",
        description: "2 cups",
      },
    ],
    [
      "prod-usd",
      {
        name: "USD Item",
        currency: "USD",
        price: "10.00",
        active: true,
        url: "",
        image: "https://images.example/usd.jpg",
      },
    ],
  ]);

  const { db } = createMockDb({ companies: new Map([["comp-1", companyProducts]]) });

  // Valid leaflet product attachment
  const result = await prepareFlyerProducts({
    db,
    type: "leaflet",
    companyId: "comp-1",
    data: {
      coupons: [],
      products: [
        {
          sourceProductId: "prod-hkd",
          quantity: 20,
          termsConditions: "Show QR in store",
        },
      ],
    },
  });

  assert.equal(result.attachmentType, "product");
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].id, "primary");
  assert.equal(result.products[0].discountedPrice, "78.00");
  assert.equal(result.products[0].quantity, 20);
  assert.equal(result.products[0].soldCount, 0);
  assert.equal(result.products[0].termsConditions, "Show QR in store");

  // Reject non-leaflet flyer
  await assert.rejects(
    () =>
      prepareFlyerProducts({
        db,
        type: "qr",
        companyId: "comp-1",
        data: { products: [{ sourceProductId: "prod-hkd", quantity: 5 }] },
      }),
    /Read to Earn/,
  );

  // Reject mutual exclusivity with coupons
  await assert.rejects(
    () =>
      prepareFlyerProducts({
        db,
        type: "leaflet",
        companyId: "comp-1",
        data: {
          coupons: [{ id: "primary", couponType: "fixed" }],
          products: [{ sourceProductId: "prod-hkd", quantity: 5 }],
        },
      }),
    /both coupons and products/,
  );

  // Reject non-HKD product
  await assert.rejects(
    () =>
      prepareFlyerProducts({
        db,
        type: "leaflet",
        companyId: "comp-1",
        data: { products: [{ sourceProductId: "prod-usd", quantity: 5 }] },
      }),
    /Only HKD/,
  );
});

test("finalizeProductOrderPaidInTransaction marks order PAID and updates flyer counts", async () => {
  const code = generateRedemptionCode();
  assert.match(code, /^MV-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const flyers = new Map([
    [
      "flyer-1",
      {
        products: [{ id: "primary", quantity: 10, soldCount: 2, reservedCount: 1 }],
      },
    ],
  ]);
  const productOrders = new Map([
    [
      "order-1",
      {
        orderId: "order-1",
        redemptionCode: code,
        userId: "user-1",
        flyerId: "flyer-1",
        flyerProductId: "primary",
        quantity: 1,
        status: "PENDING",
      },
    ],
  ]);
  const kpayPayments = new Map([
    [
      "pay-1",
      {
        paymentId: "pay-1",
        purpose: "flyer_product_purchase",
        orderId: "order-1",
        flyerId: "flyer-1",
        flyerProductId: "primary",
        buyerUserId: "user-1",
        status: "PENDING",
      },
    ],
  ]);
  const reservationsByFlyer = new Map([
    [
      "flyer-1",
      new Map([
        [
          "user-1",
          { orderId: "order-1", userId: "user-1", status: "RESERVED", expiresAt: "2099-01-01T00:00:00.000Z" },
        ],
      ]),
    ],
  ]);

  const { db } = createMockDb({ flyers, productOrders, kpayPayments, reservationsByFlyer });
  const transaction = {
    get: (ref) => ref.get(),
    update: (ref, patch) => {
      const current = ref._store.get(ref.id) || {};
      ref._store.set(ref.id, { ...current, ...patch });
    },
    set: (ref, value, opts) => {
      const current = opts?.merge ? ref._store.get(ref.id) || {} : {};
      ref._store.set(ref.id, { ...current, ...value });
    },
  };

  await finalizeProductOrderPaidInTransaction({
    db,
    transaction,
    paymentRef: db.collection("kpayPayments").doc("pay-1"),
    payment: kpayPayments.get("pay-1"),
    managedOrderNo: "KPM123",
    callbackData: { transactionState: 2 },
    timestamp: "2026-12-29T16:00:00.000Z",
  });

  assert.equal(kpayPayments.get("pay-1").status, "PAID");
  assert.equal(productOrders.get("order-1").status, "PAID");
  assert.equal(productOrders.get("order-1").latePaid, false);
  assert.equal(reservationsByFlyer.get("flyer-1").get("user-1").status, "PAID");
  assert.equal(flyers.get("flyer-1").products[0].soldCount, 3);
  assert.equal(flyers.get("flyer-1").products[0].reservedCount, 0);
});
