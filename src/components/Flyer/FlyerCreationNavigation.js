import React from "react";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./FlyerContentStep.css";

export function FlyerCreationSteps({ step, withCoupons = false }) {
  const { t } = useTranslation();
  const labels = [t("flyerContent.createFlyer"), t("creation.targetBudget")];
  if (withCoupons) labels.push(t("flyerContent.optionalCoupon"));

  return (
    <div className="step-header flyer-wizard-header">
      <div className="step-indicators" role="group" aria-label={t("flyerContent.steps")}>
        {labels.map((label, index) => {
          const number = index + 1;
          const active = step >= number ? "active" : "";
          return (
            <React.Fragment key={number}>
              {index > 0 && <div className={`step-connector ${active}`} aria-hidden="true" />}
              <div className={`step-indicator ${active}`} aria-current={step === number ? "step" : undefined}>
                <span className="step-number">{number}</span>
                <span className="step-label">{label}</span>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export function FlyerCreationActions({
  step, withCoupons = false, busy, onBack, onNext, onPublish,
  nextLabel, publishLabel, nextDisabled = false, submit = false,
}) {
  const { t } = useTranslation();
  return (
    <div className="step-navigation flyer-wizard-navigation">
      <button type="button" className="nav-button back-button" onClick={onBack} disabled={busy}>
        <ChevronLeft size={16} />
        {t("creation.back")}
      </button>
      {withCoupons && step === 2 ? (
        <div className="flyer-wizard-actions">
          <button type="button" className="nav-button flyer-skip-coupon" onClick={() => onPublish(false)} disabled={busy}>
            {t("creation.noCoupon")}
          </button>
          <button type="button" className="nav-button next-button" onClick={onNext} disabled={busy}>
            {t("creation.proceedToCoupon")}
          </button>
        </div>
      ) : (
        <button
          type={submit ? "submit" : "button"}
          className="nav-button next-button"
          onClick={submit ? undefined : step === 1 ? onNext : () => onPublish(withCoupons)}
          disabled={busy || (step === 1 && nextDisabled)}
        >
          {step === 1 ? nextLabel || t("creation.next") : publishLabel || t("flyerContent.publish")}
        </button>
      )}
    </div>
  );
}
