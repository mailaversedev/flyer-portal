import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, CreditCard, RefreshCw, WalletCards } from "lucide-react";
import ApiService from "../../services/ApiService";
import { createKpayCheckout, KPAY_CHECKOUT_TIMEOUT_MS } from "../../services/KpayCheckout";

const FINAL = ["PAID", "EXPIRED", "CANCELLED"];
const purposes = { wallet_topup: "topUp", bundle_purchase: "bundle", target_budget_direct: "legacyFlyer" };
const attemptKey = (purpose) => purpose === "wallet_topup" ? "kpayTopUpAttemptV1" : "kpayBundleAttempt";
const companyIdForSession = () => JSON.parse(localStorage.getItem("user") || "null")?.companyId || ApiService.getCurrentCompany()?.id;

async function withTimeout(request) {
  const controller = new AbortController();
  let timeout;
  try {
    return await Promise.race([
      request({ signal: controller.signal }),
      new Promise((_, reject) => {
        timeout = window.setTimeout(() => {
          controller.abort();
          reject(new Error("Wallet payment request timed out"));
        }, KPAY_CHECKOUT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(timeout);
  }
}

export function useWalletKpay({ refreshWallet }) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [orders, setOrders] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);
  const [balanceRefreshNeeded, setBalanceRefreshNeeded] = useState(false);
  const [amount, setAmount] = useState("");
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const requestId = useRef(0);
  const handledReturn = useRef(null);
  const [uncertain, setUncertain] = useState({});

  const load = async (next = null) => {
    const id = ++requestId.current;
    setLoading(true);
    setHistoryError(false);
    try {
      const result = await withTimeout((options) => ApiService.listKpayOrders(next, options));
      if (!result?.success || !Array.isArray(result.data?.orders)) throw new Error("Unable to load payment history");
      if (!mounted.current || requestId.current !== id) return;
      setOrders((previous) => next
        ? [...new Map([...previous, ...result.data.orders].map((order) => [order.paymentId, order])).values()]
        : result.data.orders);
      setCursor(result.data.nextCursor);
    } catch (error) {
      console.error("Unable to load payment history:", error);
      if (mounted.current && requestId.current === id) setHistoryError(true);
    } finally {
      if (mounted.current && requestId.current === id) setLoading(false);
    }
  };

  const updateOrder = (order) => {
    if (!order?.paymentId) return;
    setOrders((previous) => previous.some((entry) => entry.paymentId === order.paymentId)
      ? previous.map((entry) => entry.paymentId === order.paymentId ? order : entry)
      : [order, ...previous]);
  };

  const perform = async (key, work, errorKey) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    setNotice(null);
    try {
      await work();
      return true;
    } catch (error) {
      console.error("KPay wallet action failed:", error);
      if (mounted.current) setNotice({ key: errorKey, error: true });
      return false;
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy("");
    }
  };

  const refreshConfirmedBalance = async () => {
    try {
      if (!await withTimeout(refreshWallet)) throw new Error("Unable to refresh wallet");
      if (mounted.current) {
        setBalanceRefreshNeeded(false);
        setNotice({ key: "walletKpay.paid" });
      }
    } catch (error) {
      console.error("KPay confirmed payment but wallet refresh failed:", error);
      if (mounted.current) setBalanceRefreshNeeded(true);
    }
  };

  const showResult = async (order) => {
    if (order.status === "PAID") await refreshConfirmedBalance();
    else if (order.status === "PENDING") setNotice({ key: "walletKpay.pending" });
    else if (!FINAL.includes(order.status)) setNotice({ key: "walletKpay.unverified", error: true });
    else setNotice({ key: `walletKpay.status.${order.status}` });
  };

  const check = (id, resume = false) => perform(id, async () => {
    let result;
    try {
      result = await withTimeout((options) => resume
        ? ApiService.resumeKpayOrder(id, options)
        : ApiService.getKpayOrder(id, { ...options, reconcile: true }));
    } catch (error) {
      if (resume && error.code === "KPAY_NOT_PAYABLE" && error.data?.paymentId === id && mounted.current) {
        updateOrder({ ...error.data, resumeUnavailable: true });
      }
      if (["KPAY_ORDER_NOT_FOUND", "KPAY_ATTEMPT_UNVERIFIED"].includes(error.code)) {
        if (mounted.current) {
          setOrders((previous) => previous.map((order) => order.paymentId === id
            ? { ...order, resumeUnavailable: true } : order));
          setNotice({
            key: error.code === "KPAY_ORDER_NOT_FOUND" ? "walletKpay.orderNotFound" : "walletKpay.attemptUnverified",
            error: true,
          });
        }
        return;
      }
      throw error;
    }
    if (!result?.success || result.data?.paymentId !== id) throw new Error("Unable to verify KPay payment");
    if (!mounted.current) return;
    updateOrder(result.data);
    const params = new URLSearchParams(location.search);
    if (params.get("kpayPaymentId") === id) {
      ["kpayPaymentId", "kpayPurpose", "kpayResult", "bundleCode"].forEach((key) => params.delete(key));
      navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash }, { replace: true });
    }
    if (resume && result.data.status === "PENDING" && result.data.checkoutUrl) {
      window.location.assign(result.data.checkoutUrl);
    } else await showResult(result.data);
  }, resume ? "walletKpay.resumeError" : "kpayPayment.error");

  const readAttempt = (purpose) => {
    const raw = sessionStorage.getItem(attemptKey(purpose));
    return raw ? JSON.parse(raw) : null;
  };

  const start = (purpose, value, bundleCode) => perform(purpose, async () => {
    const companyId = companyIdForSession();
    if (!companyId) throw new Error("Company wallet access is required");
    let attempt = readAttempt(purpose);
    if (attempt && (attempt.invalid || !attempt.key || !attempt.companyId || !attempt.amount)) {
      throw new Error("Invalid stored KPay attempt");
    }
    if (attempt?.companyId !== companyId || attempt?.paymentId) attempt = null;
    const retrying = Boolean(attempt);
    if (!attempt) {
      attempt = {
        key: window.crypto?.randomUUID?.() || `kpay-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        companyId, amount: value, bundleCode,
        language: i18n?.resolvedLanguage || i18n?.language || "zh-HK",
        path: "/wallet",
        returnPath: `/wallet?kpayPurpose=${purpose}`,
      };
      sessionStorage.setItem(attemptKey(purpose), JSON.stringify(attempt));
    }
    setUncertain((previous) => ({ ...previous, [purpose]: attempt }));
    try {
      const response = await createKpayCheckout({
        purpose, amount: attempt.amount, bundleCode: attempt.bundleCode, idempotencyKey: attempt.key,
        language: attempt.language,
        returnPath: attempt.returnPath || (purpose === "bundle_purchase"
          ? `/wallet?kpayResult=success&kpayPurpose=bundle_purchase&bundleCode=${encodeURIComponent(attempt.bundleCode)}`
          : `${attempt.path}?kpayPurpose=${purpose}`),
      });
      if (!response?.success || !response.data?.paymentId) throw new Error("No payment reference returned");
      sessionStorage.removeItem(attemptKey(purpose));
      if (!mounted.current) return;
      setUncertain((previous) => ({ ...previous, [purpose]: null }));
      updateOrder(response.data);
      if (!retrying && response.data.status === "PENDING" && response.data.checkoutUrl) {
        window.location.assign(response.data.checkoutUrl);
      } else await showResult(response.data);
    } catch (error) {
      if (error.code === "KPAY_LEGACY_ATTEMPT_NOT_CREATED") {
        sessionStorage.removeItem(attemptKey(purpose));
        if (mounted.current) {
          setUncertain((previous) => ({ ...previous, [purpose]: null }));
          setNotice({ key: "walletKpay.legacyAttemptNotCreated" });
        }
        return;
      }
      if (error.code !== "KPAY_UNRESOLVED" || !error.data?.paymentId) throw error;
      sessionStorage.removeItem(attemptKey(purpose));
      if (!mounted.current) return;
      setUncertain((previous) => ({ ...previous, [purpose]: null }));
      updateOrder(error.data);
      setNotice({ key: "walletKpay.earlierPayment", error: true });
    }
  }, "walletKpay.creationError");

  useEffect(() => {
    mounted.current = true;
    for (const purpose of ["wallet_topup", "bundle_purchase"]) {
      try {
        const attempt = readAttempt(purpose);
        if (attempt && attempt.companyId === companyIdForSession() && !attempt.paymentId) {
          setUncertain((previous) => ({ ...previous, [purpose]: attempt }));
        }
      } catch (error) {
        console.error("Unable to read the saved payment attempt:", error);
        setNotice({ key: "walletKpay.creationError", error: true });
      }
    }
    void load();
    return () => { mounted.current = false; };
    // Load once on entry; subsequent loads are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const id = params.get("kpayPaymentId");
    if (!id || handledReturn.current === id || loading || busy) return;
    handledReturn.current = id;
    void check(id);
    // Process each gateway return once after the first history request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, loading, busy]);

  return {
    t, orders, cursor, loading, historyError, busy, notice, amount, setAmount, uncertain,
    load, start, check, returnId: new URLSearchParams(location.search).get("kpayPaymentId"),
    balanceRefreshNeeded, retryBalanceRefresh: () => perform("balance", refreshConfirmedBalance),
    blocked: (purpose) => orders.some((order) => order.purpose === purpose && !FINAL.includes(order.status)),
  };
}

export default function WalletKpayPayments({ payment }) {
  const { t, orders, cursor, loading, historyError, busy, notice, amount, setAmount, uncertain, load, start, check, blocked, returnId,
    balanceRefreshNeeded, retryBalanceRefresh } = payment;
  return (
    <section className="wallet-section wallet-kpay-section" aria-labelledby="wallet-kpay-heading">
      <div className="wallet-kpay-header">
        <div className="wallet-kpay-heading">
          <span className="wallet-kpay-icon" aria-hidden="true"><WalletCards size={21} /></span>
          <div>
            <h3 id="wallet-kpay-heading">{t("walletKpay.title")}</h3>
            <p>{t("walletKpay.subtitle")}</p>
          </div>
        </div>
        <button className="wallet-kpay-button wallet-kpay-button-secondary" type="button" disabled={loading || Boolean(busy)} onClick={() => load()}>
          <RefreshCw size={15} aria-hidden="true" />
          {t("walletKpay.refresh")}
        </button>
      </div>
      {notice && <p className={`wallet-kpay-notice${notice.error ? " is-error" : ""}`} role={notice.error ? "alert" : "status"}>{t(notice.key)}</p>}
      {balanceRefreshNeeded && (
        <div className="wallet-kpay-notice wallet-kpay-recovery is-error">
          <span role="alert">{t("kpayPayment.refresh_error")}</span>
          <button className="wallet-kpay-button wallet-kpay-button-secondary" type="button" disabled={Boolean(busy)} onClick={retryBalanceRefresh}>
            {t("walletKpay.refreshBalance")}
          </button>
        </div>
      )}
      {returnId && !orders.some((order) => order.paymentId === returnId) && (
        <div className="wallet-kpay-notice wallet-kpay-recovery">
          <span>{t("kpayPayment.reference")}: <code>{returnId}</code></span>
          <button className="wallet-kpay-button wallet-kpay-button-secondary" type="button" disabled={loading || Boolean(busy)} onClick={() => check(returnId)}>
            {t("walletKpay.check")}
          </button>
        </div>
      )}
      <form className="wallet-kpay-topup" onSubmit={(event) => {
        event.preventDefault();
        if (/^(?:[1-9]\d*)(?:\.\d{1,2})?$/.test(amount) && Number(amount) <= 100000) {
          void start("wallet_topup", Number(amount));
        }
      }}>
        <div className="wallet-kpay-field">
          <label htmlFor="wallet-kpay-amount">{t("walletKpay.amount")}</label>
          <div className="wallet-kpay-input">
            <span aria-hidden="true">HK$</span>
            <input id="wallet-kpay-amount" type="number" min="1" max="100000" step="0.01" required
              placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </div>
        </div>
        <button className="wallet-kpay-button wallet-kpay-button-primary" disabled={loading || historyError || Boolean(busy) || blocked("wallet_topup") || Boolean(uncertain.wallet_topup)}>
          <CreditCard size={16} aria-hidden="true" />
          {t("walletPage.payWithKpay")}
        </button>
      </form>
      {Object.entries(uncertain).filter(([, attempt]) => attempt).map(([purpose, attempt]) => (
        <div className="wallet-kpay-notice wallet-kpay-recovery" key={purpose}>
          <span>{t("walletKpay.retryAmount", { amount: Number(attempt.amount).toFixed(2) })}</span>
          <button className="wallet-kpay-button wallet-kpay-button-secondary" type="button" disabled={Boolean(busy)} onClick={() => start(purpose, attempt.amount, attempt.bundleCode)}>
            {t("kpayPayment.retryCreation")}
          </button>
        </div>
      ))}
      <div className="wallet-kpay-history-heading">{t("walletKpay.history")}</div>
      {loading && <p className="wallet-kpay-empty" role="status">{t("walletPage.loading")}</p>}
      {historyError && <p className="wallet-kpay-notice is-error" role="alert">{t("walletKpay.historyError")}</p>}
      {!loading && !historyError && orders.length === 0 && <p className="wallet-kpay-empty">{t("walletKpay.empty")}</p>}
      {orders.length > 0 && <ul className="wallet-kpay-orders">
        {orders.map((order) => {
          const final = FINAL.includes(order.status);
          const status = final || order.status === "PENDING" ? order.status : "UNRESOLVED";
          return <li key={order.paymentId} className="wallet-kpay-order">
            <div className="wallet-kpay-order-main">
              <div className="wallet-kpay-order-title">
                <strong>{t(`walletKpay.${purposes[order.purpose] || "topUp"}`)}</strong>
                <span className={`wallet-kpay-status status-${status.toLowerCase()}`}>{t(`walletKpay.status.${status}`)}</span>
              </div>
              <div className="wallet-kpay-order-meta">
                {order.createdAt && <span>{new Date(order.createdAt).toLocaleString()}</span>}
                <span>{t("kpayPayment.reference")}: <code>{order.paymentId}</code></span>
              </div>
            </div>
            <div className="wallet-kpay-order-side">
              <strong className="wallet-kpay-order-amount">HK${Number(order.amount).toFixed(2)}</strong>
              {!final && <div className="wallet-kpay-order-actions">
                <button className="wallet-kpay-button wallet-kpay-button-secondary" type="button" disabled={Boolean(busy)} onClick={() => check(order.paymentId)}>
                  {t("walletKpay.check")}
                </button>
                {status === "PENDING" && !order.resumeUnavailable && <button className="wallet-kpay-button wallet-kpay-button-primary" type="button" disabled={Boolean(busy)}
                  onClick={() => check(order.paymentId, true)}>{t("walletKpay.resume")} <ArrowUpRight size={15} aria-hidden="true" /></button>}
              </div>}
            </div>
          </li>;
        })}
      </ul>}
      {cursor && <button className="wallet-kpay-button wallet-kpay-button-secondary wallet-kpay-more" type="button" disabled={loading || Boolean(busy)} onClick={() => load(cursor)}>
        {t("walletKpay.more")}
      </button>}
    </section>
  );
}
