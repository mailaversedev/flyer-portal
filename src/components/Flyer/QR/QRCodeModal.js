import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { embedQrLogo, renderFlyerQr } from "./flyerQrImage";
import "./QRCodeModal.css";

const DOT_STYLES = ["square", "dots", "rounded", "extra-rounded", "classy", "classy-rounded"];
const CORNER_STYLES = ["square", "dot", "extra-rounded"];
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_LOGO_BYTES = 5 * 1024 * 1024;

const QRCodeModal = ({
  website, companyIcon, appearance, setAppearance, handleCloseModal, handleSaveAndProceed,
}) => {
  const { t } = useTranslation();
  const [logo, setLogo] = useState(null);
  const [preview, setPreview] = useState(null);
  const [invalidFile, setInvalidFile] = useState(false);
  const logoSource = appearance.imageMode === "custom" ? appearance.imageFile :
    appearance.imageMode === "company" ? companyIcon : null;
  const logoReady = !logoSource || logo?.source === logoSource;
  const image = logoSource && logoReady ? logo.image : undefined;

  useEffect(() => {
    if (!logoSource) return undefined;
    let active = true;
    embedQrLogo(logoSource).then(
      (image) => { if (active) setLogo({ source: logoSource, image }); },
      () => { if (active) setLogo({ source: logoSource, failed: true }); },
    );
    return () => { active = false; };
  }, [logoSource]);

  useEffect(() => {
    if (!logoReady) return undefined;
    let active = true;
    let url;
    const showPreview = async () => {
      try {
        const png = await renderFlyerQr(website, appearance, image);
        if (!active) return;
        url = URL.createObjectURL(png);
        setPreview({ website, appearance, image, url });
      } catch {
        if (active) setPreview({ website, appearance, image, failed: true });
      }
    };
    showPreview();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [website, appearance, logoReady, image]);

  const currentPreview = logoReady && preview?.website === website &&
    preview.appearance === appearance && preview.image === image ? preview : null;
  const update = (changes) => setAppearance((current) => ({ ...current, ...changes }));

  const handleFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const invalid = !LOGO_TYPES.includes(file.type) || file.size > MAX_LOGO_BYTES;
    setInvalidFile(invalid);
    if (!invalid) update({ imageMode: "custom", imageFile: file });
  };

  return (
    <div className="flyer-qr-overlay" onClick={handleCloseModal}>
      <div
        className="flyer-qr-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="flyer-qr-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === "Escape") handleCloseModal(); }}
      >
        <div className="flyer-qr-header">
          <h3 id="flyer-qr-title">{t("qrGeneration.qrCode")}</h3>
          <button type="button" className="flyer-qr-close" aria-label={t("qrGeneration.closePreview")} onClick={handleCloseModal}>
            <X size={20} />
          </button>
        </div>

        <div className="flyer-qr-body">
          <div className="flyer-qr-preview">
            {currentPreview?.failed ? (
              <p role="alert">{t("qrGeneration.previewFailed")}</p>
            ) : currentPreview?.url ? (
              <>
                <img src={currentPreview.url} alt={t("qrGeneration.previewAlt")} />
                <a className="nav-button back-button" href={currentPreview.url} download="flyer-qr-code.png">
                  {t("qrGeneration.downloadPng")}
                </a>
              </>
            ) : <p role="status">{t("qrGeneration.generatingQr")}</p>}
            <p>{t("qrGeneration.qrPrintMessage")}</p>
          </div>

          <div className="flyer-qr-controls">
            {["topTitle", "bottomTitle"].map((field) => (
              <label key={field}>
                {t(`qrGeneration.${field}`)}
                <input maxLength={48} value={appearance[field]} onChange={(event) => update({ [field]: event.target.value })} />
              </label>
            ))}
            <label>
              {t("qrGeneration.qrColor")}
              <input type="color" value={appearance.color} onChange={(event) => update({ color: event.target.value })} />
            </label>
            {[["dots", DOT_STYLES], ["corners", CORNER_STYLES]].map(([field, styles]) => (
              <label key={field}>
                {t(`qrGeneration.${field}Style`)}
                <select value={appearance[field]} onChange={(event) => update({ [field]: event.target.value })}>
                  {styles.map((style) => <option key={style} value={style}>{t(`qrGeneration.styles.${style}`)}</option>)}
                </select>
              </label>
            ))}
            <label>
              {t("qrGeneration.centerImage")}
              <select value={appearance.imageMode} onChange={(event) => {
                setInvalidFile(false);
                update({ imageMode: event.target.value });
              }}>
                <option value="company">{t("qrGeneration.companyIcon")}</option>
                <option value="none">{t("qrGeneration.noImage")}</option>
                {appearance.imageFile && <option value="custom">{appearance.imageFile.name}</option>}
              </select>
            </label>
            <label>
              {t("qrGeneration.uploadCenterImage")}
              <input type="file" accept={LOGO_TYPES.join(",")} onChange={handleFile} />
            </label>
            {invalidFile && <p role="alert">{t("qrGeneration.invalidCenterImage")}</p>}
            {logoSource && logoReady && logo?.failed && <p role="alert">{t("qrGeneration.centerImageFailed")}</p>}
          </div>
        </div>

        <div className="flyer-qr-actions">
          <button type="button" className="nav-button back-button" onClick={handleCloseModal}>{t("qrGeneration.cancel")}</button>
          <button type="button" className="nav-button next-button" onClick={handleSaveAndProceed}>{t("qrGeneration.saveProceed")}</button>
        </div>
      </div>
    </div>
  );
};

export default QRCodeModal;
