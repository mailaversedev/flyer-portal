const crypto = require("crypto");
const express = require("express");

const { TOKEN_BUNDLES } = require("../../config/billingConfig");
const { buildCheckoutUrl, buildPublicReturnUrl, createManagedOrder, getKPayConfig, getManagedOrderResult } = require("../../services/kpayService");
const { db } = require("./helpers");
const { paymentLockId } = require("./kpayPaymentLock");
const { processVerifiedPayment } = require("./kpayWebhookRoutes");

const router = express.Router();
const MAX_HKD_AMOUNT = 100000.00;
const MAX_RETURN_PATH_LENGTH = 255;

const KPAY_PAYMENT_PURPOSES = {
  WALLET_TOP_UP: "wallet_topup",
  BUNDLE_PURCHASE: "bundle_purchase",
  TARGET_BUDGET_DIRECT: "target_budget_direct",
  ADMIN_UAT: "admin_uat",
};

const normalizeAmount = (value) => {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(`${value ?? ""}`.trim());
  if (!match) {
    return null;
  }

  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > Math.round(MAX_HKD_AMOUNT * 100)) {
    return null;
  }

  return { amount: cents / 100, cents };
};

const buildManagedOutTradeNo = () =>
  `KP${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(8).toString("hex").toUpperCase()}`;

const buildIdempotencyHash = ({ companyId, idempotencyKey }) =>
  crypto.createHash("sha256").update(`${companyId}:${idempotencyKey}`).digest("hex");

const serializePayment = (payment) => ({
  paymentId: payment.paymentId,
  amount: payment.amount,
  currency: payment.currency,
  status: payment.status,
  managedOrderNo: payment.managedOrderNo || null,
  managedOutTradeNo: payment.managedOutTradeNo,
  createdAt: payment.createdAt,
  updatedAt: payment.updatedAt,
  paidAt: payment.paidAt || null,
  failureReason: payment.failureReason || null,
  purpose: payment.purpose || KPAY_PAYMENT_PURPOSES.WALLET_TOP_UP,
  purposeMeta: payment.purposeMeta || {},
  ...(payment.purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT ? { kpayCallback: payment.kpayCallback || null } : {}),
});

const resolvePurpose = (rawPurpose) => {
  const purpose = `${rawPurpose || KPAY_PAYMENT_PURPOSES.WALLET_TOP_UP}`.trim();

  if (Object.values(KPAY_PAYMENT_PURPOSES).includes(purpose)) {
    return purpose;
  }

  return null;
};

const resolveReturnPath = (rawReturnPath, fallbackPath) => {
  const value = `${rawReturnPath || ""}`.trim();
  const selectedPath = value || fallbackPath;

  if (
    !selectedPath ||
    selectedPath.length > MAX_RETURN_PATH_LENGTH ||
    !selectedPath.startsWith("/") ||
    selectedPath.startsWith("//") ||
    /^https?:\/\//i.test(selectedPath)
  ) {
    return null;
  }

  return selectedPath;
};

const resolveBundleByCode = (bundleCode) =>
  TOKEN_BUNDLES.find((entry) => entry.code === `${bundleCode || ""}`.trim()) || null;

const createPurposePayload = ({ purpose, amount, body }) => {
  if (purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT) {
    return {
      ok: true,
      description: "KPay UAT credit card test",
      itemName: "KPay UAT test",
      returnPath: "/platform-admin",
      purposeMeta: {},
    };
  }
  if (purpose === KPAY_PAYMENT_PURPOSES.BUNDLE_PURCHASE) {
    const bundle = resolveBundleByCode(body?.bundleCode);
    if (!bundle) {
      return {
        ok: false,
        status: 404,
        message: "Bundle not found",
      };
    }

    if (Math.round(Number(bundle.priceHkd) * 100) !== amount.cents) {
      return {
        ok: false,
        status: 400,
        message: "amount must match the selected bundle price",
      };
    }

    return {
      ok: true,
      description: `${bundle.title} bundle purchase`,
      itemName: `${bundle.title} bundle`,
      returnPath: resolveReturnPath(body?.returnPath, "/wallet?kpayResult=success"),
      purposeMeta: {
        bundleCode: bundle.code,
        bundleTitle: bundle.title,
        bundleTokens: Number(bundle.tokens) || 0,
      },
    };
  }

  if (purpose === KPAY_PAYMENT_PURPOSES.TARGET_BUDGET_DIRECT) {
    return {
      ok: true,
      description: `${body?.description || "Leaflet marketing payment"}`.trim(),
      itemName: "Leaflet marketing payment",
      returnPath: resolveReturnPath(body?.returnPath, "/flyer/create/leaflet?kpayResult=success"),
      purposeMeta: {
        targetBudgetHkd: amount.amount,
      },
    };
  }

  return {
    ok: true,
    description: `${body?.description || "Flyer Portal payment request"}`.trim(),
    itemName: "Flyer Portal HKD payment",
    returnPath: resolveReturnPath(body?.returnPath, "/wallet?kpayResult=success"),
    purposeMeta: {},
  };
};

router.post("/kpay/orders", async (req, res) => {
  try {
    const companyId = `${req.user?.companyId || ""}`.trim();
    const userId = `${req.user?.userId || ""}`.trim();
    const amount = normalizeAmount(req.body?.amount);
    const idempotencyKey = `${req.body?.idempotencyKey || ""}`.trim();
    const language = `${req.body?.language || "zh-HK"}`.trim();
    const purpose = resolvePurpose(req.body?.purpose);
    const isAdminUat = purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT;

    if (isAdminUat) {
      if (req.user?.role !== "super-admin" || !userId) {
        return res.status(403).json({ success: false, message: "Super admin access is required" });
      }
      if (getKPayConfig().apiBaseUrl !== "https://payment.uat.kpay-group.com") {
        return res.status(403).json({ success: false, message: "KPay admin tests require the UAT environment" });
      }
      if (!amount || amount.cents !== 500) {
        return res.status(400).json({ success: false, message: "KPay UAT test amount must be HKD 5.00" });
      }
    } else if (!companyId) {
      return res.status(403).json({ success: false, message: "Company wallet access is required" });
    }

    if (!amount) {
      return res.status(400).json({ success: false, message: "amount must be a positive HKD value with no more than two decimal places" });
    }

    if (!purpose) {
      return res.status(400).json({ success: false, message: "Invalid KPay payment purpose" });
    }

    if (!idempotencyKey || idempotencyKey.length > 128) {
      return res.status(400).json({ success: false, message: "idempotencyKey is required and must not exceed 128 characters" });
    }

    if (!/^[A-Za-z]{2,8}(?:-[A-Za-z]{2,8})?$/.test(language)) {
      return res.status(400).json({ success: false, message: "language must be a valid language tag" });
    }

    const purposePayload = createPurposePayload({ purpose, amount, body: req.body || {} });
    if (!purposePayload.ok) {
      return res.status(purposePayload.status).json({ success: false, message: purposePayload.message });
    }

    const description = `${purposePayload.description || ""}`.trim();
    if (!description || description.length > 255) {
      return res.status(400).json({ success: false, message: "description is required and must not exceed 255 characters" });
    }

    if (!purposePayload.returnPath) {
      return res.status(400).json({ success: false, message: "returnPath must be a valid relative path" });
    }

    const paymentOwner = isAdminUat ? `admin-uat:${userId}` : companyId;
    const paymentRef = db.collection("kpayPayments").doc(buildIdempotencyHash({ companyId: paymentOwner, idempotencyKey }));
    const lockRef = isAdminUat ? null : db.collection("kpayPaymentLocks").doc(paymentLockId(companyId, purpose));
    const returnUrl = new URL(buildPublicReturnUrl(purposePayload.returnPath));
    returnUrl.searchParams.set("kpayPaymentId", paymentRef.id);
    const timestamp = new Date().toISOString();
    const initialPayment = {
      paymentId: paymentRef.id,
      provider: "KPAY",
      companyId,
      userId,
      idempotencyKey,
      amount: amount.amount,
      amountCents: amount.cents,
      currency: "HKD",
      language,
      description,
      purpose,
      purposeMeta: purposePayload.purposeMeta,
      returnPath: purposePayload.returnPath,
      managedOutTradeNo: buildManagedOutTradeNo(),
      status: "CREATING",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const reservation = await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(paymentRef);

      if (existing.exists) {
        return { created: false, payment: existing.data() || {} };
      }

      if (lockRef) {
        const lock = await transaction.get(lockRef);
        if (lock.exists) {
          const lockData = lock.data() || {};
          const prior = lockData.paymentId
            ? await transaction.get(db.collection("kpayPayments").doc(lockData.paymentId))
            : null;
          if (!prior?.exists || prior.data()?.status !== "PAID") {
            return { blocked: true, payment: prior?.data() || { paymentId: lockData.paymentId, purpose } };
          }
        }
        transaction.set(lockRef, { companyId, purpose, paymentId: paymentRef.id, createdAt: timestamp });
      }
      transaction.set(paymentRef, initialPayment);
      return { created: true, payment: initialPayment };
    });

    if (reservation.blocked) {
      return res.status(409).json({
        success: false,
        code: "KPAY_UNRESOLVED",
        message: "An earlier KPay payment still requires verification",
        data: serializePayment(reservation.payment),
      });
    }

    if (!reservation.created) {
      const existingPayment = reservation.payment;

      if (existingPayment.amountCents !== amount.cents ||
          existingPayment.purpose !== purpose ||
          existingPayment.returnPath !== purposePayload.returnPath ||
          (existingPayment.purposeMeta?.bundleCode || "") !== (purposePayload.purposeMeta?.bundleCode || "")) {
        return res.status(409).json({
          success: false,
          message: "This idempotency key belongs to a different payment",
        });
      }

      if (existingPayment.status === "PENDING" && existingPayment.managedOrderNo) {
        const checkoutUrl = buildCheckoutUrl({
          managedOrderNo: existingPayment.managedOrderNo,
          language: existingPayment.language || "zh-HK",
        });
        return res.status(200).json({
          success: true,
          message: "Existing KPay payment returned",
          data: { ...serializePayment(existingPayment), checkoutUrl },
        });
      }

      return res.status(202).json({
        success: true,
        message: "The existing KPay order requires verification",
        data: serializePayment(existingPayment),
      });
    }

    let managedOrder;
    try {
      managedOrder = await createManagedOrder({
        managedOutTradeNo: initialPayment.managedOutTradeNo,
        amount: initialPayment.amount,
        orderRemark: initialPayment.description,
        itemName: purposePayload.itemName,
        returnUrl: returnUrl.toString(),
      });
    } catch (error) {
      console.error("KPay order creation outcome is uncertain:", error);
      const current = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(paymentRef);
        const existing = snapshot.data();
        if (["PAID", "RECONCILIATION_REQUIRED", "EXPIRED", "CANCELLED"].includes(existing.status)) return existing;
        const update = {
          status: "CREATION_UNKNOWN",
          failureReason: error.message || "KPay order creation outcome is uncertain",
          kpayCode: error.gatewayCode || null,
          updatedAt: new Date().toISOString(),
        };
        transaction.update(paymentRef, update);
        return { ...existing, ...update };
      });
      return res.status(202).json({
        success: true,
        message: "KPay order creation requires verification",
        data: serializePayment(current),
      });
    }

    const payment = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(paymentRef);
      const existing = snapshot.data();
      if (["PAID", "RECONCILIATION_REQUIRED", "EXPIRED", "CANCELLED"].includes(existing.status)) return existing;
      const update = {
        managedOrderNo: managedOrder.managedOrderNo,
        status: "PENDING",
        updatedAt: new Date().toISOString(),
      };
      transaction.update(paymentRef, update);
      return { ...existing, ...update };
    });

    return res.status(201).json({
      success: true,
      message: "KPay payment created",
      data: {
        ...serializePayment(payment),
        ...(payment.status === "PENDING" ? { checkoutUrl: managedOrder.checkoutUrl } : {}),
      },
    });
  } catch (error) {
    if (error.code === "KPAY_CONFIGURATION_ERROR") {
      return res.status(503).json({ success: false, message: error.message });
    }

    if (error.code === "KPAY_GATEWAY_ERROR") {
      return res.status(502).json({
        success: false,
        message: "KPay could not create the payment order",
        errorCode: error.gatewayCode || null,
      });
    }

    console.error("Error creating KPay payment:", error);
    return res.status(500).json({ success: false, message: "Internal server error creating KPay payment" });
  }
});

const readAuthorizedPayment = async (req, res) => {
  const companyId = `${req.user?.companyId || ""}`.trim();
  const paymentId = `${req.params.paymentId || ""}`.trim();
  const userId = `${req.user?.userId || ""}`.trim();
  if (!companyId && !(req.user?.role === "super-admin" && userId)) {
    res.status(403).json({ success: false, message: "Company wallet access is required" });
    return null;
  }
  if (!/^[a-f0-9]{64}$/.test(paymentId)) {
    res.status(400).json({ success: false, message: "Invalid payment ID" });
    return null;
  }
  const ref = db.collection("kpayPayments").doc(paymentId);
  const doc = await ref.get();
  const payment = doc.exists ? doc.data() : null;
  const canRead = payment?.purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT
    ? req.user?.role === "super-admin" && userId && payment.userId === userId
    : companyId && payment?.companyId === companyId;
  if (!payment || !canRead) {
    res.status(404).json({ success: false, message: "KPay payment not found" });
    return null;
  }
  return { ref, payment };
};

router.get("/kpay/orders/:paymentId", async (req, res) => {
  try {
    const result = await readAuthorizedPayment(req, res);
    if (!result) return;
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ success: true, data: serializePayment(result.payment) });
  } catch (error) {
    console.error("Error retrieving KPay payment:", error);
    return res.status(500).json({ success: false, message: "Internal server error retrieving KPay payment" });
  }
});

router.post("/kpay/orders/:paymentId/reconcile", async (req, res) => {
  try {
    const authorized = await readAuthorizedPayment(req, res);
    if (!authorized) return;
    const { ref, payment } = authorized;
    if (!["PAID", "EXPIRED", "CANCELLED"].includes(payment.status)) {
      const result = await getManagedOrderResult(payment.managedOutTradeNo);
      const config = getKPayConfig();
      const amount = normalizeAmount(result.localPayAmount ?? result.payAmount);
      const currency = `${result.localPayCurrency || result.payCurrency || ""}`.toUpperCase();
      if (`${result.merchantCode || ""}` !== config.merchantCode ||
          `${result.managedOutTradeNo || ""}` !== payment.managedOutTradeNo ||
          !result.managedOrderNo ||
          (payment.managedOrderNo && result.managedOrderNo !== payment.managedOrderNo) ||
          amount?.cents !== payment.amountCents || currency !== payment.currency) {
        throw new Error("KPay order result does not match the payment");
      }
      const state = Number(result.managedOrderState);
      if (state === 2) {
        const successfulOrder = Array.isArray(result.paymentOrderList)
          ? result.paymentOrderList.find((order) => Number(order.result) === 2) : null;
        await processVerifiedPayment({
          merchantCode: result.merchantCode,
          managedOrderNo: result.managedOrderNo,
          managedOutTradeNo: result.managedOutTradeNo,
          localPayAmount: amount.amount,
          localPayCurrency: currency,
          transactionState: 2,
          orderNo: successfulOrder?.orderNo,
          transactionNo: successfulOrder?.transactionNo,
          transactionFinishTime: successfulOrder?.transactionFinishTime,
        }, "order_query");
      } else if ([1, 3, 5].includes(state)) {
        if ([3, 5].includes(state) && result.paymentOrderList != null &&
            (!Array.isArray(result.paymentOrderList) ||
             result.paymentOrderList.some((order) => ![3, 5, 6].includes(Number(order.result))))) {
          throw new Error("KPay order result contains an unverified payment");
        }
        await db.runTransaction(async (transaction) => {
          const current = (await transaction.get(ref)).data();
          if (["PAID", "EXPIRED", "CANCELLED"].includes(current.status)) return;
          if (current.managedOutTradeNo !== result.managedOutTradeNo ||
              (current.managedOrderNo && current.managedOrderNo !== result.managedOrderNo) ||
              current.amountCents !== amount.cents || current.currency !== currency) {
            throw new Error("KPay payment changed while reconciling");
          }
          const lockRef = current.purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT ? null :
            db.collection("kpayPaymentLocks").doc(paymentLockId(current.companyId, current.purpose));
          const lock = lockRef ? await transaction.get(lockRef) : null;
          transaction.update(ref, {
            managedOrderNo: result.managedOrderNo,
            status: state === 1 ? "PENDING" : state === 3 ? "EXPIRED" : "CANCELLED",
            failureReason: null,
            kpayReconciliation: { managedOrderState: state, checkedAt: new Date().toISOString() },
            updatedAt: new Date().toISOString(),
          });
          if (state !== 1 && lock?.exists && lock.data()?.paymentId === current.paymentId) {
            transaction.delete(lockRef);
          }
        });
      } else {
        throw new Error(`KPay managed order state ${result.managedOrderState} requires review`);
      }
    }
    const updated = await ref.get();
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ success: true, data: serializePayment(updated.data()) });
  } catch (error) {
    console.error("Error reconciling KPay payment:", error);
    return res.status(502).json({ success: false, message: "Unable to verify the payment with KPay" });
  }
});

module.exports = router;