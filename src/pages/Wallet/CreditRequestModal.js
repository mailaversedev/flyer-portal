import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ApiService from "../../services/ApiService";
import { createKpayCheckout } from "../../services/KpayCheckout";
import useKpayPayment from "../../hooks/useKpayPayment";
import KpayPaymentStatus from "../../components/Payment/KpayPaymentStatus";
import { DRAFT_IMAGE_UNAVAILABLE, getSavedFlyerDraftId, getTopUpReturnId, saveFlyerTopUp, TOP_UP_PURPOSE } from "../../utils/FlyerTopUpDraft";
import { clearTopUpAttempt, readTopUpAttempt, saveTopUpAttempt } from "../../utils/KpayTopUpAttempt";
import "./CreditRequestModal.css";

const CreditRequestModal = ({ onClose, onSuccess, onPaid, onDraftSaved, draft, draftId: activeDraftId, paymentId }) => {
  const { t, i18n } = useTranslation();
  const [attempt, setAttempt] = useState(() => readTopUpAttempt());
  const [returnId, setReturnId] = useState(() =>
    (paymentId === getTopUpReturnId(window.location.search) ? paymentId : null) ||
    readTopUpAttempt()?.paymentId);
  const payment = useKpayPayment({
    purpose: TOP_UP_PURPOSE, paymentId: returnId, enabled: Boolean(returnId), onPaid,
  });
  const completed = useRef(false);
  useEffect(() => {
    if (payment.status === "paid" && !completed.current) {
      completed.current = true;
      if (readTopUpAttempt()?.paymentId === returnId) clearTopUpAttempt();
      toast.success(t("walletPage.kpayTopupSuccess"));
      onClose();
    }
  }, [payment.status, onClose, returnId, t]);
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const isCard = paymentMethod === "credit_card";

  const startOrResumeCheckout = async () => {
    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const companyId = storedUser?.companyId || ApiService.getCurrentCompany()?.id;
    if (!companyId) throw new Error(t("kpayPayment.companyRequired"));
    let current = attempt;
    if (current?.invalid || (current && current.companyId !== companyId)) {
      throw new Error(t("kpayPayment.companyMismatch"));
    }
    if (!current) {
      const path = window.location.pathname;
      const key = window.crypto?.randomUUID?.() || `topup-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      current = {
        key, companyId, path, amount: Number(amount),
        language: i18n.resolvedLanguage || i18n.language || "zh-HK",
      };
      if (draft) {
        const existingDraftId = getSavedFlyerDraftId(path);
        if (existingDraftId && existingDraftId !== activeDraftId) {
          throw new Error(t("kpayPayment.existingDraft"));
        }
        try {
          const draftId = existingDraftId || key;
          await saveFlyerTopUp(path, draftId, draft);
          onDraftSaved?.(draftId);
        } catch (error) {
          console.error("Could not save flyer before checkout:", error);
          throw new Error(t(error.code === DRAFT_IMAGE_UNAVAILABLE ? "kpayPayment.draftImageUnavailable" : "kpayPayment.draftSaveError"));
        }
      }
      saveTopUpAttempt(current);
      setAttempt(current);
    }
    let response;
    try {
      response = await createKpayCheckout({
        purpose: TOP_UP_PURPOSE,
        amount: current.amount,
        idempotencyKey: current.key,
        language: current.language,
        returnPath: `${current.path}?kpayPurpose=${TOP_UP_PURPOSE}`,
      });
    } catch (error) {
      if (error.code !== "KPAY_UNRESOLVED" || !error.data?.paymentId) throw error;
      const previous = { ...current, paymentId: error.data.paymentId, checkoutStarted: true };
      saveTopUpAttempt(previous);
      setAttempt(previous);
      setReturnId(previous.paymentId);
      toast.error(t("kpayPayment.unresolved"));
      return;
    }
    if (!response?.success || !response.data?.paymentId) {
      throw new Error(response?.message || t("walletPage.topUpError"));
    }
    const updated = {
      ...current,
      paymentId: response.data.paymentId,
      checkoutStarted: response.data.status === "PENDING" && Boolean(response.data.checkoutUrl),
    };
    saveTopUpAttempt(updated);
    setAttempt(updated);
    setReturnId(updated.paymentId);
    if (response.data.status === "PENDING" && response.data.checkoutUrl) {
      window.location.assign(response.data.checkoutUrl);
    }
  };

  const handleRetryCreation = async () => {
    if (loading) return;
    try {
      setLoading(true);
      await startOrResumeCheckout();
    } catch (error) {
      console.error("Unable to resume KPay checkout:", error);
      toast.error(error.message || t("kpayPayment.creationUncertain"));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount) ||
        Number(amount) < 1 || Number(amount) > 100000) {
      toast.error("Please enter a valid amount.");
      return;
    }
    if (!isCard && !file) {
      toast.error("Please upload a receipt.");
      return;
    }

    try {
      setLoading(true);
      if (isCard) {
        await startOrResumeCheckout();
        return;
      }

      // 1. Upload receipt
      const uploadRes = await ApiService.uploadFile(file, "receipts");
      if (!uploadRes.success || !uploadRes.url) {
        throw new Error("Failed to upload receipt");
      }

      // 2. Submit credit request
      const requestRes = await ApiService.submitCreditRequest({
        amount: Number(amount),
        paymentMethod,
        receiptUrl: uploadRes.url,
      });

      if (!requestRes.success) {
        throw new Error(requestRes.message || "Failed to submit request");
      }

      onSuccess();
    } catch (err) {
      console.error(err);
      toast.error(err.message || "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="credit-request-modal-overlay">
      <div className="credit-request-modal" role="dialog" aria-modal="true" aria-labelledby="credit-request-title">
        <button type="button" className="close-btn" aria-label={t("walletPage.closeCreditRequest")}
          disabled={loading}
          onClick={onClose}>
          &times;
        </button>
        <h3 id="credit-request-title">Request Credit</h3>
        {returnId ? <>
          <KpayPaymentStatus {...payment} dismiss={() => {
            if (readTopUpAttempt()?.paymentId === returnId) clearTopUpAttempt();
            setAttempt(null);
            setReturnId(null);
            payment.dismiss();
          }} />
          {attempt && !attempt.checkoutStarted && payment.status !== "failed" && (
            <button type="button" className="submit-btn" disabled={loading} onClick={handleRetryCreation}>
              {t(loading ? "walletPage.kpayRedirecting" : "kpayPayment.retryCreation")}
            </button>
          )}
        </> : attempt ? (
          <div role="status">
            <p>{t(attempt.invalid ? "kpayPayment.companyMismatch" : "kpayPayment.creationUncertain")}</p>
            {!attempt.invalid && <button type="button" className="submit-btn" disabled={loading} onClick={handleRetryCreation}>
              {t(loading ? "walletPage.kpayRedirecting" : "kpayPayment.retryCreation")}
            </button>}
          </div>
        ) : <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="credit-amount">Request Amount (HKD)</label>
            <input
              id="credit-amount"
              type="number"
              min="1"
              max="100000"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor="credit-method">Payment Method</label>
            <select
              id="credit-method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
            >
              <option value="bank_transfer">Bank Transfer</option>
              <option value="fps">FPS</option>
              <option value="payme" disabled>PayMe</option>
              <option value="credit_card">{t("targetBudget.creditCard")} – KPay</option>
            </select>
          </div>

          {paymentMethod === "fps" && (
            <div className="form-group">
              <label>FPS Payment Details</label>
              <div>
                <div><strong>DBS Bank</strong></div>
                <div>FPS ID: 002658101</div>
              </div>
            </div>
          )}

          {paymentMethod === "bank_transfer" && (
            <div className="form-group">
              <label>Bank Transfer Details</label>
              <div>
                <div><strong>DBS Bank</strong></div>
                <div>Bank Code: 016</div>
                <div>Branch Code: 478</div>
                <div>DHBKHKHH</div>
                <div>Account Number: 002658101</div>
              </div>
            </div>
          )}

          {!isCard && <div className="form-group">
            <label htmlFor="credit-receipt">Upload Receipt</label>
            <input
              id="credit-receipt"
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files[0])}
              required
            />
          </div>}
          <button type="submit" disabled={loading} className="submit-btn">
            {isCard ? t(loading ? "walletPage.kpayRedirecting" : "walletPage.payWithKpay") : loading ? "Submitting..." : "Submit Request"}
          </button>
        </form>}
      </div>
    </div>
  );
};

export default CreditRequestModal;
