import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import ApiService from "../../services/ApiService";
import { createKpayCheckout } from "../../services/KpayCheckout";
import useKpayPayment from "../../hooks/useKpayPayment";
import KpayPaymentStatus from "../../components/Payment/KpayPaymentStatus";
import CreditRequestModal from "./CreditRequestModal";
import { getTopUpReturnId } from "../../utils/FlyerTopUpDraft";
import { readTopUpAttempt } from "../../utils/KpayTopUpAttempt";
import "./WalletPage.css";

const formatDate = (value) => {
  if (!value) {
    return "-";
  }

  const parsedDate = new Date(value);

  if (Number.isNaN(parsedDate.getTime())) {
    return "-";
  }

  return parsedDate.toLocaleString();
};

const WalletPage = () => {
  const { t, i18n } = useTranslation();
  const [wallet, setWallet] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [purchasingBundleCode, setPurchasingBundleCode] = useState("");
  const [creatingBundleKpayCode, setCreatingBundleKpayCode] = useState("");
  const [topUpPaymentId, setTopUpPaymentId] = useState(() => getTopUpReturnId(window.location.search));
  const [showCreditModal, setShowCreditModal] = useState(Boolean(topUpPaymentId));
  const walletRequest = useRef(0);

  const loadWallet = useCallback(async (options = {}) => {
    const request = ++walletRequest.current;
    try {
      setLoading(true);
      setError("");

      const [walletResponse, transactionsResponse] = await Promise.all([
        ApiService.getCompanyWallet(options),
        ApiService.getWalletTransactions(20, 0, null, options),
      ]);

      if (options.signal?.aborted || !walletResponse.success || !walletResponse.data || !transactionsResponse.success) {
        throw new Error(t("walletPage.loadError"));
      }
      if (request === walletRequest.current) {
        setWallet(walletResponse.data);
        setTransactions(transactionsResponse.data);
      }
      return request === walletRequest.current;
    } catch (loadError) {
      console.error("Failed to load wallet page", loadError);
      if (!options.signal?.aborted && request === walletRequest.current) setError(t("walletPage.loadError"));
      return false;
    } finally {
      if (request === walletRequest.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  const payment = useKpayPayment({
    purpose: "bundle_purchase",
    enabled: !topUpPaymentId,
    onPaid: async (confirmedPayment, options) => {
      if (!await loadWallet(options) || options.signal.aborted) throw new Error(t("walletPage.loadError"));
      sessionStorage.removeItem("kpayBundleAttempt");
      setBundleAttempt(null);
      const message = t("walletPage.kpayBundleSuccess", {
        bundle: confirmedPayment.purposeMeta?.bundleTitle || t("walletPage.bundleFallbackName"),
      });
      setFeedback({ type: "success", message });
      toast.success(message);
    },
  });
  const paymentUnresolved = !["idle", "paid"].includes(payment.status);
  const [bundleAttempt, setBundleAttempt] = useState(() => {
    try {
      const raw = sessionStorage.getItem("kpayBundleAttempt");
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved?.key || !saved?.companyId || !saved?.bundleCode) throw new Error("Invalid bundle attempt");
      return saved;
    } catch (error) {
      console.error("Could not read the saved bundle payment:", error);
      return { invalid: true };
    }
  });
  const topUpUnresolved = Boolean(readTopUpAttempt() || getTopUpReturnId(window.location.search));

  useEffect(() => {
    if (!feedback) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      setFeedback(null);
    }, 3000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [feedback]);

  const bundles = wallet?.bundles || [];
  const availableCreditBalanceHkd = Number(wallet?.creditBalanceHkd) || 0;

  const language = useMemo(
    () => i18n.resolvedLanguage || i18n.language || "zh-HK",
    [i18n.language, i18n.resolvedLanguage],
  );

  const formatWalletValue = (value, unit = "TOKEN") => {
    if (unit === "HKD") {
      return `HK$${(Number(value) || 0).toFixed(2)}`;
    }

    return `${Number(value) || 0} ${t("walletPage.tokensShort")}`;
  };

  const handlePurchaseBundle = async (bundle) => {
    try {
      setPurchasingBundleCode(bundle.code);
      setFeedback(null);

      const response = await ApiService.purchaseCompanyBundle(bundle.code);

      if (!response?.success) {
        throw new Error(t("walletPage.purchaseError"));
      }

      await loadWallet();
      setFeedback({
        type: "success",
        message: t("walletPage.purchaseSuccess", {
          bundle: bundle.title,
          tokens: bundle.tokens,
        }),
      });
    } catch (purchaseError) {
      console.error("Failed to purchase wallet bundle", purchaseError);
      setFeedback({
        type: "error",
        message: purchaseError.message || t("walletPage.purchaseError"),
      });
    } finally {
      setPurchasingBundleCode("");
    }
  };

  const handlePurchaseBundleByCard = async (bundle) => {
    let current = bundleAttempt;
    try {
      setCreatingBundleKpayCode(bundle.code);
      setFeedback(null);

      const storedUser = JSON.parse(localStorage.getItem("user") || "null");
      const companyId = storedUser?.companyId || ApiService.getCurrentCompany()?.id;
      if (!companyId) throw new Error(t("kpayPayment.companyRequired"));
      if (current?.invalid || (current && (current.companyId !== companyId || current.bundleCode !== bundle.code))) {
        throw new Error(t("kpayPayment.companyMismatch"));
      }
      if (!current) {
        current = {
          key: window.crypto?.randomUUID?.() || `bundle-${bundle.code}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          companyId,
          bundleCode: bundle.code,
          amount: Number(bundle.priceHkd),
          language,
        };
        sessionStorage.setItem("kpayBundleAttempt", JSON.stringify(current));
        setBundleAttempt(current);
      }
      const response = await createKpayCheckout({
        purpose: "bundle_purchase",
        bundleCode: current.bundleCode,
        amount: current.amount,
        idempotencyKey: current.key,
        description: `${bundle.title} bundle purchase`,
        language: current.language,
        returnPath: `/wallet?kpayResult=success&kpayPurpose=bundle_purchase&bundleCode=${encodeURIComponent(bundle.code)}`,
      });
      const checkoutUrl = response?.data?.checkoutUrl;

      if (!response?.success || !response.data?.paymentId) {
        throw new Error(response?.message || t("walletPage.kpayBundleError"));
      }

      const updated = {
        ...current,
        paymentId: response.data.paymentId,
        checkoutStarted: response.data.status === "PENDING" && Boolean(checkoutUrl),
      };
      sessionStorage.setItem("kpayBundleAttempt", JSON.stringify(updated));
      setBundleAttempt(updated);
      payment.track(updated.paymentId);
      if (response.data.status === "PENDING" && checkoutUrl) window.location.assign(checkoutUrl);
      else setCreatingBundleKpayCode("");
    } catch (orderError) {
      console.error("Failed to create KPay bundle payment", orderError);
      if (orderError.code === "KPAY_UNRESOLVED" && orderError.data?.paymentId && current) {
        const previous = { ...current, paymentId: orderError.data.paymentId, checkoutStarted: true };
        sessionStorage.setItem("kpayBundleAttempt", JSON.stringify(previous));
        setBundleAttempt(previous);
        payment.track(previous.paymentId);
      }
      setFeedback({
        type: "error",
        message: orderError.message || t("walletPage.kpayBundleError"),
      });
      setCreatingBundleKpayCode("");
    }
  };

  const handleCreditRequestSuccess = () => {
    setShowCreditModal(false);
    setFeedback({
      type: "success",
      message: "Thank you. The Amount will be credited within 12hours. Please kindly email us if you have any troubles.",
    });
  };

  return (
    <div className="wallet-page">
      <div className="wallet-page-header">
        <div>
          <h2>{t("walletPage.title")}</h2>
          <p>{t("walletPage.subtitle")}</p>
        </div>
        <div className="wallet-page-header-actions">
          <button
            className="wallet-request-credit-btn"
            onClick={() => setShowCreditModal(true)}
          >
            Request Credit
          </button>
        </div>
      </div>

      {feedback ? (
        <div className={`wallet-page-feedback ${feedback.type}`}>{feedback.message}</div>
      ) : null}

      {topUpUnresolved && !showCreditModal && (
        <div className="wallet-page-panel" role="status">
          <p>{t("kpayPayment.unresolved")}</p>
          <button type="button" className="nav-button" onClick={() => setShowCreditModal(true)}>{t("kpayPayment.resume")}</button>
        </div>
      )}
      {bundleAttempt && !payment.paymentId && (
        <div className="wallet-page-panel" role="status">{t("kpayPayment.creationUncertain")}</div>
      )}
      <KpayPaymentStatus {...payment} dismiss={() => {
        if (bundleAttempt?.paymentId === payment.paymentId) {
          sessionStorage.removeItem("kpayBundleAttempt");
          setBundleAttempt(null);
        }
        payment.dismiss();
      }} />
      {bundleAttempt && !bundleAttempt.checkoutStarted && payment.paymentId && payment.status !== "failed" &&
        bundles.find((bundle) => bundle.code === bundleAttempt.bundleCode) && (
          <button type="button" className="nav-button" disabled={Boolean(creatingBundleKpayCode)}
            onClick={() => handlePurchaseBundleByCard(bundles.find((bundle) => bundle.code === bundleAttempt.bundleCode))}>
            {t("kpayPayment.retryCreation")}
          </button>
        )}

      {loading ? (
        <div className="wallet-page-panel">{t("walletPage.loading")}</div>
      ) : error ? (
        <div className="wallet-page-panel wallet-page-error">{error}</div>
      ) : (
        <>
          <div className="wallet-summary-grid">
            <div className="wallet-page-panel wallet-balance-panel">
              <span className="wallet-kicker">{t("walletPage.balanceLabel")}</span>
              <strong className="wallet-balance-value">
                {wallet?.balance ?? 0} {t("walletPage.tokensShort")}
              </strong>
              <p>{t("walletPage.balanceHint")}</p>
              <p>
                {t("walletPage.freeAttemptsSummary", {
                  remaining: wallet?.dailyFreeAttemptsRemaining ?? 0,
                  total: wallet?.dailyFreeAttemptsLimit ?? 3,
                })}
              </p>
            </div>

            <div className="wallet-page-panel wallet-balance-panel wallet-credit-panel">
              <span className="wallet-kicker">{t("walletPage.creditBalanceLabel")}</span>
              <strong className="wallet-balance-value">
                HK${availableCreditBalanceHkd.toFixed(2)}
              </strong>
              <p>{t("walletPage.creditBalanceHint")}</p>
            </div>
          </div>

          <section className="wallet-section">
            <div className="wallet-section-header">
              <h3>{t("walletPage.transactionsTitle")}</h3>
              <p>{t("walletPage.transactionsSubtitle")}</p>
            </div>

            <div className="wallet-page-panel wallet-transactions-panel">
              {transactions.length === 0 ? (
                <div className="wallet-empty-state">{t("walletPage.emptyTransactions")}</div>
              ) : (
                <table className="wallet-transactions-table">
                  <thead>
                    <tr>
                      <th>{t("walletPage.transactionType")}</th>
                      <th>{t("walletPage.description")}</th>
                      <th>{t("walletPage.amount")}</th>
                      <th>{t("walletPage.newBalance")}</th>
                      <th>{t("walletPage.createdAt")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((transaction) => (
                      <tr key={transaction.id}>
                        <td>{transaction.type}</td>
                        <td>{transaction.description || "-"}</td>
                        <td>{formatWalletValue(transaction.amount, transaction.unit)}</td>
                        <td>{formatWalletValue(transaction.newBalance, transaction.unit)}</td>
                        <td>{formatDate(transaction.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <section className="wallet-section">
            <div className="wallet-section-header">
              <h3>{t("walletPage.bundlesTitle")}</h3>
              <p>{t("walletPage.bundlesSubtitle")}</p>
            </div>

            <div className="wallet-card-grid">
              {bundles.map((bundle) => (
                <article key={bundle.code} className="wallet-page-panel wallet-card">
                  <div className="wallet-card-row">
                    <strong>{bundle.title}</strong>
                    <span className="wallet-badge active">HK${bundle.priceHkd}</span>
                  </div>
                  <div className="wallet-card-metric">
                    {bundle.tokens} {t("walletPage.tokensLabel")}
                  </div>
                  <p>{bundle.description}</p>
                  <p>
                    {t("walletPage.bundleRate", {
                      price: (bundle.priceHkd / bundle.tokens).toFixed(2),
                    })}
                  </p>
                  <div className="wallet-card-actions">
                    <button
                      type="button"
                      className="wallet-card-action"
                      onClick={() => handlePurchaseBundle(bundle)}
                      disabled={
                        paymentUnresolved ||
                        topUpUnresolved ||
                        Boolean(bundleAttempt) ||
                        purchasingBundleCode === bundle.code ||
                        creatingBundleKpayCode === bundle.code ||
                        availableCreditBalanceHkd < Number(bundle.priceHkd)
                      }
                    >
                      {purchasingBundleCode === bundle.code
                        ? t("walletPage.purchasing")
                        : t("walletPage.purchaseButton")}
                    </button>
                    <button
                      type="button"
                      className="wallet-card-action secondary"
                      onClick={() => handlePurchaseBundleByCard(bundle)}
                      disabled={
                        paymentUnresolved ||
                        topUpUnresolved ||
                        Boolean(bundleAttempt && (bundleAttempt.invalid || bundleAttempt.bundleCode !== bundle.code)) ||
                        Boolean(creatingBundleKpayCode) ||
                        purchasingBundleCode === bundle.code ||
                        creatingBundleKpayCode === bundle.code
                      }
                    >
                      {creatingBundleKpayCode === bundle.code
                        ? t("walletPage.kpayRedirecting")
                        : t("walletPage.purchaseWithCardButton")}
                    </button>
                  </div>
                  {availableCreditBalanceHkd < Number(bundle.priceHkd) ? (
                    <span className="wallet-card-note">
                      {t("walletPage.insufficientCredit")}
                    </span>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        </>
      )}

      {showCreditModal && (
        <CreditRequestModal
          paymentId={topUpPaymentId}
          onPaid={async (_payment, options) => {
            if (!await loadWallet(options) || options.signal.aborted) throw new Error(t("walletPage.loadError"));
          }}
          onClose={() => {
            setShowCreditModal(false);
            if (!readTopUpAttempt() && !getTopUpReturnId(window.location.search)) setTopUpPaymentId(null);
          }}
          onSuccess={handleCreditRequestSuccess}
        />
      )}
    </div>
  );
};

export default WalletPage;