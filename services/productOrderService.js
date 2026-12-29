const crypto = require("crypto");

const RESERVATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
const KPAY_PRODUCT_PURCHASE_PURPOSE = "flyer_product_purchase";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const generateRedemptionCode = () => {
  const bytes = crypto.randomBytes(8);
  let raw = "";
  for (const byte of bytes) {
    raw += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return `MV-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
};

const buildManagedOutTradeNo = () =>
  `KPP${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(7).toString("hex").toUpperCase()}`;

const serializeOrder = (order, { includeRedemptionCode = true } = {}) => ({
  orderId: order.orderId,
  ...(includeRedemptionCode && order.status === "PAID"
    ? { redemptionCode: order.redemptionCode }
    : {}),
  flyerId: order.flyerId,
  flyerHeader: order.flyerHeader || "",
  flyerProductId: order.flyerProductId || "primary",
  sourceProductId: order.sourceProductId || "",
  companyId: order.companyId || "",
  companyName: order.companyName || "",
  companyIcon: order.companyIcon || null,
  product: order.productSnapshot || null,
  quantity: order.quantity || 1,
  amount: order.amount,
  currency: order.currency || "HKD",
  status: order.status,
  paymentId: order.paymentId || null,
  managedOrderNo: order.managedOrderNo || null,
  reservationExpiresAt: order.reservationExpiresAt || null,
  paidAt: order.paidAt || null,
  failureReason: order.failureReason || null,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});

const finalizeProductOrderPaidInTransaction = async ({
  db,
  transaction,
  paymentRef,
  payment,
  managedOrderNo,
  callbackData,
  timestamp,
}) => {
  const orderId = `${payment.orderId || ""}`.trim();
  const flyerId = `${payment.flyerId || ""}`.trim();
  const buyerUserId = `${payment.buyerUserId || payment.userId || ""}`.trim();
  const flyerProductId = `${payment.flyerProductId || "primary"}`.trim();

  if (!orderId || !flyerId || !buyerUserId) {
    throw new Error("__INVALID_PRODUCT_ORDER_PAYMENT__");
  }

  const orderRef = db.collection("productOrders").doc(orderId);
  const flyerRef = db.collection("flyers").doc(flyerId);
  const reservationRef = flyerRef.collection("productReservations").doc(buyerUserId);

  const [orderSnap, flyerSnap, reservationSnap] = await Promise.all([
    transaction.get(orderRef),
    transaction.get(flyerRef),
    transaction.get(reservationRef),
  ]);

  if (!orderSnap.exists) {
    throw new Error("__ORDER_NOT_FOUND__");
  }

  const order = orderSnap.data() || {};
  const alreadyPaid = order.status === "PAID";

  transaction.update(paymentRef, {
    managedOrderNo,
    status: "PAID",
    paidAt: timestamp,
    failureReason: null,
    kpayCallback: callbackData,
    updatedAt: timestamp,
  });

  if (alreadyPaid) {
    return;
  }

  const reservation = reservationSnap.exists ? reservationSnap.data() || {} : null;
  const hadActiveReservation =
    reservation &&
    reservation.status === "RESERVED" &&
    reservation.orderId === orderId;

  transaction.update(orderRef, {
    managedOrderNo,
    status: "PAID",
    paidAt: timestamp,
    failureReason: null,
    latePaid: !hadActiveReservation,
    kpayCallback: callbackData,
    updatedAt: timestamp,
  });

  transaction.set(
    reservationRef,
    {
      orderId,
      userId: buyerUserId,
      flyerProductId,
      status: "PAID",
      paidAt: timestamp,
      updatedAt: timestamp,
      createdAt: reservation?.createdAt || timestamp,
    },
    { merge: true },
  );

  if (flyerSnap.exists) {
    const flyer = flyerSnap.data() || {};
    const products = Array.isArray(flyer.products) ? [...flyer.products] : [];
    const idx = products.findIndex((item) => (item?.id || "primary") === flyerProductId);
    if (idx >= 0) {
      const target = products[idx] || {};
      products[idx] = {
        ...target,
        soldCount: (Number(target.soldCount) || 0) + (Number(order.quantity) || 1),
        reservedCount: hadActiveReservation
          ? Math.max(0, (Number(target.reservedCount) || 0) - 1)
          : Math.max(0, Number(target.reservedCount) || 0),
      };
      transaction.update(flyerRef, { products, updatedAt: timestamp });
    }
  }
};

const releaseProductOrderInTransaction = async ({
  db,
  transaction,
  orderRef,
  paymentRef,
  newStatus,
  failureReason,
  timestamp,
}) => {
  const orderSnap = await transaction.get(orderRef);
  if (!orderSnap.exists) return null;
  const order = orderSnap.data() || {};
  if (order.status === "PAID" || order.status === newStatus) {
    return order;
  }

  const flyerRef = db.collection("flyers").doc(order.flyerId);
  const reservationRef = flyerRef.collection("productReservations").doc(order.userId);
  const [flyerSnap, reservationSnap] = await Promise.all([
    transaction.get(flyerRef),
    transaction.get(reservationRef),
  ]);

  const reservation = reservationSnap.exists ? reservationSnap.data() || {} : null;
  const ownsReservation =
    reservation &&
    reservation.status === "RESERVED" &&
    reservation.orderId === order.orderId;

  transaction.update(orderRef, {
    status: newStatus,
    failureReason: failureReason || null,
    updatedAt: timestamp,
  });

  if (paymentRef) {
    transaction.update(paymentRef, {
      status: newStatus,
      failureReason: failureReason || null,
      updatedAt: timestamp,
    });
  }

  if (ownsReservation) {
    transaction.delete(reservationRef);
    if (flyerSnap.exists) {
      const flyer = flyerSnap.data() || {};
      const products = Array.isArray(flyer.products) ? [...flyer.products] : [];
      const idx = products.findIndex(
        (item) => (item?.id || "primary") === (order.flyerProductId || "primary"),
      );
      if (idx >= 0) {
        const target = products[idx] || {};
        products[idx] = {
          ...target,
          reservedCount: Math.max(0, (Number(target.reservedCount) || 0) - 1),
        };
        transaction.update(flyerRef, { products, updatedAt: timestamp });
      }
    }
  }

  return { ...order, status: newStatus, failureReason: failureReason || null, updatedAt: timestamp };
};

module.exports = {
  RESERVATION_TTL_MS,
  KPAY_PRODUCT_PURCHASE_PURPOSE,
  generateRedemptionCode,
  buildManagedOutTradeNo,
  serializeOrder,
  finalizeProductOrderPaidInTransaction,
  releaseProductOrderInTransaction,
};
