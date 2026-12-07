import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import CouponBuilder from "../../components/Flyer/CouponBuilder";
import ApiService from "../../services/ApiService";
import { uploadFlyerCoupons } from "../../utils/FlyerCouponUpload";
import "./Coupons.css";

const editableFields = [
  "couponType", "couponFile", "qrCodeImage", "barcodeImage", "termsConditions",
  "expiredDate", "discountValue", "itemDescription", "promotionCode", "quantity",
];

const CouponEdit = () => {
  const { t } = useTranslation();
  const { couponId } = useParams();
  const navigate = useNavigate();
  const [coupon, setCoupon] = useState(null);
  const [revision, setRevision] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setCoupon(null);
    setError("");
    ApiService.getCompanyCoupon(couponId)
      .then((response) => {
        if (!response.success || !response.data) {
          throw new Error(response.message || t("couponLibraryPage.loadError"));
        }
        if (active) {
          setCoupon(response.data);
          setRevision(response.data.updatedAt || null);
        }
      })
      .catch((failure) => {
        if (active) setError(failure.message || t("couponLibraryPage.loadError"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [couponId, t]);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      if (!coupon.couponType) throw new Error(t("couponBuilder.selectEveryCouponType"));
      const [uploadedCoupon] = await uploadFlyerCoupons({ coupon }, t);
      const changes = Object.fromEntries(editableFields.map((field) => [
        field,
        uploadedCoupon[field] ?? (field === "quantity" || field.endsWith("Image") || field === "couponFile" ? null : ""),
      ]));
      const response = await ApiService.updateCompanyCoupon(couponId, changes, revision);
      if (!response.success || !response.data) {
        throw new Error(response.message || t("couponLibraryPage.saveError"));
      }
      navigate("/coupons");
    } catch (failure) {
      setError(failure.message || t("couponLibraryPage.saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="coupon-library-page">
      <header className="coupon-library-header">
        <div>
          <h1 className="coupon-library-title">{t("couponLibraryPage.editTitle")}</h1>
          <p className="coupon-library-subtitle">{t("couponLibraryPage.editHint")}</p>
        </div>
      </header>
      {loading && <div className="coupon-library-state">{t("couponLibraryPage.loading")}</div>}
      {error && <div className="coupon-library-error" role="alert">{error}</div>}
      {!loading && coupon && (
        <>
          <fieldset className="coupon-edit-fieldset" disabled={saving}>
            <CouponBuilder
              data={{ coupon, companyIcon: ApiService.getCurrentCompany()?.icon }}
              onUpdate={(update) => setCoupon(update.coupon)}
              showSavedCoupons={false}
            />
          </fieldset>
          <div className="coupon-edit-actions">
            <button type="button" className="coupon-library-action" disabled={saving} onClick={save}>
              {t(saving ? "couponLibraryPage.saving" : "couponLibraryPage.save")}
            </button>
            {!saving && <Link className="coupon-library-action secondary" to="/coupons">
              {t("couponLibraryPage.cancel")}
            </Link>}
          </div>
        </>
      )}
      {!loading && !coupon && <Link className="coupon-library-action secondary" to="/coupons">
        {t("couponLibraryPage.cancel")}
      </Link>}
    </div>
  );
};

export default CouponEdit;
