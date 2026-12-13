import React, { forwardRef, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import Step1ContentPro from "./Leaflet/Step1ContentPro";
import "./FlyerContentStep.css";

const FlyerContentStep = forwardRef(({
  data, children, uploadedFile, onUploadChange, disabled = false,
  generationHint, ...editorProps
}, ref) => {
  const { t } = useTranslation();
  const inputRef = useRef(null);
  const [preview, setPreview] = useState("");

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
    <div className="flyer-content-step">
      <div className="flyer-content-form">
        {(onUploadChange || uploadedFile) && (
          <div className="flyer-content-actions">
            {onUploadChange && <>
              <input
                ref={inputRef} type="file" accept="image/*" hidden onChange={selectFile}
                aria-label={t(uploadedFile ? "flyerContent.replaceImage" : "flyerPage.leafletSecondary")}
              />
              {uploadedFile && (
                <button type="button" className="nav-button back-button" disabled={disabled} onClick={() => onUploadChange(null)}>
                  {t("flyerPage.leafletPrimary")}
                </button>
              )}
              <button type="button" className="nav-button back-button" disabled={disabled} onClick={() => inputRef.current.click()}>
                {t(uploadedFile ? "flyerContent.replaceImage" : "flyerPage.leafletSecondary")}
              </button>
            </>}
            {uploadedFile && <span className="flyer-content-hint">{uploadedFile.name}</span>}
          </div>
        )}
        {uploadedFile && preview && <img className="flyer-upload-preview" src={preview} alt={t("flyerContent.preview")} />}
        <Step1ContentPro
          {...editorProps}
          ref={ref}
          data={data}
          showGenerationControls={!uploadedFile}
        />
        {generationHint && !uploadedFile && <p className="flyer-content-hint">{generationHint}</p>}
        {children}
      </div>
    </div>
  );
});

export default FlyerContentStep;
