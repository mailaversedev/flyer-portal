import React, { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { getFlyerTopUpId, getSavedFlyerDraftId, getTopUpReturnId, readFlyerTopUp } from "../../utils/FlyerTopUpDraft";
import CreditRequestModal from "../../pages/Wallet/CreditRequestModal";
import ApiService from "../../services/ApiService";

function RestoreDraft({ Page, location }) {
  const { t } = useTranslation();
  const [id] = useState(() => getFlyerTopUpId(location));
  const [returnId] = useState(() => getTopUpReturnId(location.search));
  const [draftId] = useState(() => {
    if (!returnId && (location.state?.startNewCreation || location.state?.isDirectUpload || location.state?.uploadedFile)) return null;
    return getSavedFlyerDraftId(location.pathname);
  });
  const [restored, setRestored] = useState(null);
  const [error, setError] = useState(Boolean(returnId && (!id || !draftId)));
  const [showPayment, setShowPayment] = useState(Boolean(returnId));
  useEffect(() => {
    if (!draftId || (returnId && !id)) return;
    let active = true;
    let record;
    readFlyerTopUp(location.pathname, draftId).then((result) => {
      record = result;
      if (active) setRestored(record.draft);
      else record.release();
    }).catch((err) => {
      console.error("Could not restore flyer checkout draft", err);
      if (active) setError(true);
    });
    return () => { active = false; record?.release(); };
  }, [draftId, id, returnId, location.pathname]);

  if (error) return (
    <div className="wallet-page-panel">
      <p role="alert">{t("kpayPayment.draftMissing")}</p>
      {returnId && <button type="button" className="nav-button" onClick={() => setShowPayment(true)}>{t("kpayPayment.resume")}</button>}
      <p><a href="/wallet">{t("walletPage.title")}</a></p>
      {showPayment && returnId && <CreditRequestModal
        paymentId={returnId}
        onClose={() => setShowPayment(false)}
        onSuccess={() => setShowPayment(false)}
        onPaid={async (_payment, options) => {
          const response = await ApiService.getCompanyWallet(options);
          if (options.signal.aborted || !response.success || !response.data) throw new Error("Unable to refresh wallet");
        }}
      />}
    </div>
  );
  if (draftId && !restored) return <p role="status">{t("walletPage.loading")}</p>;
  return <Page topUpDraft={restored} topUpDraftId={draftId} topUpPaymentId={id} />;
}

export default function FlyerTopUpReturn({ page }) {
  const location = useLocation();
  return <RestoreDraft key={location.key} Page={page} location={location} />;
}
