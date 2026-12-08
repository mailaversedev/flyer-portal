import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import Step1Background from "../../../components/Flyer/Query/Step1Background";
import Step2Survey from "../../../components/Flyer/Query/Step2Survey";
import TargetBudget from "../../../components/Flyer/TargetBudget";
import { validateTargetBudgetStep } from "../../../utils/FlyerValidationUtil";
import CouponBuilder from "../../../components/Flyer/CouponBuilder";
import { ChevronLeft } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import useFlyerTopUpDraft from "../../../hooks/useFlyerTopUpDraft";
import ApiService from "../../../services/ApiService";
import "./Query.css";

const QueryCreation = ({ topUpDraft, topUpDraftId, topUpPaymentId }) => {
  const { t } = useTranslation();
  const [currentStep, setCurrentStep] = useState(topUpDraft?.currentStep || 1);
  const [queryData, setQueryData] = useState(topUpDraft?.queryData || {
    // Step 1 - Background data
    coverPhoto: null,
    adCategory: "",
    header: "",
    adContent: "",
    tags: [],
    // Step 2 - Questions data
    questions: [
      {
        id: 1,
        type: "select-without-icon",
        question: "",
        answers: [""],
      },
    ],
    // Step 4 - Coupon data
    couponType: "",
    couponFile: null,
    termsConditions: "",
    expiredDate: "",
  });
  const [loading, setLoading] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const [draftId, setDraftId] = useState(topUpDraftId);
  const draft = useMemo(() => ({ queryData, currentStep }), [queryData, currentStep]);
  const finishDraft = useFlyerTopUpDraft(location.pathname, draftId, draft, t);

  const ensureTargetBudgetValid = () => {
    const validation = validateTargetBudgetStep({
      data: queryData,
      t,
    });

    if (!validation.isValid) {
      toast.error(
        `${t("targetBudget.completeRequiredFields")} ${validation.missingFields.join(", ")}`,
      );
      return false;
    }

    return true;
  };

  const handleNext = () => {
    if (currentStep === 3 && !ensureTargetBudgetValid()) {
      return;
    }

    if (currentStep < 4) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    } else {
      navigate("/flyer");
    }
  };

  const handleComplete = async () => {
    try {
      if (currentStep === 3 && !ensureTargetBudgetValid()) {
        return;
      }

      console.log("Creating query flyer...", queryData);
      setLoading(t("queryCreation.creatingWait"));

      const uploadedFileUrls = await ApiService.uploadFilesFromData({
        coverPhoto: queryData.coverPhoto,
        couponFile: queryData.coupon?.couponFile,
        qrCodeImage: queryData.coupon?.qrCodeImage,
        barcodeImage: queryData.coupon?.barcodeImage,
      });

      const finalQueryData = {
        ...queryData,
        scheduledAt:
          queryData.scheduledAt || queryData.targetBudget?.scheduledAt || null,
        coverPhoto: uploadedFileUrls.coverPhoto || queryData.coverPhoto,
        coupon: queryData.coupon
          ? {
              ...queryData.coupon,
              couponFile:
                uploadedFileUrls.couponFile || queryData.coupon.couponFile,
              qrCodeImage:
                uploadedFileUrls.qrCodeImage || queryData.coupon.qrCodeImage,
              barcodeImage:
                uploadedFileUrls.barcodeImage || queryData.coupon.barcodeImage,
            }
          : queryData.coupon,
      };

      // Create the final flyer using the API
      const response = await ApiService.createFlyer({
        type: "query",
        data: finalQueryData,
        targetBudget: finalQueryData.targetBudget || {},
      });

      if (response.success) {
        try {
          await finishDraft();
        } catch (error) {
          console.error("Could not clear the completed flyer draft:", error);
          toast.error(t("kpayPayment.draftCleanupError"));
        }
        console.log("Query flyer created successfully:", response);
        // Navigate to a success page or back to flyer list
        navigate("/flyer", {
          state: {
            success: true,
            message: t("queryCreation.createdSuccess"),
          },
        });
      } else {
        console.error("Failed to create flyer:", response.message);
        toast.error(t("queryCreation.createFailed"));
      }
    } catch (error) {
      console.error("Error creating flyer:", error);
      toast.error(t("queryCreation.createError"));
    } finally {
      setLoading("");
    }
  };

  const updateQueryData = (data) => {
    setQueryData((prev) => ({
      ...prev,
      ...data,
    }));
  };

  return (
    <div className="query-creation">
      <div className="query-container">
        <div className="step-header">
          <div className="step-indicators">
            <div
              className={`step-indicator ${currentStep >= 1 ? "active" : ""}`}
            >
              <span className="step-number">1</span>
              <span className="step-label">{t("creation.background")}</span>
            </div>
            <div
              className={`step-connector ${currentStep >= 2 ? "active" : ""}`}
            ></div>
            <div
              className={`step-indicator ${currentStep >= 2 ? "active" : ""}`}
            >
              <span className="step-number">2</span>
              <span className="step-label">{t("creation.surveyQuestions")}</span>
            </div>
            <div
              className={`step-connector ${currentStep >= 3 ? "active" : ""}`}
            ></div>
            <div
              className={`step-indicator ${currentStep >= 3 ? "active" : ""}`}
            >
              <span className="step-number">3</span>
              <span className="step-label">{t("creation.targetBudget")}</span>
            </div>
            <div
              className={`step-connector ${currentStep >= 4 ? "active" : ""}`}
            ></div>
            <div
              className={`step-indicator ${currentStep >= 4 ? "active" : ""}`}
            >
              <span className="step-number">4</span>
              <span className="step-label">{t("creation.createCoupon")}</span>
            </div>
          </div>
        </div>

        <div className="step-content">
          {currentStep === 1 && (
            <Step1Background data={queryData} onUpdate={updateQueryData} />
          )}
          {currentStep === 2 && (
            <Step2Survey data={queryData} onUpdate={updateQueryData} />
          )}
          {currentStep === 3 && (
            <TargetBudget data={queryData} onUpdate={updateQueryData}
              topUpDraft={draft} topUpDraftId={draftId} onTopUpDraftSaved={setDraftId} topUpPaymentId={topUpPaymentId} />
          )}
          {currentStep === 4 && (
            <CouponBuilder data={queryData} onUpdate={updateQueryData} />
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

        <div className="step-navigation">
          <button
            className="nav-button back-button"
            onClick={handleBack}
            disabled={loading}
          >
            <ChevronLeft size={16} />
            {t("creation.back")}
          </button>

          {currentStep < 3 && (
            <button
              className="nav-button next-button"
              onClick={handleNext}
              disabled={loading}
            >
              {currentStep === 1
                ? t("queryCreation.nextSurvey")
                : t("queryCreation.nextTarget")}
            </button>
          )}

          {currentStep === 3 && (
            <div style={{ display: "flex", gap: "10px" }}>
              <button
                className="nav-button"
                onClick={handleComplete}
                disabled={loading}
                style={{
                  backgroundColor: "transparent",
                  border: "1px solid #3b82f6",
                  color: "#3b82f6",
                }}
              >
                {t("creation.noCoupon")}
              </button>
              <button
                className="nav-button next-button"
                onClick={handleNext}
                disabled={loading}
              >
                {t("creation.proceedToCoupon")}
              </button>
            </div>
          )}

          {currentStep === 4 && (
            <button
              className="nav-button complete-button"
              onClick={handleComplete}
              disabled={loading}
            >
              {t("creation.create")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default QueryCreation;
