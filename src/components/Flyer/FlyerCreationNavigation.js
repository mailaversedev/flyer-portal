import React from "react";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./FlyerContentStep.css";

export function FlyerCreationSteps({ step, withCoupons = false, withAttachmentChoice = false, attachmentChoice = null }) {
  const { t } = useTranslation();
  const labels = [t("flyerContent.createFlyer"), t("creation.targetBudget")];
  if (withAttachmentChoice) {
    labels.push(t("flyerAttachment.stepChoice"));
    labels.push(
      step === 4 && attachmentChoice === "product"
        ? t("flyerAttachment.stepProduct")
        : step === 4 && attachmentChoice === "coupon"
          ? t("flyerAttachment.stepCoupon")
          : t("flyerAttachment.stepBuilderOptional"),
    );
  } else if (withCoupons) {
    labels.push(t("flyerContent.optionalCoupon"));
  }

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
  step, withCoupons = false, withAttachmentChoice = false, busy, onBack, onNext, onPublish,
  nextLabel, publishLabel, nextDisabled = false, submit = false,
}) {
  const { t } = useTranslation();
  const isAttachmentChoiceStep = withAttachmentChoice && step === 3;
  const isNextStep = withAttachmentChoice ? step === 1 || step === 2 : step === 1;
  return (
    <div className="step-navigation flyer-wizard-navigation">
      <button type="button" className="nav-button back-button" onClick={onBack} disabled={busy}>
        <ChevronLeft size={16} />
        {t("creation.back")}
      </button>
      {!withAttachmentChoice && withCoupons && step === 2 ? (
        <div className="flyer-wizard-actions">
          <button type="button" className="nav-button flyer-skip-coupon" onClick={() => onPublish(false)} disabled={busy}>
            {t("creation.noCoupon")}
          </button>
          <button type="button" className="nav-button next-button" onClick={onNext} disabled={busy}>
            {t("creation.proceedToCoupon")}
          </button>
        </div>
      ) : isAttachmentChoiceStep ? null : (
        <button
          type={submit ? "submit" : "button"}
          className="nav-button next-button"
          onClick={submit ? undefined : isNextStep ? onNext : () => onPublish(withCoupons)}
          disabled={busy || (step === 1 && nextDisabled)}
        >
          {isNextStep ? nextLabel || t("creation.next") : publishLabel || t("flyerContent.publish")}
        </button>
      )}
    </div>
  );
}
