import React, { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import FlyerContentStep from "../../../components/Flyer/FlyerContentStep";
import { FlyerCreationActions, FlyerCreationSteps } from "../../../components/Flyer/FlyerCreationNavigation";
import Step2Survey, { isSurveyQuestionValid } from "../../../components/Flyer/Query/Step2Survey";
import TargetBudget from "../../../components/Flyer/TargetBudget";
import { validateTargetBudgetStep } from "../../../utils/FlyerValidationUtil";
import { createCreativeDefaults, mergeFlyerContent, withoutCreativeFiles } from "../../../utils/FlyerContentUtil";
import { generateFlyerCover } from "../../../utils/FlyerCoverGeneration";
import { getProLeafletValidationErrors } from "../../../utils/LeafletValidationUtil";
import { isSuperAdmin } from "../../../utils/AuthUtil";
import useFlyerGenerationWallet from "../../../hooks/useFlyerGenerationWallet";
import useFlyerPosting from "../../../hooks/useFlyerPosting";
import CreditRequestModal from "../../Wallet/CreditRequestModal";
import ApiService from "../../../services/ApiService";
import "./Leaflet.css";

const initialData = {
  ...createCreativeDefaults("4:5", "2K"),
  coverPhoto: null,
  adCategory: "",
  header: "",
  adContent: "",
  questions: [{ id: 1, type: "", question: "", answers: [""] }],
};

const adCategories = [
  "Electronics", "Fashion", "Home & Garden", "Sports & Outdoors", "Books & Media",
  "Automotive", "Health & Beauty", "Food & Beverage", "Travel & Tourism",
  "Services", "Real Estate", "Education", "Technology", "Entertainment",
];

const QueryCreation = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const step1Ref = useRef(null);
  const [step, setStep] = useState(1);
  const [data, setData] = useState(initialData);
  const [uploadedFile, setUploadedFile] = useState(() => location.state?.uploadedFile || null);
  const [loading, setLoading] = useState("");
  const [freeAttempt, setFreeAttempt] = useState(false);
  const isSuperAdminUser = isSuperAdmin();
  const { walletSummary, isWalletLoading, updateAfterBilling } =
    useFlyerGenerationWallet(!isSuperAdminUser && !uploadedFile);
  const { postFlyer, isCreditRequestOpen, openCreditRequest, closeCreditRequest, completeCreditRequest } =
    useFlyerPosting();

  const updateData = (updates) =>
    setData((previous) => mergeFlyerContent(previous, updates, Boolean(uploadedFile)));

  const changeUpload = (file) => {
    setUploadedFile(file);
    updateData({ coverPhoto: null });
    setFreeAttempt(false);
  };

  const prepareImage = async () => {
    if (loading || !step1Ref.current?.validateRequiredFields()) return;
    if (!data.questions.length || !data.questions.every(isSurveyQuestionValid)) {
      toast.error(t("flyerContent.invalidSurveyQuestions"));
      return;
    }
    if (data.coverPhoto) {
      setStep(2);
      return;
    }

    setLoading(t(uploadedFile ? "qrGeneration.preparingImage" : "leafletCreation.generatingWait"));
    try {
      let coverPhoto;
      if (uploadedFile) {
        ({ coverPhoto } = await ApiService.uploadFilesFromData({ coverPhoto: uploadedFile }));
        if (!coverPhoto || !/^https:\/\//i.test(coverPhoto)) throw new Error(t("flyerContent.imageReadFailed"));
      } else {
        const generated = await generateFlyerCover(data, { isSuperAdminUser, t });
        updateAfterBilling(generated.billingData);
        coverPhoto = generated.coverPhoto;
        setFreeAttempt(generated.freeAttempt);
      }
      updateData({ coverPhoto });
      setStep(2);
    } catch (error) {
      toast.error(error.message || t("qrGeneration.imageFailed"));
    } finally {
      setLoading("");
    }
  };

  const publish = async () => {
    if (loading) return;
    const validation = validateTargetBudgetStep({ data, t });
    if (!validation.isValid) {
      toast.error(`${t("targetBudget.completeRequiredFields")} ${validation.missingFields.join(", ")}`);
      return;
    }

    setLoading(t("queryCreation.creatingWait"));
    try {
      const response = await postFlyer({
        type: "query",
        data: {
          ...withoutCreativeFiles(data),
          scheduledAt: data.scheduledAt || data.targetBudget?.scheduledAt || null,
        },
        targetBudget: data.targetBudget || {},
      });
      if (!response) return;
      if (!response.success) throw new Error(response.message || t("queryCreation.createFailed"));
      navigate("/flyer", { state: { success: true, message: t("queryCreation.createdSuccess") } });
    } catch (error) {
      toast.error(error.message || t("queryCreation.createError"));
    } finally {
      setLoading("");
    }
  };

  return (
    <div className="flyer-creation">
      <div className="creation-container">
        <FlyerCreationSteps step={step} />
        <div className="step-content">
          {step === 1 ? (
            <>
            <FlyerContentStep
              ref={step1Ref}
              data={data}
              onUpdate={updateData}
              uploadedFile={uploadedFile}
              onUploadChange={changeUpload}
              disabled={Boolean(loading)}
              getValidationErrors={(values) => {
                const errors = getProLeafletValidationErrors(values);
                if (uploadedFile) {
                  delete errors.aspectRatio;
                  delete errors.flyerPrompts;
                }
                return errors;
              }}
              generationEstimate={{ isExempt: isSuperAdminUser, walletSummary, isWalletLoading }}
            />
              <section className="flyer-survey-section">
                <h3 className="section-title">{t("creation.surveyQuestions")}</h3>
                <div className="form-group">
                  <label className="form-label" htmlFor="survey-ad-category">{t("queryStep1.adCategory")}</label>
                  <select id="survey-ad-category" className="form-select" value={data.adCategory} onChange={(event) => updateData({ adCategory: event.target.value })}>
                    <option value="">{t("queryStep1.selectCategory")}</option>
                    {adCategories.map((category) => <option key={category}>{category}</option>)}
                  </select>
                </div>
                <Step2Survey data={data} onUpdate={updateData} />
              </section>
            </>
          ) : (
            <TargetBudget
              data={data}
              onUpdate={updateData}
              isFreeAttempt={freeAttempt}
              onTopUp={openCreditRequest}
            />
          )}
        </div>
        {loading && (
          <div className="loading-indicator-overlay">
            <div className="loading-indicator-content" role="status">
              <div className="spinner" />
              <span className="loading-indicator-text">{loading}</span>
            </div>
          </div>
        )}
        <FlyerCreationActions
          step={step} busy={Boolean(loading)}
          onBack={() => step === 2 ? setStep(1) : navigate("/flyer")}
          onNext={prepareImage} onPublish={publish}
        />
      </div>
      {isCreditRequestOpen && <CreditRequestModal onClose={closeCreditRequest} onSuccess={completeCreditRequest} />}
    </div>
  );
};

export default QueryCreation;
