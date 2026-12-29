import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { ChevronLeft, Sparkles } from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router";

import FlyerContentStep from "../../../components/Flyer/FlyerContentStep";
import { FlyerCreationActions, FlyerCreationSteps } from "../../../components/Flyer/FlyerCreationNavigation";
import TargetBudget from "../../../components/Flyer/TargetBudget";
import CreditRequestModal from "../../Wallet/CreditRequestModal";
import { validateTargetBudgetStep } from "../../../utils/FlyerValidationUtil";
import CouponBuilder from "../../../components/Flyer/CouponBuilder";
import AttachmentTypeStep from "../../../components/Flyer/AttachmentTypeStep";
import ProductAttachmentBuilder from "../../../components/Flyer/ProductAttachmentBuilder";
import { uploadFlyerCoupons } from "../../../utils/FlyerCouponUpload";
import ApiService from "../../../services/ApiService";
import useFlyerGenerationWallet from "../../../hooks/useFlyerGenerationWallet";
import useFlyerPosting from "../../../hooks/useFlyerPosting";
import { isSuperAdmin } from "../../../utils/AuthUtil";
import {
  normalizeLeafletResolution,
  normalizeTypographyEntries,
} from "../../../utils/LeafletNormalizationUtil";
import { createCreativeDefaults, getFlyerGenerationTokenCost, mergeFlyerContent, withoutCreativeFiles } from "../../../utils/FlyerContentUtil";
import { getProLeafletValidationErrors } from "../../../utils/LeafletValidationUtil";
import { ALL_DISTRICTS } from "../../../utils/DistrictTargeting";
import "../../../components/Flyer/Leaflet/Step1Content.css";
import "./Leaflet.css";

const formatDateTimeLocal = (dateString) => {
  if (!dateString) return "";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const DEFAULT_LEAFLET_DATA = {
  ...createCreativeDefaults("4:5", "2K"),
  companyId: "",
  adType: "",
  backgroundPhoto: null,
  header: "",
  adContent: "",
  scheduledAt: null,
};

const buildLeafletEditPayload = (data) => ({
  header: data.header,
  adContent: data.adContent,
  tags: data.tags,
  scheduledAt: data.scheduledAt || data.targetBudget?.scheduledAt || null,
  targetBudget: {
    district: data.targetBudget?.district ?? data.district ?? "",
    scheduledAt: data.scheduledAt || data.targetBudget?.scheduledAt || null,
  },
});

const LeafletEditForm = ({ data, onUpdate, t }) => {
  const [newTag, setNewTag] = useState("");
  const [districtOptions, setDistrictOptions] = useState([]);
  const [isLoadingDistricts, setIsLoadingDistricts] = useState(true);
  const tags = data.tags || [];
  const district = data.targetBudget?.district ?? data.district ?? "";

  useEffect(() => {
    const fetchDistricts = async () => {
      try {
        const response = await ApiService.getDistricts();
        if (response.success && Array.isArray(response.data)) {
          setDistrictOptions(response.data);
        }
      } catch (error) {
        console.error("Failed to load district options:", error);
      } finally {
        setIsLoadingDistricts(false);
      }
    };

    fetchDistricts();
  }, []);

  const handleAddTag = () => {
    const nextTag = newTag.trim();

    if (!nextTag || tags.includes(nextTag)) {
      return;
    }

    onUpdate({ tags: [...tags, nextTag] });
    setNewTag("");
  };

  return (
    <div className="step1-content">
      <div className="asset-lock-note">{t("creation.assetLocked")}</div>

      <div className="content-section" style={{ marginTop: 0 }}>
        <h3 className="section-title">{t("creation.content")}</h3>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label">{t("leafletStandard.header")}</label>
            <input
              type="text"
              className="form-input"
              placeholder={t("qrGeneration.pleaseEnter")}
              value={data.header || ""}
              onChange={(event) => onUpdate({ header: event.target.value })}
            />
          </div>

          <div className="form-group full-width">
            <label className="form-label">{t("leafletStandard.adContent")}</label>
            <textarea
              className="form-textarea"
              placeholder={t("leafletStandard.adContentPlaceholder")}
              rows={4}
              value={data.adContent || ""}
              onChange={(event) => onUpdate({ adContent: event.target.value })}
            />
          </div>

          <div className="form-group full-width">
            <label className="form-label">{t("queryStep1.tags")}</label>
            <div className="tags-input-container">
              <div className="tag-input-wrapper">
                <input
                  type="text"
                  value={newTag}
                  onChange={(event) => setNewTag(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder={t("queryStep1.tagPlaceholder")}
                  className="tag-input"
                />
                <button
                  type="button"
                  onClick={handleAddTag}
                  className="add-tag-btn"
                  disabled={!newTag.trim()}
                >
                  +
                </button>
              </div>

              {tags.length > 0 && (
                <div className="tags-list">
                  {tags.map((tag) => (
                    <span key={tag} className="tag-item">
                      {tag}
                      <button
                        type="button"
                        onClick={() =>
                          onUpdate({
                            tags: tags.filter((item) => item !== tag),
                          })
                        }
                        className="remove-tag-btn"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="content-section">
        <h3 className="section-title">{t("creation.targetBudget")}</h3>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="targetDistrict">
              {t("targetBudget.district")}
            </label>
            <div className="select-wrapper">
              <select
                id="targetDistrict"
                className="form-select"
                value={district}
                onChange={(event) =>
                  onUpdate({
                    targetBudget: {
                      ...(data.targetBudget || {}),
                      district: event.target.value,
                    },
                  })
                }
                disabled={isLoadingDistricts}
              >
                <option value="">
                  {isLoadingDistricts
                    ? t("targetBudget.loadingData")
                    : t("qrGeneration.pleaseSelect")}
                </option>
                <option value={ALL_DISTRICTS}>{t("targetBudget.allDistricts")}</option>
                {districtOptions.map((districtOption) => (
                  <option key={districtOption} value={districtOption}>
                    {districtOption}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">
              {t("targetBudget.scheduledDateTime")}
            </label>
            <input
              type="datetime-local"
              className="form-input"
              value={formatDateTimeLocal(
                data.scheduledAt && data.createdAt &&
                Date.parse(data.scheduledAt) === Date.parse(data.createdAt)
                  ? null
                  : data.scheduledAt || data.targetBudget?.scheduledAt
              )}
              onChange={(event) => {
                const value = event.target.value;
                const isoValue = value && !Number.isNaN(new Date(value).getTime())
                  ? new Date(value).toISOString()
                  : null;
                onUpdate({
                  scheduledAt: isoValue,
                  targetBudget: {
                    ...(data.targetBudget || {}),
                    scheduledAt: isoValue,
                  },
                });
              }}
              min={formatDateTimeLocal(new Date().toISOString())}
            />
            <div
              style={{
                fontSize: "12px",
                color: "#64748b",
                marginTop: "6px",
              }}
            >
              {t("targetBudget.scheduleReleaseHint")}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const LeafletCreation = () => {
  const { t } = useTranslation();
  const { flyerId } = useParams();
  const isEditMode = Boolean(flyerId);
  const isSuperAdminUser = isSuperAdmin();
  const location = useLocation();
  const [currentStep, setCurrentStep] = useState(1);
  const [attachmentChoice, setAttachmentChoice] = useState(null);
  const [leafletData, setLeafletData] = useState(DEFAULT_LEAFLET_DATA);
  const [loading, setLoading] = useState("");
  const [isFetching, setIsFetching] = useState(isEditMode);
  const [isFreeAttempt, setIsFreeAttempt] = useState(false);
  const [generatedHistory, setGeneratedHistory] = useState([]);
  const [merchantOptions, setMerchantOptions] = useState([]);
  const step1Ref = useRef();
  const navigate = useNavigate();
  const [uploadedFile, setUploadedFile] = useState(() => location.state?.uploadedFile || null);
  const { walletSummary, setWalletSummary, isWalletLoading, updateAfterBilling } =
    useFlyerGenerationWallet(!isEditMode && !isSuperAdminUser);
  const { postFlyer, isCreditRequestOpen, openCreditRequest, closeCreditRequest, completeCreditRequest } =
    useFlyerPosting();

  const tokenCost = getFlyerGenerationTokenCost(leafletData.resolution);
  const freeAttemptsRemaining = Number(walletSummary?.dailyFreeAttemptsRemaining) || 0;
  const canGenerate = isSuperAdminUser || freeAttemptsRemaining > 0 || Number(walletSummary?.balance) >= tokenCost;

  useEffect(() => {
    if (isEditMode) {
      return;
    }

    setUploadedFile(location.state?.uploadedFile || null);
    setLeafletData(DEFAULT_LEAFLET_DATA);
    setGeneratedHistory([]);
    setIsFreeAttempt(false);
    setAttachmentChoice(null);
    closeCreditRequest();
    setCurrentStep(1);
  }, [isEditMode, location.key, location.state, closeCreditRequest]);

  useEffect(() => {
    if (!isEditMode) {
      return;
    }

    const fetchFlyer = async () => {
      try {
        setIsFetching(true);
        const response = await ApiService.getFlyerById(flyerId);

        if (response.success && response.data) {
          if (response.data.type !== "leaflet") {
            navigate("/dashboard", { replace: true });
            return;
          }

          setLeafletData({
            ...DEFAULT_LEAFLET_DATA,
            ...response.data,
            tags: response.data.tags || [],
            typography: normalizeTypographyEntries(response.data.typography),
          });
        }
      } catch (error) {
        console.error("Failed to load leaflet flyer:", error);
      } finally {
        setIsFetching(false);
      }
    };

    fetchFlyer();
  }, [flyerId, isEditMode, navigate]);

  useEffect(() => {
    if (isEditMode || !isSuperAdminUser) {
      return;
    }

    const loadMerchants = async () => {
      try {
        const response = await ApiService.getAdminCompanies();
        setMerchantOptions(response.success ? response.data || [] : []);
      } catch (error) {
        console.error("Failed to load merchant options:", error);
        setMerchantOptions([]);
      }
    };

    loadMerchants();
  }, [isEditMode, isSuperAdminUser]);

  const handleNext = async () => {
    if (currentStep === 1) {
      if (step1Ref.current && !step1Ref.current.validateRequiredFields()) {
        return;
      }

      if (leafletData.coverPhoto) {
        setCurrentStep(2);
        return;
      }

      if (!uploadedFile && !isSuperAdminUser && walletSummary && !canGenerate) {
        toast.error(t("leafletCreation.tokenIndicatorLowBalance"));
        return;
      }

      setLoading(t("leafletCreation.generatingWait"));

      try {
        if (uploadedFile) {
          const { coverPhoto } = await ApiService.uploadFilesFromData({ coverPhoto: uploadedFile });
          if (!coverPhoto || !/^https:\/\//i.test(coverPhoto)) throw new Error(t("flyerContent.imageReadFailed"));
          setLeafletData((previous) => ({ ...previous, coverPhoto }));
          setCurrentStep(2);
          return;
        }
        const isFree = !isSuperAdminUser && freeAttemptsRemaining > 0;
        const selectedMerchant = merchantOptions.find(
          (company) => company.id === leafletData.companyId,
        );
        const response = await ApiService.generateLeaflet(leafletData, {
          company: isSuperAdminUser ? selectedMerchant : null,
        });
        const generatedUrls = Array.isArray(response?.images)
          ? response.images.map((image) => image?.url).filter(Boolean)
          : [];
        const flyerOutputPath = generatedUrls[0] || response?.flyer_output_path;
        const billingResolution = normalizeLeafletResolution(leafletData.resolution);

        if (flyerOutputPath) {
          setIsFreeAttempt(isFree);
          let billingResponse = null;

          if (!isSuperAdminUser) {
            billingResponse = await ApiService.consumeLeafletTokens({
              resolution: billingResolution,
              flyerOutputPath,
            });
          }

          setLeafletData((prev) => ({
            ...prev,
            coverPhoto: flyerOutputPath,
          }));
          setGeneratedHistory((prev) => {
            const mergedUrls = [...generatedUrls, flyerOutputPath, ...prev].filter(Boolean);
            return Array.from(new Set(mergedUrls)).slice(0, 3);
          });
          if (billingResponse?.success && billingResponse?.data) {
            updateAfterBilling(billingResponse.data);
          }
          setCurrentStep(2);
          return;
        }

        toast.error(t("leafletCreation.createFailed"));
      } catch (error) {
        console.error("Error generating leaflet:", error);
        toast.error(error.message || t("leafletCreation.createError"));
      } finally {
        setLoading("");
      }
      return;
    }

    if (currentStep === 2) {
      const validation = validateTargetBudgetStep({
        data: leafletData,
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

  const handleBack = () => {
    if (!isEditMode && currentStep > 1) {
      if (currentStep === 4) {
        setAttachmentChoice(null);
      }
      setCurrentStep(currentStep - 1);
      return;
    }

    navigate(isEditMode ? "/dashboard" : "/flyer");
  };

  const handleCreate = async (mode) => {
    const resolvedMode =
      mode === "coupon" || mode === "product" || mode === "none"
        ? mode
        : mode === false
          ? "none"
          : attachmentChoice || "none";

    const validation = validateTargetBudgetStep({ data: leafletData, t });
    if (!validation.isValid) {
      toast.error(`${t("targetBudget.completeRequiredFields")} ${validation.missingFields.join(", ")}`);
      return;
    }

    let products = [];
    if (resolvedMode === "product") {
      const selected = Array.isArray(leafletData.products) ? leafletData.products[0] : null;
      const quantity = Number(selected?.quantity);
      if (!selected?.sourceProductId) {
        toast.error(t("flyerAttachment.productRequired"));
        return;
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        toast.error(t("flyerAttachment.quantityRequired"));
        return;
      }
      products = [
        {
          sourceProductId: selected.sourceProductId,
          quantity,
          termsConditions: (selected.termsConditions || "").trim(),
        },
      ];
    }

    try {
      setLoading(t("leafletCreation.creatingWait"));

      const uploadedFileUrls = await ApiService.uploadFilesFromData({
        coverPhoto: leafletData.coverPhoto,
      });
      const coupons = resolvedMode === "coupon" ? await uploadFlyerCoupons(leafletData, t) : [];

      const { companyId, ...remainingData } = withoutCreativeFiles(leafletData);

      const finalData = {
        ...remainingData,
        scheduledAt: leafletData.scheduledAt || leafletData.targetBudget?.scheduledAt || null,
        companyId: companyId || undefined,
        tags: Array.isArray(leafletData.tags) ? leafletData.tags : [],
        attachmentType: resolvedMode,
        coupons,
        coupon: coupons[0] || {},
        products,
        coverPhoto: uploadedFileUrls.coverPhoto || leafletData.coverPhoto,
      };

      const response = await postFlyer({
        type: "leaflet",
        companyId: companyId || undefined,
        data: finalData,
      });

      if (!response) return;
      if (response.success) {
        navigate("/flyer", {
          state: {
            success: true,
            message: t("leafletCreation.createdSuccess"),
          },
        });
      } else {
        toast.error(t("leafletCreation.createFailed"));
      }
    } catch (error) {
      console.error("Error creating flyer:", error);
      toast.error(error.message || t("leafletCreation.createError"));
    } finally {
      setLoading("");
    }
  };

  const handleUpdate = async () => {
    try {
      setLoading(t("creation.updating"));

      const response = await ApiService.updateFlyer(
        flyerId,
        buildLeafletEditPayload(leafletData),
      );

      if (response.success) {
        navigate("/dashboard");
      } else {
        toast.error(t("leafletCreation.createFailed"));
      }
    } catch (error) {
      console.error("Error updating leaflet flyer:", error);
      toast.error(t("leafletCreation.createError"));
    } finally {
      setLoading("");
    }
  };

  const updateLeafletData = (data) => {
    setLeafletData((prev) => ({
      ...prev,
      ...data,
    }));
  };

  const changeUpload = (file) => {
    setUploadedFile(file);
    setLeafletData((previous) => ({ ...previous, coverPhoto: null }));
    setGeneratedHistory([]);
    setIsFreeAttempt(false);
  };

  return (
    <div className="flyer-creation">
      <div className="creation-container">
        {!isEditMode && (
          <FlyerCreationSteps
            step={currentStep}
            withAttachmentChoice
            attachmentChoice={attachmentChoice}
          />
        )}

        <div className="step-content">
          {isFetching ? (
            <div className="loading-indicator-text">{t("creation.loadingFlyer")}</div>
          ) : isEditMode ? (
            <LeafletEditForm data={leafletData} onUpdate={updateLeafletData} t={t} />
          ) : (
            <>
              {currentStep === 1 && (
                <>
                  {!uploadedFile && <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      marginBottom: "20px",
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        backgroundColor: "#1e2433",
                        color: "#e2e8f0",
                        border: "1px solid #334155",
                        borderRadius: "999px",
                        padding: "8px 14px",
                        fontWeight: 600,
                      }}
                    >
                      <Sparkles size={16} />
                      {t("creation.pro")}
                    </span>
                  </div>}

                  <FlyerContentStep
                    ref={step1Ref}
                    data={leafletData}
                    onUpdate={(updates) => setLeafletData((previous) => mergeFlyerContent(previous, updates, Boolean(uploadedFile)))}
                    isSuperAdminUser={isSuperAdminUser}
                    merchantOptions={merchantOptions}
                    uploadedFile={uploadedFile}
                    onUploadChange={changeUpload}
                    disabled={Boolean(loading)}
                    generationEstimate={{ isExempt: isSuperAdminUser, walletSummary, isWalletLoading }}
                    getValidationErrors={(values) => {
                      const errors = getProLeafletValidationErrors(values);
                      if (uploadedFile) {
                        delete errors.aspectRatio;
                        delete errors.flyerPrompts;
                      }
                      return errors;
                    }}
                  />

                </>
              )}

              {currentStep === 2 && (
                <TargetBudget
                  data={leafletData}
                  walletSummary={walletSummary}
                  onWalletRefresh={setWalletSummary}
                  onTopUp={openCreditRequest}
                  onUpdate={updateLeafletData}
                  history={generatedHistory}
                  isFreeAttempt={isFreeAttempt}
                  isSuperAdminUser={isSuperAdminUser}
                  merchantOptions={merchantOptions}
                />
              )}

              {currentStep === 3 && (
                <AttachmentTypeStep
                  busy={Boolean(loading)}
                  onSelectCoupon={() => {
                    setAttachmentChoice("coupon");
                    setCurrentStep(4);
                  }}
                  onSelectProduct={() => {
                    setAttachmentChoice("product");
                    setCurrentStep(4);
                  }}
                  onSelectNothing={() => {
                    setAttachmentChoice("none");
                    handleCreate("none");
                  }}
                />
              )}

              {currentStep === 4 && attachmentChoice === "coupon" && (
                <CouponBuilder data={leafletData} onUpdate={updateLeafletData} multiple={process.env.REACT_APP_ENABLE_MULTI_COUPONS !== "false"} />
              )}

              {currentStep === 4 && attachmentChoice === "product" && (
                <ProductAttachmentBuilder
                  data={leafletData}
                  onUpdate={updateLeafletData}
                  isSuperAdminUser={isSuperAdminUser}
                />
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
            disabled={loading || isFetching}
          >
            <ChevronLeft size={16} />
            {t("creation.back")}
          </button>

            <button
              className="nav-button next-button"
              onClick={handleUpdate}
              disabled={loading || isFetching}
            >
              {loading ? t("creation.updating") : t("creation.saveChanges")}
            </button>
        </div>
        ) : (
          <FlyerCreationActions
            step={currentStep}
            withAttachmentChoice
            busy={Boolean(loading) || isFetching}
            onBack={handleBack}
            onNext={handleNext}
            onPublish={() => handleCreate(attachmentChoice || "none")}
            nextDisabled={!uploadedFile && !leafletData.coverPhoto && !isSuperAdminUser && Boolean(walletSummary) && !canGenerate}
          />
        )}

        {isCreditRequestOpen && (
          <CreditRequestModal
            onClose={closeCreditRequest}
            onSuccess={completeCreditRequest}
          />
        )}
      </div>
    </div>
  );
};

export default LeafletCreation;
