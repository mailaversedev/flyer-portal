import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ApiService from "../../services/ApiService";
import { createKpayCheckout } from "../../services/KpayCheckout";

const STORAGE_KEY = "kpayAdminUatPaymentId";
const ATTEMPT_KEY = "kpayAdminUatAttemptKey";
const RETRY_KEY = "kpayAdminUatRetryCreation";

export default function KpayUatTest() {
  const { t, i18n } = useTranslation();
  const [paymentId, setPaymentId] = useState(() => (
    new URLSearchParams(window.location.search).get("kpayPaymentId") ||
    sessionStorage.getItem(STORAGE_KEY) || ""
  ));
  const [payment, setPayment] = useState(null);
  const [canRetryCreation, setCanRetryCreation] = useState(() => sessionStorage.getItem(RETRY_KEY) === "true");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = async (id) => {
    try {
      setError("");
      const response = await ApiService.getKpayOrder(id, { reconcile: true });
      if (!response?.success || response.data?.purpose !== "admin_uat") {
        throw new Error(t("adminPage.kpayTestLoadError"));
      }
      setPayment(response.data);
      if (["PAID", "EXPIRED", "CANCELLED"].includes(response.data.status)) {
        sessionStorage.removeItem(ATTEMPT_KEY);
        sessionStorage.removeItem(RETRY_KEY);
        setCanRetryCreation(false);
      }
    } catch (loadError) {
      console.error("Failed to retrieve KPay UAT test", loadError);
      setError(loadError.message || t("adminPage.kpayTestLoadError"));
    }
  };

  useEffect(() => {
    if (paymentId) refresh(paymentId);
    // Refresh on return; subsequent checks are explicitly triggered by the admin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  const createTest = async () => {
    setBusy(true);
    setError("");
    try {
      const key = sessionStorage.getItem(ATTEMPT_KEY) || window.crypto.randomUUID();
      sessionStorage.setItem(ATTEMPT_KEY, key);
      const response = await createKpayCheckout({
        purpose: "admin_uat",
        amount: 5,
        idempotencyKey: key,
        language: i18n.resolvedLanguage || "zh-HK",
      });
      if (!response?.success || !response.data?.paymentId) {
        throw new Error(response?.message || t("adminPage.kpayTestCreateError"));
      }
      sessionStorage.setItem(STORAGE_KEY, response.data.paymentId);
      if (response.data.paymentId !== paymentId) setPayment(null);
      setPaymentId(response.data.paymentId);
      if (response.data.status === "PENDING" && response.data.checkoutUrl) {
        sessionStorage.removeItem(RETRY_KEY);
        setCanRetryCreation(false);
        window.location.assign(response.data.checkoutUrl);
      } else {
        sessionStorage.setItem(RETRY_KEY, "true");
        setCanRetryCreation(true);
        setError(t("kpayPayment.review"));
        setBusy(false);
      }
    } catch (createError) {
      console.error("Failed to create KPay UAT test", createError);
      setError(createError.message || t("adminPage.kpayTestCreateError"));
      setBusy(false);
    }
  };

  return (
    <section className="platform-admin-card">
      <h2>{t("adminPage.kpayTestTitle")}</h2>
      <p>{t("adminPage.kpayTestDescription")}</p>
      <div>
        <button type="button" className="nav-button" onClick={createTest}
          disabled={busy || Boolean(paymentId && !["PAID", "EXPIRED", "CANCELLED"].includes(payment?.status) && !canRetryCreation)}>
          {busy ? t("adminPage.kpayTestCreating") : t("adminPage.kpayTestCreate")}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {payment && (
        <div role="status">
          <p>{t("adminPage.kpayTestOrder")}: {payment.managedOutTradeNo}</p>
          <p>{t("adminPage.kpayTestStatus")}: {payment.status}</p>
          <p>{t("adminPage.kpayTestUpdated")}: {payment.updatedAt}</p>
          {payment.failureReason && <p>{payment.failureReason}</p>}
          <button type="button" className="nav-button" onClick={() => refresh(paymentId)}>
            {t("adminPage.kpayTestRefresh")}
          </button>
        </div>
      )}
    </section>
  );
}
