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
const WALLET_RETURN_PATH = "/wallet?kpayResult=success";
const HISTORY_PAGE_SIZE = 20;
const FINAL_STATUSES = ["PAID", "EXPIRED", "CANCELLED"];
const readKPayState = (value) =>
  typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value)) ? Number(value) : NaN;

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
  description: payment.description || null,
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

const isWalletReturnPath = (path) => /^\/wallet(?:[?#]|$)/.test(path || "");

const resolveOrderReturnPath = (purpose, rawPath) => {
  if (purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT) return "/platform-admin";
  const fallback = purpose === KPAY_PAYMENT_PURPOSES.TARGET_BUDGET_DIRECT
    ? "/flyer/create/leaflet?kpayResult=success"
    : WALLET_RETURN_PATH;
  return resolveReturnPath(rawPath, fallback);
};

const createPurposePayload = ({ purpose, amount, body }) => {
  if (purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT) {
    return {
      ok: true,
      description: "KPay UAT credit card test",
      itemName: "KPay UAT test",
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
      purposeMeta: {
        bundleCode: bundle.code,
        bundleTitle: bundle.title,
        bundleTokens: Number(bundle.tokens) || 0,
      },
    };
  }

  return {
    ok: true,
    description: `${body?.description || "Flyer Portal payment request"}`.trim(),
    itemName: "Flyer Portal HKD payment",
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

    const returnPath = resolveOrderReturnPath(purpose, req.body?.returnPath);
    if (!returnPath) {
      return res.status(400).json({ success: false, message: "returnPath must be a valid relative path" });
    }

    const paymentOwner = isAdminUat ? `admin-uat:${userId}` : companyId;
    const paymentRef = db.collection("kpayPayments").doc(buildIdempotencyHash({ companyId: paymentOwner, idempotencyKey }));
    const lockRef = isAdminUat ? null : db.collection("kpayPaymentLocks").doc(paymentLockId(companyId, purpose));
    const bundleCode = purpose === KPAY_PAYMENT_PURPOSES.BUNDLE_PURCHASE
      ? `${req.body?.bundleCode || ""}`.trim() : "";
    const reservation = await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(paymentRef);

      if (existing.exists) {
        return { created: false, payment: existing.data() || {} };
      }

      if (purpose === KPAY_PAYMENT_PURPOSES.TARGET_BUDGET_DIRECT) {
        return { status: 400, message: "Direct target budget payments are no longer supported; top up the Wallet instead" };
      }
      if (!isAdminUat && !isWalletReturnPath(returnPath)) {
        return { status: 400, code: "KPAY_LEGACY_ATTEMPT_NOT_CREATED", message: "New customer payments must return to /wallet" };
      }
      const purposePayload = createPurposePayload({ purpose, amount, body: req.body || {} });
      if (!purposePayload.ok) return purposePayload;
      const description = `${purposePayload.description || ""}`.trim();
      if (!description || description.length > 255) {
        return { status: 400, message: "description is required and must not exceed 255 characters" };
      }

      const returnUrl = new URL(buildPublicReturnUrl(returnPath));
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
        returnPath,
        managedOutTradeNo: buildManagedOutTradeNo(),
        status: "CREATING",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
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
      return { created: true, payment: initialPayment, itemName: purposePayload.itemName, returnUrl: returnUrl.toString() };
    });

    if (reservation.status) {
      return res.status(reservation.status).json({ success: false, message: reservation.message, code: reservation.code });
    }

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

      if ((!isAdminUat && existingPayment.companyId !== companyId) ||
          existingPayment.amountCents !== amount.cents ||
          (existingPayment.purpose || KPAY_PAYMENT_PURPOSES.WALLET_TOP_UP) !== purpose ||
          existingPayment.returnPath !== returnPath ||
          (existingPayment.purposeMeta?.bundleCode || "") !== bundleCode) {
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

    const initialPayment = reservation.payment;
    let managedOrder;
    try {
      managedOrder = await createManagedOrder({
        managedOutTradeNo: initialPayment.managedOutTradeNo,
        amount: initialPayment.amount,
        orderRemark: initialPayment.description,
        itemName: reservation.itemName,
        returnUrl: reservation.returnUrl,
      });
    } catch (error) {
      console.error("KPay order creation outcome is uncertain:", error);
      const current = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(paymentRef);
        const existing = snapshot.data();
        if (existing.status !== "CREATING") return existing;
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
      if (existing.status !== "CREATING") return existing;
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
        ...(payment.status === "PENDING" && payment.managedOrderNo === managedOrder.managedOrderNo
          ? { checkoutUrl: managedOrder.checkoutUrl } : {}),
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

const compareDescending = (a, b) => a === b ? 0 : a > b ? -1 : 1;
const compareHistoryKeys = ([aDate, aId], [bDate, bId]) =>
  compareDescending(aDate, bDate) || compareDescending(aId, bId);

router.get("/kpay/orders", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const companyId = `${req.user?.companyId || ""}`.trim();
  if (!companyId) {
    return res.status(403).json({ success: false, message: "Company wallet access is required" });
  }
  const cursor = req.query?.cursor;
  let key;
  if (cursor !== undefined) {
    try {
      if (typeof cursor !== "string" || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error();
      key = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      if (!Array.isArray(key) || key.length !== 2 ||
          typeof key[0] !== "string" || key[0].length > 64 ||
          typeof key[1] !== "string" || !key[1] || key[1].includes("/")) throw new Error();
    } catch {
      return res.status(400).json({ success: false, message: "Invalid KPay orders cursor" });
    }
  }

  try {
    // Sort the tenant's records here to avoid a composite index or a migration of legacy payments.
    const snapshot = await db.collection("kpayPayments").where("companyId", "==", companyId).get();
    const page = snapshot.docs
      .map((doc) => ({ ...doc.data(), paymentId: doc.id }))
      .filter((payment) => payment.purpose !== KPAY_PAYMENT_PURPOSES.ADMIN_UAT)
      .map((payment) => ({ payment, key: [payment.createdAt || "", payment.paymentId] }))
      .filter((entry) => !key || compareHistoryKeys(entry.key, key) > 0)
      .sort((a, b) => compareHistoryKeys(a.key, b.key))
      .slice(0, HISTORY_PAGE_SIZE + 1);
    const hasMore = page.length > HISTORY_PAGE_SIZE;
    const orders = page.slice(0, HISTORY_PAGE_SIZE).map(({ payment }) => serializePayment(payment));
    const nextCursor = hasMore
      ? Buffer.from(JSON.stringify(page[HISTORY_PAGE_SIZE - 1].key)).toString("base64url")
      : null;
    return res.status(200).json({ success: true, data: { orders, nextCursor } });
  } catch (error) {
    console.error("Error listing KPay payments:", error);
    return res.status(500).json({ success: false, message: "Internal server error listing KPay payments" });
  }
});

const readAuthorizedPayment = async (req, res, { customerOnly = false } = {}) => {
  const companyId = `${req.user?.companyId || ""}`.trim();
  const paymentId = `${req.params.paymentId || ""}`.trim();
  const userId = `${req.user?.userId || ""}`.trim();
  if (!companyId && (customerOnly || !(req.user?.role === "super-admin" && userId))) {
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
    ? !customerOnly && req.user?.role === "super-admin" && userId && payment.userId === userId
    : companyId && payment?.companyId === companyId;
  if (!payment || !canRead) {
    res.status(404).json({ success: false, message: "KPay payment not found" });
    return null;
  }
  return { ref, payment, updateTime: doc.updateTime };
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

const reconcilePayment = async ({ ref, payment, updateTime }, { reserveCheckout = false } = {}) => {
  if (FINAL_STATUSES.includes(payment.status)) return { payment, payable: false };

  const result = await getManagedOrderResult(payment.managedOutTradeNo);
  const config = getKPayConfig();
  const amount = normalizeAmount(result.localPayAmount ?? result.payAmount);
  const currency = `${result.localPayCurrency || result.payCurrency || ""}`.toUpperCase();
  if (`${result.merchantCode || ""}` !== config.merchantCode ||
      `${result.managedOutTradeNo || ""}` !== payment.managedOutTradeNo ||
      typeof result.managedOrderNo !== "string" || !result.managedOrderNo.trim() ||
      (payment.managedOrderNo && result.managedOrderNo !== payment.managedOrderNo) ||
      amount?.cents !== payment.amountCents || currency !== payment.currency) {
    throw new Error("KPay order result does not match the payment");
  }

  const state = readKPayState(result.managedOrderState);
  let payable = false;
  if (state === 2) {
    const successfulOrder = Array.isArray(result.paymentOrderList)
      ? result.paymentOrderList.find((order) => readKPayState(order?.result) === 2) : null;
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
    if (result.paymentOrderList != null &&
        (!Array.isArray(result.paymentOrderList) ||
         result.paymentOrderList.some((order) => ![3, 5, 6].includes(readKPayState(order?.result))))) {
      const error = new Error("KPay order result contains an unverified payment");
      error.code = "KPAY_ATTEMPT_UNVERIFIED";
      error.managedOrderState = state;
      error.paymentAttemptStates = Array.isArray(result.paymentOrderList)
        ? result.paymentOrderList.slice(0, 20).map((order) => readKPayState(order?.result) ?? null)
        : "invalid list";
      throw error;
    }
    payable = await db.runTransaction(async (transaction) => {
      const currentSnapshot = await transaction.get(ref);
      const current = currentSnapshot.data();
      if (FINAL_STATUSES.includes(current.status)) return false;
      if (current.managedOutTradeNo !== result.managedOutTradeNo ||
          (current.managedOrderNo && current.managedOrderNo !== result.managedOrderNo) ||
          current.amountCents !== amount.cents || current.currency !== currency) {
        throw new Error("KPay payment changed while reconciling");
      }
      // A pending query must not overwrite a newer callback or reconciliation.
      if (state === 1 && (updateTime ? !updateTime.isEqual(currentSnapshot.updateTime)
        : current.status !== payment.status || current.updatedAt !== payment.updatedAt)) {
        return false;
      }
      const purpose = current.purpose || KPAY_PAYMENT_PURPOSES.WALLET_TOP_UP;
      if (state === 1 && reserveCheckout && purpose === KPAY_PAYMENT_PURPOSES.BUNDLE_PURCHASE) {
        const bundle = resolveBundleByCode(current.purposeMeta?.bundleCode);
        if (!bundle || Math.round(Number(bundle.priceHkd) * 100) !== current.amountCents) return false;
      }
      const lockRef = purpose === KPAY_PAYMENT_PURPOSES.ADMIN_UAT ? null :
        db.collection("kpayPaymentLocks").doc(paymentLockId(current.companyId, purpose));
      const lock = lockRef && (state !== 1 || reserveCheckout) ? await transaction.get(lockRef) : null;
      if (state === 1 && reserveCheckout && lock?.exists && lock.data()?.paymentId !== ref.id) return false;

      const timestamp = new Date().toISOString();
      transaction.update(ref, {
        managedOrderNo: result.managedOrderNo,
        status: state === 1 ? "PENDING" : state === 3 ? "EXPIRED" : "CANCELLED",
        failureReason: null,
        kpayReconciliation: { managedOrderState: state, checkedAt: timestamp },
        updatedAt: timestamp,
      });
      if (state !== 1 && lock?.exists && lock.data()?.paymentId === ref.id) {
        transaction.delete(lockRef);
      } else if (state === 1 && reserveCheckout && lock && !lock.exists) {
        transaction.set(lockRef, { companyId: current.companyId, purpose, paymentId: ref.id, createdAt: timestamp });
      }
      return state === 1;
    });
  } else {
    throw new Error(`KPay managed order state ${result.managedOrderState} requires review`);
  }

  const updated = (await ref.get()).data();
  return {
    payment: updated,
    payable: payable && updated.status === "PENDING" && updated.managedOrderNo === result.managedOrderNo,
  };
};

const sendVerificationError = (res, error, message) => {
  const reason = {
    KPAY_ORDER_NOT_FOUND: "KPay could not find this order; its payment status is unconfirmed",
    KPAY_ATTEMPT_UNVERIFIED: "A payment attempt on this order could not be verified",
  };
  if (Object.hasOwn(reason, error.code)) {
    return res.status(409).json({ success: false, code: error.code, message: reason[error.code] });
  }
  return res.status(502).json({ success: false, code: "KPAY_VERIFICATION_REQUIRED", message });
};

router.post("/kpay/orders/:paymentId/reconcile", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const authorized = await readAuthorizedPayment(req, res);
    if (!authorized) return;
    const { payment } = await reconcilePayment(authorized);
    return res.status(200).json({ success: true, data: serializePayment(payment) });
  } catch (error) {
    console.error("Error reconciling KPay payment:", error);
    return sendVerificationError(res, error, "Unable to verify the payment with KPay");
  }
});

router.post("/kpay/orders/:paymentId/resume", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const authorized = await readAuthorizedPayment(req, res, { customerOnly: true });
    if (!authorized) return;
    const { payment, payable } = await reconcilePayment(authorized, { reserveCheckout: true });
    const data = serializePayment(payment);
    if (FINAL_STATUSES.includes(payment.status)) {
      return res.status(200).json({ success: true, data });
    }
    if (!payable) {
      return res.status(409).json({
        success: false, code: "KPAY_NOT_PAYABLE", message: "This KPay order cannot be resumed", data,
      });
    }
    const checkoutUrl = buildCheckoutUrl({
      managedOrderNo: payment.managedOrderNo,
      language: payment.language || "zh-HK",
    });
    return res.status(200).json({ success: true, data: { ...data, checkoutUrl } });
  } catch (error) {
    console.error("Error resuming KPay payment:", error);
    return sendVerificationError(res, error, "Unable to verify that the payment can be resumed with KPay");
  }
});

module.exports = router;