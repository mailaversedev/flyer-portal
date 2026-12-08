import { useEffect, useRef, useState } from "react";
import ApiService from "../services/ApiService";

export const KPAY_POLL_INTERVAL_MS = 2000;
export const KPAY_POLL_TIMEOUT_MS = 60000;
export const KPAY_REQUEST_TIMEOUT_MS = 10000;
export const KPAY_RECONCILE_INTERVAL_MS = 15000;

const storageKey = (purpose) => `kpayPending:${purpose}`;

export const rememberKpayPayment = (purpose, paymentId) => {
  // Persist before leaving the platform, including for older return URLs.
  sessionStorage.setItem(storageKey(purpose), paymentId);
};

export default function useKpayPayment({ purpose, onPaid, enabled = true, paymentId: returnPaymentId }) {
  const [paymentId, setPaymentId] = useState(() => {
    if (!enabled) return "";
    if (returnPaymentId) return returnPaymentId;
    const params = new URLSearchParams(window.location.search);
    return params.get("kpayPaymentId") || sessionStorage.getItem(storageKey(purpose)) || "";
  });
  const [status, setStatus] = useState(paymentId ? "pending" : "idle");
  const [retryCount, setRetryCount] = useState(0);
  const onPaidRef = useRef(onPaid);

  useEffect(() => {
    onPaidRef.current = onPaid;
  }, [onPaid]);

  useEffect(() => {
    if (enabled && returnPaymentId && returnPaymentId !== paymentId) {
      setPaymentId(returnPaymentId);
      setStatus("pending");
    }
  }, [enabled, returnPaymentId, paymentId]);

  useEffect(() => {
    if (!enabled || !paymentId) return undefined;
    let cancelled = false;
    let timer;
    let requestTimer;
    let refreshTimer;
    let controller;
    let refreshController;
    const startedAt = Date.now();
    let nextReconciliation = 0;
    setStatus("pending");

    const checkPayment = async () => {
      try {
        controller = new AbortController();
        const reconcile = Date.now() >= nextReconciliation;
        if (reconcile) nextReconciliation = Date.now() + KPAY_RECONCILE_INTERVAL_MS;
        const response = await Promise.race([
          ApiService.getKpayOrder(paymentId, { signal: controller.signal, reconcile }),
          new Promise((_, reject) => {
            requestTimer = window.setTimeout(() => {
              controller.abort();
              reject(new Error("KPay status request timed out"));
            }, Math.min(KPAY_REQUEST_TIMEOUT_MS, Math.max(0, KPAY_POLL_TIMEOUT_MS - (Date.now() - startedAt))));
          }),
        ]);
        window.clearTimeout(requestTimer);
        if (cancelled) return;
        if (!response?.success || response.data?.purpose !== purpose) {
          throw new Error("Unable to verify this payment");
        }
        const payment = response.data;
        if (payment.status === "PAID") {
          // Refresh balances before declaring the return flow complete.
          try {
            refreshController = new AbortController();
            await Promise.race([
              Promise.resolve().then(() => onPaidRef.current(payment, { signal: refreshController.signal })),
              new Promise((_, reject) => {
                refreshTimer = window.setTimeout(() => {
                  refreshController.abort();
                  reject(new Error("Wallet refresh timed out"));
                }, KPAY_REQUEST_TIMEOUT_MS);
              }),
            ]);
          } catch (error) {
            console.error("KPay payment confirmed but wallet refresh failed:", error);
            if (!cancelled) setStatus("refresh_error");
            return;
          } finally {
            window.clearTimeout(refreshTimer);
          }
          if (cancelled) return;
          sessionStorage.removeItem(storageKey(purpose));
          const url = new URL(window.location.href);
          ["kpayPaymentId", "kpayResult", "kpayPurpose", "bundleCode"].forEach((key) => url.searchParams.delete(key));
          window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
          setStatus("paid");
          return;
        }
        if (["EXPIRED", "CANCELLED"].includes(payment.status)) {
          setStatus("failed");
          return;
        }
        if (["FAILED", "CREATION_FAILED", "CREATION_UNKNOWN", "RECONCILIATION_REQUIRED"].includes(payment.status)) {
          setStatus("review");
          return;
        }
        if (Date.now() - startedAt >= KPAY_POLL_TIMEOUT_MS) {
          setStatus("timeout");
          return;
        }
        timer = window.setTimeout(checkPayment, KPAY_POLL_INTERVAL_MS);
      } catch (error) {
        window.clearTimeout(requestTimer);
        window.clearTimeout(refreshTimer);
        if (!cancelled) console.error("Unable to check KPay payment:", error);
        if (!cancelled) setStatus(Date.now() - startedAt >= KPAY_POLL_TIMEOUT_MS ? "timeout" : "error");
      }
    };
    checkPayment();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(requestTimer);
      window.clearTimeout(refreshTimer);
      controller?.abort();
      refreshController?.abort();
    };
  }, [enabled, paymentId, purpose, retryCount]);

  return {
    status: enabled ? status : "idle",
    paymentId: enabled ? paymentId : "",
    track: (id) => {
      rememberKpayPayment(purpose, id);
      setPaymentId(id);
      setStatus("pending");
    },
    retry: () => setRetryCount((count) => count + 1),
    dismiss: () => {
      if (!["paid", "failed"].includes(status)) return;
      sessionStorage.removeItem(storageKey(purpose));
      const url = new URL(window.location.href);
      ["kpayPaymentId", "kpayResult", "kpayPurpose", "bundleCode"].forEach((key) => url.searchParams.delete(key));
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
      setPaymentId("");
      setStatus("idle");
    },
  };
}