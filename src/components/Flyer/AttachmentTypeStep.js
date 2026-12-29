import React from "react";
import { useTranslation } from "react-i18next";
import { Ticket, ShoppingBag, Ban, ChevronRight } from "lucide-react";
import "./AttachmentTypeStep.css";

const AttachmentTypeStep = ({ onSelectCoupon, onSelectProduct, onSelectNothing, busy = false }) => {
  const { t } = useTranslation();

  const options = [
    {
      key: "coupon",
      icon: Ticket,
      title: t("flyerAttachment.withCouponTitle"),
      description: t("flyerAttachment.withCouponDesc"),
      onClick: onSelectCoupon,
    },
    {
      key: "product",
      icon: ShoppingBag,
      title: t("flyerAttachment.withProductTitle"),
      description: t("flyerAttachment.withProductDesc"),
      onClick: onSelectProduct,
    },
    {
      key: "none",
      icon: Ban,
      title: t("flyerAttachment.nothingTitle"),
      description: t("flyerAttachment.nothingDesc"),
      onClick: onSelectNothing,
    },
  ];

  return (
    <div className="attachment-type-step">
      <div className="attachment-type-header">
        <h3>{t("flyerAttachment.heading")}</h3>
        <p>{t("flyerAttachment.subheading")}</p>
      </div>
      <div className="attachment-type-cards" role="group" aria-label={t("flyerAttachment.heading")}>
        {options.map(({ key, icon: Icon, title, description, onClick }) => (
          <button
            key={key}
            type="button"
            className="attachment-type-card"
            disabled={busy}
            onClick={onClick}
          >
            <div className="attachment-type-card-icon">
              <Icon size={24} />
            </div>
            <div className="attachment-type-card-body">
              <strong>{title}</strong>
              <span>{description}</span>
            </div>
            <ChevronRight size={20} className="attachment-type-card-arrow" />
          </button>
        ))}
      </div>
    </div>
  );
};

export default AttachmentTypeStep;
