import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import TargetBudget from "../../../components/Flyer/TargetBudget";
import Step1Background from "../../../components/Flyer/QR/Step1Background";
import { QRWebsiteField } from "../../../components/Flyer/QR/QRDetails";
import FlyerContentStep from "../../../components/Flyer/FlyerContentStep";
import { FlyerCreationActions, FlyerCreationSteps } from "../../../components/Flyer/FlyerCreationNavigation";
import QRCodeModal from "../../../components/Flyer/QR/QRCodeModal";
import { DEFAULT_QR_APPEARANCE } from "../../../components/Flyer/QR/flyerQrImage";
import { validateTargetBudgetStep } from "../../../utils/FlyerValidationUtil";
import CouponBuilder from "../../../components/Flyer/CouponBuilder";
import { uploadFlyerCoupons } from "../../../utils/FlyerCouponUpload";
import useFlyerGenerationWallet from "../../../hooks/useFlyerGenerationWallet";
import useFlyerPosting from "../../../hooks/useFlyerPosting";
import CreditRequestModal from "../../Wallet/CreditRequestModal";
import ApiService from "../../../services/ApiService";
import { getStoredUser, isSuperAdmin } from "../../../utils/AuthUtil";
import { createCreativeDefaults, getCreativeValidationErrors, mergeFlyerContent, withoutCreativeFiles } from "../../../utils/FlyerContentUtil";
import { generateFlyerCover } from "../../../utils/FlyerCoverGeneration";
import { getJetsoCompanyUrl } from "../../../utils/JetsoUrlUtil";
import "./QRGeneration.css";

const DEFAULT_QR_DATA = {
  ...createCreativeDefaults(),
  coverPhoto: null,
  flyerPrompts: "",
  adType: "",
  location: "",
  website: "",
  qrDestination: "custom",
  startingDate: "",
  header: "",
  adContent: "",
  productDescriptions: "",
  promotionMessage: "",
  couponType: "",
  couponFile: null,
  termsConditions: "",
  expiredDate: "",
  scheduledAt: null,
};

const buildQrEditPayload = (data) => ({
  adType: data.adType,
  location: data.location,
  website: data.website,
  startingDate: data.startingDate,
  header: data.header,
  productDescriptions: data.productDescriptions,
  promotionMessage: data.promotionMessage,
  scheduledAt: data.scheduledAt || data.targetBudget?.scheduledAt || null,
});

const QRGeneration = () => {
  const { t } = useTranslation();
  const { flyerId } = useParams();
  const location = useLocation();
  const isEditMode = Boolean(flyerId);
  const isSuperAdminUser = isSuperAdmin();
  const editReturnPath = isSuperAdminUser && location.state?.fromPlatformAdmin ? "/platform-admin" : "/dashboard";
  const [currentStep, setCurrentStep] = useState(1);
  const [showQRModal, setShowQRModal] = useState(false);
  const [qrAppearance, setQrAppearance] = useState(DEFAULT_QR_APPEARANCE);
  const [errors, setErrors] = useState({});
  const [qrData, setQrData] = useState(DEFAULT_QR_DATA);
  const [loading, setLoading] = useState("");
  const [isFetching, setIsFetching] = useState(isEditMode);
  const [loadedFlyerId, setLoadedFlyerId] = useState(null);
  const [uploadedFile, setUploadedFile] = useState(
    () => (!isEditMode ? location.state?.uploadedFile || null : null),
  );
  const { walletSummary, isWalletLoading, updateAfterBilling } =
    useFlyerGenerationWallet(!isEditMode && !isSuperAdminUser && !uploadedFile);
  const [history, setHistory] = useState([]);
  const [isFreeAttempt, setIsFreeAttempt] = useState(false);
  const { postFlyer, isCreditRequestOpen, openCreditRequest, closeCreditRequest, completeCreditRequest } =
    useFlyerPosting();
  const navigate = useNavigate();
  const step1Ref = useRef(null);
  const jetsoUrl = getJetsoCompanyUrl(getStoredUser()?.companyId || ApiService.getCurrentCompany()?.id);
  const qrWebsite = qrData.qrDestination === "jetso" ? jetsoUrl : qrData.website.trim();

  useEffect(() => {
    if (!isEditMode) {
      return;
    }

    let active = true;
    const fetchFlyer = async () => {
      try {
        setIsFetching(true);
        const response = await ApiService.getFlyerById(flyerId);

        if (!active) return;
        if (response.success && response.data?.type === "qr") {
          setQrData({
            ...DEFAULT_QR_DATA,
            ...response.data,
            productDescriptions: response.data.productDescriptions ?? response.data.adContent ?? "",
          });
          setLoadedFlyerId(flyerId);
        } else {
          setLoadedFlyerId(null);
        }
      } catch (error) {
        console.error("Failed to load QR flyer:", error);
        if (active) setLoadedFlyerId(null);
      } finally {
        if (active) setIsFetching(false);
      }
    };

    fetchFlyer();
    return () => { active = false; };
  }, [flyerId, isEditMode]);

  const handleBack = () => {
    if (!isEditMode && currentStep > 1) {
      setCurrentStep(currentStep - 1);
      return;
    }

    navigate(isEditMode ? editReturnPath : "/flyer");
  };

  const validateRequiredFields = () => {
    const newErrors = {};

    if (!qrWebsite) {
      newErrors.website = t("qrGeneration.websiteRequired");
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const updateQrData = (data) => {
    setQrData((prev) => {
      const updates = Object.prototype.hasOwnProperty.call(data, "adContent")
        ? { ...data, productDescriptions: data.adContent }
        : data;
      return isEditMode ? { ...prev, ...updates } : mergeFlyerContent(prev, updates, Boolean(uploadedFile));
    });
  };

  const handleInputChange = (field, value) => {
    if (errors[field]) {
      setErrors((prev) => {
        const nextErrors = { ...prev };
        delete nextErrors[field];
        return nextErrors;
      });
    }

    updateQrData({ [field]: value });
  };

  const changeUpload = (file) => {
    setUploadedFile(file);
    updateQrData({ coverPhoto: null });
    setHistory([]);
    setIsFreeAttempt(false);
  };

  const handleProceedToQRCode = async () => {
    const validCreative = step1Ref.current?.validateRequiredFields();
    if (!validateRequiredFields() || !validCreative) {
      return;
    }

    if (loading) return;
    try {
      setLoading(t("qrGeneration.preparingImage"));
      let coverPhoto = qrData.coverPhoto;
      if (!coverPhoto && uploadedFile) {
        const uploaded = await ApiService.uploadFilesFromData({ coverPhoto: uploadedFile });
        coverPhoto = uploaded.coverPhoto;
        if (!coverPhoto) throw new Error(t("qrGeneration.imageFailed"));
      } else if (!coverPhoto) {
        if (!qrData.flyerPrompts.trim()) {
          throw new Error(t("qrGeneration.promptRequired"));
        }
        const generated = await generateFlyerCover(qrData, { isSuperAdminUser, t });
        updateAfterBilling(generated.billingData);
        coverPhoto = generated.coverPhoto;
        const { freeAttempt } = generated;
        setHistory((previous) =>
          freeAttempt === isFreeAttempt
            ? [coverPhoto, ...previous.filter((url) => url !== coverPhoto)].slice(0, 3)
            : [coverPhoto],
        );
        setIsFreeAttempt(freeAttempt);
      }
      if (!coverPhoto || !/^https:\/\//i.test(coverPhoto)) {
        throw new Error(t("qrGeneration.imageFailed"));
      }
      updateQrData({ coverPhoto });
      setShowQRModal(true);
    } catch (error) {
      console.error("Failed to prepare QR flyer image:", error);
      toast.error(error.message || t("qrGeneration.imageFailed"));
    } finally {
      setLoading("");
    }
  };

  const handleSaveAndProceed = () => {
    setShowQRModal(false);
    setCurrentStep(2);
  };

  const handleNext = () => {
    if (currentStep === 2) {
      const validation = validateTargetBudgetStep({
        data: qrData,
        t,
      });
      if (!validation.isValid) {
        toast.error(
          `${t("targetBudget.completeRequiredFields")} ${validation.missingFields.join(", ")}`,
        );
        return;
      }

      setCurrentStep(3);
    }
  };

  const handleCloseModal = () => {
    setShowQRModal(false);
  };

  const handleCreate = async (includeCoupons) => {
    try {
      const validation = validateTargetBudgetStep({
        data: qrData,
        t,
      });
      if (!validation.isValid) {
        toast.error(
          `${t("targetBudget.completeRequiredFields")} ${validation.missingFields.join(", ")}`,
        );
        return;
      }

      setLoading(t("qrGeneration.creatingWait"));

      const uploadedFileUrls = await ApiService.uploadFilesFromData({
        coverPhoto: qrData.coverPhoto,
      });
      const coupons = includeCoupons ? await uploadFlyerCoupons(qrData, t) : [];
      // QR persistence and its locked-asset edit form use the legacy description field.
      const { adContent, ...persistentQrData } = withoutCreativeFiles(qrData);
      const finalQrData = {
        ...persistentQrData,
        website: qrWebsite,
        productDescriptions: adContent,
        scheduledAt:
          qrData.scheduledAt || qrData.targetBudget?.scheduledAt || null,
        coverPhoto: uploadedFileUrls.coverPhoto || qrData.coverPhoto,
        coupons,
        coupon: coupons[0] || {},
      };

      const response = await postFlyer({
        type: "qr",
        data: finalQrData,
        targetBudget: finalQrData.targetBudget || {},
      });

      if (!response) return;
      if (response.success) {
        navigate("/flyer", {
          state: {
            success: true,
            message: t("qrGeneration.createdSuccess"),
          },
        });
      } else {
        toast.error(t("qrGeneration.createFailed"));
      }
    } catch (error) {
      console.error("Error creating QR flyer:", error);
      toast.error(error.message || t("qrGeneration.createError"));
    } finally {
      setLoading("");
    }
  };

  const handleUpdate = async () => {
    if (loadedFlyerId !== flyerId || loading) return;
    try {
      setLoading(t("creation.updating"));

      const response = await ApiService.updateFlyer(
        flyerId,
        buildQrEditPayload(qrData),
      );

      if (response.success) {
        navigate(editReturnPath);
      } else {
        toast.error(response.message || t("qrGeneration.createFailed"));
      }
    } catch (error) {
      console.error("Error updating QR flyer:", error);
      toast.error(error.message || t("qrGeneration.createError"));
    } finally {
      setLoading("");
    }
  };

  return (
    <div className={isEditMode ? "qr-generation" : "flyer-creation"}>
      <div className={isEditMode ? "qr-container" : "creation-container"}>
        {!isEditMode && <FlyerCreationSteps step={currentStep} withCoupons />}

        <div className="step-content">
          {isFetching ? (
            <div className="loading-indicator-text">{t("creation.loadingFlyer")}</div>
          ) : isEditMode && loadedFlyerId !== flyerId ? (
            <p role="alert">{t("creation.loadFlyerFailed")}</p>
          ) : (
            <>
              {currentStep === 1 && (isEditMode ? (
                <Step1Background
                  qrData={qrData}
                  errors={errors}
                  handleInputChange={handleInputChange}
                />
              ) : (
                <FlyerContentStep
                  ref={step1Ref}
                  data={qrData}
                  onUpdate={updateQrData}
                  showTags={false}
                  copyLabels={{ header: t("qrGeneration.header"), adContent: t("qrGeneration.adContent") }}
                  promptLabel={t("qrGeneration.imagePrompt")}
                  getValidationErrors={(data) => {
                    const validationErrors = uploadedFile || data.coverPhoto
                      ? {}
                      : getCreativeValidationErrors(data, t);
                    if (!data.header?.trim()) validationErrors.header = t("qrGeneration.headerRequired");
                    if (!data.adContent?.trim()) validationErrors.adContent = t("qrGeneration.adContentRequired");
                    return validationErrors;
                  }}
                  uploadedFile={uploadedFile}
                  onUploadChange={changeUpload}
                  disabled={Boolean(loading)}
                  generationEstimate={{ isExempt: isSuperAdminUser, walletSummary, isWalletLoading }}
                >
                  <div className="content-section">
                    <div className="form-group">
                      <label className="form-label" htmlFor="qr-destination">{t("qrGeneration.destination")}</label>
                      <select
                        id="qr-destination"
                        className="form-select"
                        value={qrData.qrDestination}
                        onChange={(event) => {
                          handleInputChange("qrDestination", event.target.value);
                          setErrors((previous) => ({ ...previous, website: undefined }));
                        }}
                      >
                        <option value="custom">{t("qrGeneration.customDestination")}</option>
                        <option value="jetso" disabled={!jetsoUrl}>{t("qrGeneration.jetsoDestination")}</option>
                      </select>
                    </div>
                    {qrData.qrDestination === "jetso" ? (
                      <p>{qrWebsite}<br />{t("qrGeneration.jetsoRewardHint")}</p>
                    ) : (
                      <QRWebsiteField value={qrData.website} error={errors.website} onChange={handleInputChange} />
                    )}
                  </div>
                </FlyerContentStep>
              ))}

              {!isEditMode && currentStep === 2 && (
                <TargetBudget
                  data={qrData}
                  onUpdate={updateQrData}
                  history={history}
                  isFreeAttempt={isFreeAttempt}
                  onTopUp={openCreditRequest}
                />
              )}

              {!isEditMode && currentStep === 3 && (
                <CouponBuilder data={qrData} onUpdate={updateQrData} multiple={process.env.REACT_APP_ENABLE_MULTI_COUPONS !== "false"} />
              )}
            </>
          )}
        </div>

        {loading && (
          <div className="loading-indicator-overlay">
            <div className="loading-indicator-content">
              <div className="spinner" />
              <span className="loading-indicator-text">{loading}</span>
            </div>
          </div>
        )}

        {isEditMode ? (
        <div className="step-navigation">
          <button
            className="nav-button back-button"
            onClick={handleBack}
            disabled={Boolean(loading) || isFetching}
          >
            <ChevronLeft size={16} />
            {t("creation.back")}
          </button>

            <button
              className="nav-button next-button"
              onClick={handleUpdate}
              disabled={Boolean(loading) || isFetching || loadedFlyerId !== flyerId}
            >
              {loading ? t("creation.updating") : t("creation.saveChanges")}
            </button>
        </div>
        ) : (
          <FlyerCreationActions
            step={currentStep} withCoupons busy={Boolean(loading)}
            onBack={handleBack} onNext={currentStep === 1 ? handleProceedToQRCode : handleNext}
            onPublish={handleCreate} nextLabel={t("qrGeneration.proceedToQr")}
            nextDisabled={Boolean(errors.website) || !qrWebsite}
          />
        )}
      </div>

      {isCreditRequestOpen && (
        <CreditRequestModal onClose={closeCreditRequest} onSuccess={completeCreditRequest} />
      )}
      {!isEditMode && showQRModal && (
        <QRCodeModal
          website={qrWebsite}
          companyIcon={ApiService.getCurrentCompany()?.icon}
          appearance={qrAppearance}
          setAppearance={setQrAppearance}
          handleCloseModal={handleCloseModal}
          handleSaveAndProceed={handleSaveAndProceed}
        />
      )}
    </div>
  );
};

export default QRGeneration;
