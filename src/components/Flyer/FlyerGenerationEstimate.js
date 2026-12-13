import React from "react";
import { useTranslation } from "react-i18next";
import { getFlyerGenerationTokenCost } from "../../utils/FlyerContentUtil";
import { normalizeLeafletResolution } from "../../utils/LeafletNormalizationUtil";
import "./FlyerGenerationEstimate.css";

export default function FlyerGenerationEstimate({ resolution, isExempt, walletSummary, isWalletLoading }) {
  const { t } = useTranslation();
  const tokenCost = getFlyerGenerationTokenCost(resolution);
  const balance = walletSummary?.balance;
  const attempts = walletSummary?.dailyFreeAttemptsRemaining;
  const hasWallet = balance != null && attempts != null &&
    Number.isFinite(Number(balance)) && Number.isFinite(Number(attempts));
  const freeAttempts = hasWallet ? Number(attempts) : 0;
  const isLowBalance = !isExempt && hasWallet && freeAttempts <= 0 && Number(balance) < tokenCost;

  let status;
  if (isExempt) {
    status = t("leafletCreation.tokenIndicatorExempt");
  } else if (!hasWallet) {
    status = t(isWalletLoading ? "flyerContent.checkingWallet" : "qrGeneration.walletFailed");
  } else if (freeAttempts > 0) {
    status = t("leafletCreation.freeAttemptReady", { count: freeAttempts });
  } else {
    status = t(isLowBalance ? "leafletCreation.tokenIndicatorLowBalance" : "leafletCreation.tokenIndicatorReady");
  }

  return (
    <div className={`flyer-generation-estimate${isLowBalance ? " is-low-balance" : ""}`} aria-live="polite">
      <div className="flyer-estimate-details">
        <span className="flyer-estimate-title">{t("leafletCreation.tokenIndicatorTitle")}</span>
        <strong>
          {isExempt
            ? t("leafletCreation.tokenIndicatorSuperAdmin")
            : freeAttempts > 0
              ? t("leafletCreation.freeAttemptMessage", { count: freeAttempts })
              : t("leafletCreation.tokenIndicatorCost", { count: tokenCost, resolution: normalizeLeafletResolution(resolution) })}
        </strong>
        {!isExempt && hasWallet && (
          <div className="flyer-estimate-wallet">
            <span>{t("leafletCreation.tokenIndicatorBalance", { count: Number(balance) })}</span>
            <span>{t("leafletCreation.freeAttemptBalance", { count: freeAttempts })}</span>
          </div>
        )}
      </div>
      <span className="flyer-estimate-status">{status}</span>
    </div>
  );
}
