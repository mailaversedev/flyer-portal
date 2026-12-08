import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ApiService from "../../services/ApiService";
import "./CreditRequestModal.css";

export default function CreditRequestModal({ onClose, onSuccess }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (loading) return;
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount) || Number(amount) < 1 || Number(amount) > 100000) {
      toast.error("Please enter a valid amount.");
      return;
    }
    if (!file) {
      toast.error("Please upload a receipt.");
      return;
    }
    setLoading(true);
    try {
      const upload = await ApiService.uploadFile(file, "receipts");
      if (!upload.success || !upload.url) throw new Error("Failed to upload receipt");
      const result = await ApiService.submitCreditRequest({ amount: Number(amount), paymentMethod, receiptUrl: upload.url });
      if (!result.success) throw new Error(result.message || "Failed to submit request");
      onSuccess();
    } catch (error) {
      console.error("Unable to submit credit request:", error);
      toast.error(error.message || "Failed to submit request");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="credit-request-modal-overlay">
      <div className="credit-request-modal" role="dialog" aria-modal="true" aria-labelledby="credit-request-title">
        <button type="button" className="close-btn" aria-label={t("walletPage.closeCreditRequest")}
          disabled={loading} onClick={onClose}>&times;</button>
        <h3 id="credit-request-title">Request Credit</h3>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="credit-amount">Request Amount (HKD)</label>
            <input id="credit-amount" type="number" min="1" max="100000" step="0.01"
              value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </div>
          <div className="form-group">
            <label htmlFor="credit-method">Payment Method</label>
            <select id="credit-method" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="fps">FPS</option>
            </select>
          </div>
          {paymentMethod === "fps" ? (
            <div className="form-group">
              <label>FPS Payment Details</label>
              <div><strong>DBS Bank</strong></div>
              <div>FPS ID: 002658101</div>
            </div>
          ) : (
            <div className="form-group">
              <label>Bank Transfer Details</label>
              <div><strong>DBS Bank</strong></div>
              <div>Bank Code: 016</div>
              <div>Branch Code: 478</div>
              <div>DHBKHKHH</div>
              <div>Account Number: 002658101</div>
            </div>
          )}
          <div className="form-group">
            <label htmlFor="credit-receipt">Upload Receipt</label>
            <input id="credit-receipt" type="file" accept="image/*" onChange={(event) => setFile(event.target.files[0])} required />
          </div>
          <button type="submit" disabled={loading} className="submit-btn">{loading ? "Submitting..." : "Submit Request"}</button>
        </form>
      </div>
    </div>
  );
}
