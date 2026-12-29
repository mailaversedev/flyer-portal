const crypto = require("crypto");
const express = require("express");

const { db } = require("../config/firestore");
const { authenticateToken } = require("./auth");
const {
  buildCheckoutUrl,
  buildPublicReturnUrl,
  createManagedOrder,
  getManagedOrderResult,
} = require("../services/kpayService");
const { parsePayableHkdCents } = require("../services/flyerProducts");
const {
  RESERVATION_TTL_MS,
  KPAY_PRODUCT_PURCHASE_PURPOSE,
  generateRedemptionCode,
  buildManagedOutTradeNo,
  serializeOrder,
  releaseProductOrderInTransaction,
} = require("../services/productOrderService");
const { processVerifiedPayment } = require("./payment/kpayWebhookRoutes");

const FINAL_ORDER_STATUSES = new Set(["PAID", "EXPIRED", "CANCELLED", "FAILED"]);

const readKPayState = (value) =>
  typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))
    ? Number(value)
    : NaN;

const buildPaymentDocId = ({ userId, idempotencyKey }) =>
  crypto.createHash("sha256").update(`product:${userId}:${idempotencyKey}`).digest("hex");

function createProductOrdersRouter(deps = {}) {
  const firestore = deps.db || db;
  const authMiddleware = deps.authenticateToken || authenticateToken;
  const kpay = {
    buildCheckoutUrl: deps.buildCheckoutUrl || buildCheckoutUrl,
    buildPublicReturnUrl: deps.buildPublicReturnUrl || buildPublicReturnUrl,
    createManagedOrder: deps.createManagedOrder || createManagedOrder,
    getManagedOrderResult: deps.getManagedOrderResult || getManagedOrderResult,
  };
  const verifyPayment = deps.processVerifiedPayment || processVerifiedPayment;

  const router = express.Router();

  // Public bridge route: KPay redirects here after checkout, and this hands off to the mobile deep link.
  router.get("/kpay-return", (req, res) => {
    const orderId = `${req.query?.orderId || ""}`.trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) {
      return res.status(400).send("Invalid order reference.");
    }
    const deepLink = `mailaverse://open.my.app/product-order/${encodeURIComponent(orderId)}`;
    res.set("Content-Type", "text/html; charset=utf-8");
    res.set("Cache-Control", "no-store");
    return res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="0;url=${deepLink}" />
  <title>Returning to Mailaverse</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0; background: #f8fafc; color: #0f172a; }
    .card { text-align: center; padding: 24px; background: #fff; border-radius: 12px; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08); max-width: 340px; }
    a.btn { display: inline-block; margin-top: 16px; padding: 12px 20px; background: #2563eb; color: #fff; border-radius: 8px; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Returning to Mailaverse…</h2>
    <p>Confirming your payment status.</p>
    <a class="btn" href="${deepLink}">Open Mailaverse</a>
  </div>
  <script>window.location.replace(${JSON.stringify(deepLink)});</script>
</body>
</html>`);
  });

  router.post("/kpay", authMiddleware, async (req, res) => {
    try {
      const userId = `${req.user?.userId || ""}`.trim();
      const flyerId = `${req.body?.flyerId || ""}`.trim();
      const flyerProductId = `${req.body?.flyerProductId || "primary"}`.trim();
      const idempotencyKey = `${req.body?.idempotencyKey || ""}`.trim();
      const language = `${req.body?.language || "zh-HK"}`.trim();

      if (!userId) {
        return res.status(401).json({ success: false, message: "Authentication is required" });
      }
      if (!flyerId) {
        return res.status(400).json({ success: false, message: "flyerId is required" });
      }
      if (!idempotencyKey || idempotencyKey.length > 128) {
        return res.status(400).json({
          success: false,
          message: "idempotencyKey is required and must not exceed 128 characters",
        });
      }
      if (!/^[A-Za-z]{2,8}(?:-[A-Za-z]{2,8})?$/.test(language)) {
        return res.status(400).json({ success: false, message: "language must be a valid language tag" });
      }

      const flyerRef = firestore.collection("flyers").doc(flyerId);
      const userReservationRef = flyerRef.collection("productReservations").doc(userId);
      const paymentRef = firestore
        .collection("kpayPayments")
        .doc(buildPaymentDocId({ userId, idempotencyKey }));
      const orderRef = firestore.collection("productOrders").doc();

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + RESERVATION_TTL_MS).toISOString();

      const reservationResult = await firestore.runTransaction(async (transaction) => {
        const [flyerSnap, userReservationSnap, existingPaymentSnap, activeReservationsSnap] =
          await Promise.all([
            transaction.get(flyerRef),
            transaction.get(userReservationRef),
            transaction.get(paymentRef),
            transaction.get(
              flyerRef.collection("productReservations").where("status", "==", "RESERVED"),
            ),
          ]);

        if (!flyerSnap.exists) {
          return { status: 404, message: "Flyer not found" };
        }

        const flyer = flyerSnap.data() || {};
        if (flyer.type !== "leaflet") {
          return { status: 400, message: "Products can only be purchased on Read to Earn flyers" };
        }
        if (flyer.status && flyer.status !== "active") {
          return { status: 400, message: "This flyer is no longer active" };
        }
        if (flyer.scheduledAt && Date.parse(flyer.scheduledAt) > nowMs) {
          return { status: 400, message: "This flyer is not available yet" };
        }

        const products = Array.isArray(flyer.products) ? [...flyer.products] : [];
        const productIndex = products.findIndex(
          (item) => (item?.id || "primary") === flyerProductId,
        );
        if (productIndex < 0) {
          return { status: 404, message: "Product not found on this flyer" };
        }

        const product = products[productIndex];
        const payablePrice =
          product.discountedPrice !== null &&
          product.discountedPrice !== undefined &&
          `${product.discountedPrice}`.trim() !== ""
            ? `${product.discountedPrice}`.trim()
            : `${product.price ?? ""}`.trim();
        const amountCents = parsePayableHkdCents(payablePrice);
        if (`${product.currency || ""}`.toUpperCase() !== "HKD" || amountCents === null) {
          return { status: 400, message: "Product is not configured with a valid HKD price" };
        }

        // Check existing idempotent payment first
        if (existingPaymentSnap.exists) {
          const existingPayment = existingPaymentSnap.data() || {};
          if (existingPayment.orderId) {
            const existingOrderSnap = await transaction.get(
              firestore.collection("productOrders").doc(existingPayment.orderId),
            );
            if (existingOrderSnap.exists) {
              return { reused: true, order: existingOrderSnap.data() || {}, payment: existingPayment };
            }
          }
        }

        // Enforce max 1 purchase per user per flyer
        if (userReservationSnap.exists) {
          const existingRes = userReservationSnap.data() || {};
          if (existingRes.status === "PAID") {
            return {
              status: 409,
              code: "ALREADY_PURCHASED",
              message: "You have already purchased this product",
            };
          }
          if (
            existingRes.status === "RESERVED" &&
            existingRes.expiresAt &&
            Date.parse(existingRes.expiresAt) > nowMs &&
            existingRes.orderId
          ) {
            const existingOrderSnap = await transaction.get(
              firestore.collection("productOrders").doc(existingRes.orderId),
            );
            if (existingOrderSnap.exists) {
              const existingOrder = existingOrderSnap.data() || {};
              const existingOrderPaymentSnap = existingOrder.paymentId
                ? await transaction.get(
                    firestore.collection("kpayPayments").doc(existingOrder.paymentId),
                  )
                : null;
              return {
                reused: true,
                order: existingOrder,
                payment: existingOrderPaymentSnap?.exists ? existingOrderPaymentSnap.data() : null,
              };
            }
          }
        }

        // Lazily reclaim expired reservations
        let activeReservedCount = 0;
        const expiredToReclaim = [];
        for (const doc of activeReservationsSnap.docs) {
          const resData = doc.data() || {};
          if (resData.flyerProductId && resData.flyerProductId !== flyerProductId) {
            continue;
          }
          const isExpired = !resData.expiresAt || Date.parse(resData.expiresAt) <= nowMs;
          if (isExpired) {
            expiredToReclaim.push({ ref: doc.ref, orderId: resData.orderId });
          } else {
            activeReservedCount += 1;
          }
        }

        // Read expired orders before writing
        const expiredOrders = await Promise.all(
          expiredToReclaim
            .filter((entry) => entry.orderId)
            .map(async (entry) => ({
              ref: firestore.collection("productOrders").doc(entry.orderId),
              snap: await transaction.get(
                firestore.collection("productOrders").doc(entry.orderId),
              ),
            })),
        );

        const soldCount = Number(product.soldCount) || 0;
        const quantity = Number(product.quantity) || 0;
        if (soldCount + activeReservedCount + 1 > quantity) {
          return {
            status: 409,
            code: "OUT_OF_STOCK",
            message: "This product is currently sold out",
          };
        }

        // Apply lazy reclamation writes
        for (const entry of expiredToReclaim) {
          transaction.delete(entry.ref);
        }
        for (const { ref, snap } of expiredOrders) {
          if (snap.exists) {
            const data = snap.data() || {};
            if (data.status === "PENDING" || data.status === "CREATING") {
              transaction.update(ref, {
                status: "EXPIRED",
                failureReason: "Reservation expired after 10 minutes",
                updatedAt: nowIso,
              });
            }
          }
        }

        const amount = amountCents / 100;
        const managedOutTradeNo = buildManagedOutTradeNo();
        const redemptionCode = generateRedemptionCode();
        const returnPath = `/api/product-orders/kpay-return?orderId=${encodeURIComponent(orderRef.id)}`;
        const returnUrl = kpay.buildPublicReturnUrl(returnPath);

        const newOrder = {
          orderId: orderRef.id,
          redemptionCode,
          userId,
          companyId: flyer.companyId || "",
          companyName: flyer.companyDisplayName || flyer.companyName || "",
          companyIcon: flyer.companyIcon || null,
          flyerId,
          flyerHeader: flyer.header || "",
          flyerProductId,
          sourceProductId: product.sourceProductId || "",
          productSnapshot: {
            id: product.id || "primary",
            sourceProductId: product.sourceProductId || "",
            name: product.name || "",
            currency: "HKD",
            price: product.price || "",
            discountedPrice: product.discountedPrice || null,
            image: product.image || "",
            description: product.description || "",
            termsConditions: product.termsConditions || "",
          },
          quantity: 1,
          amount,
          amountCents,
          currency: "HKD",
          status: "CREATING",
          reservationExpiresAt: expiresIso,
          paymentId: paymentRef.id,
          managedOutTradeNo,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        const newPayment = {
          paymentId: paymentRef.id,
          provider: "KPAY",
          purpose: KPAY_PRODUCT_PURCHASE_PURPOSE,
          orderId: orderRef.id,
          flyerId,
          flyerProductId,
          companyId: flyer.companyId || "",
          buyerUserId: userId,
          userId,
          idempotencyKey,
          amount,
          amountCents,
          currency: "HKD",
          language,
          description: `Flyer product: ${product.name || "Product"}`.slice(0, 255),
          managedOutTradeNo,
          status: "CREATING",
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        products[productIndex] = {
          ...product,
          reservedCount: activeReservedCount + 1,
        };

        transaction.set(orderRef, newOrder);
        transaction.set(paymentRef, newPayment);
        transaction.set(userReservationRef, {
          orderId: orderRef.id,
          userId,
          flyerProductId,
          status: "RESERVED",
          expiresAt: expiresIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        transaction.update(flyerRef, { products, updatedAt: nowIso });

        return {
          created: true,
          order: newOrder,
          payment: newPayment,
          itemName: `${product.name || "Product"}`.slice(0, 120),
          returnUrl,
        };
      });

      if (reservationResult.status) {
        return res.status(reservationResult.status).json({
          success: false,
          code: reservationResult.code,
          message: reservationResult.message,
        });
      }

      if (reservationResult.reused) {
        const existingOrder = reservationResult.order;
        const existingPayment = reservationResult.payment;
        let checkoutUrl = null;
        if (existingOrder.status === "PENDING" && existingOrder.managedOrderNo) {
          checkoutUrl = kpay.buildCheckoutUrl({
            managedOrderNo: existingOrder.managedOrderNo,
            language: existingPayment?.language || language,
          });
        }
        return res.status(200).json({
          success: true,
          message: "Existing active product order returned",
          data: {
            ...serializeOrder(existingOrder),
            ...(checkoutUrl ? { checkoutUrl } : {}),
          },
        });
      }

      const { order, payment, itemName, returnUrl } = reservationResult;
      let managedOrder;
      try {
        managedOrder = await kpay.createManagedOrder({
          managedOutTradeNo: payment.managedOutTradeNo,
          amount: payment.amount,
          orderRemark: payment.description,
          itemName,
          returnUrl,
        });
      } catch (error) {
        console.error("KPay product order creation failed:", error);
        await firestore.runTransaction(async (transaction) => {
          await releaseProductOrderInTransaction({
            db: firestore,
            transaction,
            orderRef,
            paymentRef,
            newStatus: "FAILED",
            failureReason: error.message || "KPay order creation failed",
            timestamp: new Date().toISOString(),
          });
        });
        return res.status(502).json({
          success: false,
          message: "KPay could not create the payment order",
        });
      }

      const pendingTs = new Date().toISOString();
      const updatedOrder = await firestore.runTransaction(async (transaction) => {
        const snap = await transaction.get(orderRef);
        const current = snap.data() || order;
        if (current.status !== "CREATING") return current;
        transaction.update(orderRef, {
          managedOrderNo: managedOrder.managedOrderNo,
          status: "PENDING",
          updatedAt: pendingTs,
        });
        transaction.update(paymentRef, {
          managedOrderNo: managedOrder.managedOrderNo,
          status: "PENDING",
          updatedAt: pendingTs,
        });
        return {
          ...current,
          managedOrderNo: managedOrder.managedOrderNo,
          status: "PENDING",
          updatedAt: pendingTs,
        };
      });

      return res.status(201).json({
        success: true,
        message: "Product KPay order created",
        data: {
          ...serializeOrder(updatedOrder),
          checkoutUrl: managedOrder.checkoutUrl,
        },
      });
    } catch (error) {
      if (error.code === "KPAY_CONFIGURATION_ERROR") {
        return res.status(503).json({ success: false, message: error.message });
      }
      console.error("Error creating product KPay order:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to create product order",
      });
    }
  });

  router.get("/my-orders", authMiddleware, async (req, res) => {
    try {
      const userId = `${req.user?.userId || ""}`.trim();
      if (!userId) {
        return res.status(401).json({ success: false, message: "Authentication is required" });
      }

      const snapshot = await firestore
        .collection("productOrders")
        .where("userId", "==", userId)
        .get();

      const orders = snapshot.docs
        .map((doc) => ({ orderId: doc.id, ...doc.data() }))
        .filter((order) => order.status === "PAID")
        .sort((a, b) =>
          `${b.paidAt || b.createdAt || ""}`.localeCompare(`${a.paidAt || a.createdAt || ""}`),
        )
        .map((order) => serializeOrder(order, { includeRedemptionCode: true }));

      return res.status(200).json({
        success: true,
        data: orders,
      });
    } catch (error) {
      console.error("Error fetching user product orders:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to fetch your product orders",
      });
    }
  });

  router.get("/:orderId", authMiddleware, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const userId = `${req.user?.userId || ""}`.trim();
      const orderId = `${req.params.orderId || ""}`.trim();

      const orderRef = firestore.collection("productOrders").doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        return res.status(404).json({ success: false, message: "Order not found" });
      }

      let order = { orderId: orderSnap.id, ...orderSnap.data() };
      if (order.userId !== userId) {
        return res.status(403).json({ success: false, message: "Access denied" });
      }

      if (!FINAL_ORDER_STATUSES.has(order.status) && order.managedOutTradeNo) {
        try {
          const result = await kpay.getManagedOrderResult({
            managedOutTradeNo: order.managedOutTradeNo,
          });
          const state = readKPayState(result?.transactionState);
          if (state === 2) {
            await verifyPayment(result, "reconcile");
            const refreshed = await orderRef.get();
            order = { orderId: refreshed.id, ...refreshed.data() };
          } else if (state === 4 || state === 5) {
            const newStatus = state === 4 ? "EXPIRED" : "CANCELLED";
            const paymentRef = order.paymentId
              ? firestore.collection("kpayPayments").doc(order.paymentId)
              : null;
            order = await firestore.runTransaction((transaction) =>
              releaseProductOrderInTransaction({
                db: firestore,
                transaction,
                orderRef,
                paymentRef,
                newStatus,
                failureReason: result?.transactionStateDesc || `KPay order ${newStatus.toLowerCase()}`,
                timestamp: new Date().toISOString(),
              }),
            );
          } else if (
            order.reservationExpiresAt &&
            Date.parse(order.reservationExpiresAt) <= Date.now()
          ) {
            const paymentRef = order.paymentId
              ? firestore.collection("kpayPayments").doc(order.paymentId)
              : null;
            order = await firestore.runTransaction((transaction) =>
              releaseProductOrderInTransaction({
                db: firestore,
                transaction,
                orderRef,
                paymentRef,
                newStatus: "EXPIRED",
                failureReason: "Reservation expired after 10 minutes",
                timestamp: new Date().toISOString(),
              }),
            );
          }
        } catch (reconcileError) {
          console.warn("Product order KPay reconciliation warning:", reconcileError.message);
        }
      }

      return res.status(200).json({
        success: true,
        data: serializeOrder(order, { includeRedemptionCode: true }),
      });
    } catch (error) {
      console.error("Error loading product order:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to load product order",
      });
    }
  });

  return router;
}

const router = createProductOrdersRouter();
router.createProductOrdersRouter = createProductOrdersRouter;
module.exports = router;
