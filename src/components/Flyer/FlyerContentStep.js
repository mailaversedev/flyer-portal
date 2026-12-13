import React, { forwardRef, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import Step1ContentPro from "./Leaflet/Step1ContentPro";
import FlyerGenerationEstimate from "./FlyerGenerationEstimate";
import "./FlyerContentStep.css";

const FlyerContentStep = forwardRef(({
  data, children, uploadedFile, onUploadChange, disabled = false,
  generationEstimate, ...editorProps
}, ref) => {
  const { t } = useTranslation();
  const inputRef = useRef(null);
  const [preview, setPreview] = useState("");
  const hasImage = Boolean(uploadedFile || data.coverPhoto);
  const previewSource = uploadedFile ? preview || data.coverPhoto : data.coverPhoto;

  useEffect(() => {
    if (!uploadedFile || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(uploadedFile);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [uploadedFile]);

  const selectFile = (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error(t("flyerContent.invalidImage"));
      return;
    }
    onUploadChange(file);
  };

  return (
    <>
      <div className={`flyer-content-step${hasImage ? " flyer-content-with-preview" : ""}`}>
        <div className="flyer-content-form">
          {onUploadChange && !hasImage && (
            <div className="flyer-content-actions">
              <input
                ref={inputRef} type="file" accept="image/*" hidden onChange={selectFile}
                aria-label={t("flyerPage.leafletSecondary")}
              />
              <button type="button" className="nav-button back-button" disabled={disabled} onClick={() => inputRef.current.click()}>
                {t("flyerPage.leafletSecondary")}
              </button>
            </div>
          )}
          <Step1ContentPro
            {...editorProps}
            ref={ref}
            data={data}
            showGenerationControls={!uploadedFile}
          />
          {children}
        </div>
        {hasImage && (
          <aside className="flyer-content-preview" aria-label={t("flyerContent.preview")}>
            {previewSource && <img className="flyer-cover-image" src={previewSource} alt={t("flyerContent.preview")} />}
            {uploadedFile && <p className="flyer-content-hint">{uploadedFile.name}</p>}
          </aside>
        )}
      </div>
      {generationEstimate && !uploadedFile && (
        <FlyerGenerationEstimate {...generationEstimate} resolution={data.resolution} />
      )}
    </>
  );
});

export default FlyerContentStep;
