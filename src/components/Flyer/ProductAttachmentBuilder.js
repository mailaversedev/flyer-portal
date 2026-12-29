import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import ApiService from "../../services/ApiService";
import "./AttachmentTypeStep.css";

const ProductAttachmentBuilder = ({ data, onUpdate, isSuperAdminUser = false }) => {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const targetCompanyId = isSuperAdminUser ? `${data.companyId || ""}`.trim() : "";

  const currentAttachment =
    Array.isArray(data.products) && data.products.length > 0
      ? data.products[0]
      : { sourceProductId: "", quantity: "", termsConditions: "" };

  useEffect(() => {
    let active = true;
    const loadAllProducts = async () => {
      if (isSuperAdminUser && !targetCompanyId) {
        setCatalog([]);
        setError(t("flyerAttachment.selectMerchantFirst"));
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const items = [];
        let cursor = null;
        for (let page = 0; page < 10; page += 1) {
          const response = await ApiService.getMerchantProducts(
            cursor,
            isSuperAdminUser ? targetCompanyId : null,
          );
          if (!response.success || !Array.isArray(response.data)) {
            throw new Error(response.message || t("profilePage.productsLoadFailed"));
          }
          items.push(...response.data);
          cursor = response.pagination?.nextCursor || null;
          if (!cursor) break;
        }
        if (active) {
          setCatalog(
            items.filter(
              (item) =>
                item.active === true &&
                `${item.currency || ""}`.toUpperCase() === "HKD",
            ),
          );
        }
      } catch (err) {
        if (active) setError(err.message || t("profilePage.productsLoadFailed"));
      } finally {
        if (active) setLoading(false);
      }
    };

    loadAllProducts();
    return () => {
      active = false;
    };
  }, [t, isSuperAdminUser, targetCompanyId]);

  const updateAttachment = (patch) => {
    const next = { ...currentAttachment, ...patch };
    onUpdate({
      products: [next],
    });
  };

  const selectedProduct =
    catalog.find((item) => item.id === currentAttachment.sourceProductId) || null;
  const previewQty = Number(currentAttachment.quantity);
  const hasValidQty = Number.isInteger(previewQty) && previewQty >= 1;
  const effectivePrice = selectedProduct
    ? selectedProduct.discountedPrice || selectedProduct.price
    : "";

  return (
    <div className="product-attachment-builder">
      <div className="attachment-type-header">
        <h3>{t("flyerAttachment.productBuilderTitle")}</h3>
        <p>{t("flyerAttachment.productBuilderHint")}</p>
      </div>

      {loading && <p className="form-hint">{t("common.loading")}</p>}
      {error && (
        <p className="product-list-error" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && catalog.length === 0 && (
        <div className="form-hint">
          <p>{t("flyerAttachment.noEligibleProducts")}</p>
          <Link to="/profile/products/new">{t("profilePage.productCreate")}</Link>
        </div>
      )}

      {!loading && !error && catalog.length > 0 && (
        <div className="product-builder-layout">
          {/* Left Side - Selection & Fields */}
          <div className="product-builder-form">
            <div
              className="product-attachment-list"
              role="radiogroup"
              aria-label={t("flyerAttachment.selectProduct")}
            >
              {catalog.map((product) => {
                const selected = currentAttachment.sourceProductId === product.id;
                return (
                  <button
                    key={product.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`product-attachment-option ${selected ? "is-selected" : ""}`}
                    onClick={() => updateAttachment({ sourceProductId: product.id })}
                  >
                    {product.image && <img src={product.image} alt="" />}
                    <div className="product-attachment-option-info">
                      <strong>{product.name}</strong>
                      <div className="product-attachment-price">
                        {product.discountedPrice ? (
                          <>
                            <del>
                              {product.currency} {product.price}
                            </del>
                            <strong>
                              {product.currency} {product.discountedPrice}
                            </strong>
                          </>
                        ) : (
                          <span>
                            {product.currency} {product.price}
                          </span>
                        )}
                      </div>
                      {product.description && <small>{product.description}</small>}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="product-attachment-fields">
              <div className="form-group">
                <label htmlFor="flyerProductQuantity">
                  {t("flyerAttachment.quantityLabel")}
                </label>
                <input
                  id="flyerProductQuantity"
                  className="form-input"
                  type="number"
                  min="1"
                  step="1"
                  required
                  placeholder={t("flyerAttachment.quantityPlaceholder")}
                  value={currentAttachment.quantity ?? ""}
                  onChange={(event) =>
                    updateAttachment({ quantity: event.target.value })
                  }
                />
              </div>

              <div className="form-group">
                <label htmlFor="flyerProductTerms">
                  {t("flyerAttachment.termsLabel")}
                </label>
                <textarea
                  id="flyerProductTerms"
                  className="form-textarea"
                  rows={4}
                  maxLength={2000}
                  placeholder={t("flyerAttachment.termsPlaceholder")}
                  value={currentAttachment.termsConditions || ""}
                  onChange={(event) =>
                    updateAttachment({ termsConditions: event.target.value })
                  }
                />
              </div>
            </div>
          </div>

          {/* Right Side - Mobile App Preview */}
          <aside className="product-mobile-preview-panel" aria-label={t("flyerAttachment.previewTitle")}>
            <div className="product-mobile-preview-header">
              <h4>{t("flyerAttachment.previewTitle")}</h4>
              <span>{t("couponBuilder.mobileView")}</span>
            </div>

            {!selectedProduct ? (
              <div className="product-mobile-preview-empty">
                {t("flyerAttachment.previewEmpty")}
              </div>
            ) : (
              <div className="product-mobile-preview-shell">
                <div className="product-mobile-card">
                  {selectedProduct.image && (
                    <div className="product-mobile-hero">
                      <img
                        src={selectedProduct.image}
                        alt={selectedProduct.name}
                      />
                    </div>
                  )}
                  <div className="product-mobile-body">
                    <div className="product-mobile-name">{selectedProduct.name}</div>
                    <div className="product-mobile-prices">
                      {selectedProduct.discountedPrice &&
                        selectedProduct.discountedPrice !== selectedProduct.price && (
                          <del>
                            {selectedProduct.currency} {selectedProduct.price}
                          </del>
                        )}
                      <strong>
                        {selectedProduct.currency} {effectivePrice}
                      </strong>
                    </div>
                    {selectedProduct.description && (
                      <p className="product-mobile-desc">{selectedProduct.description}</p>
                    )}

                    <div className="product-mobile-quota">
                      <div className="product-mobile-quota-row">
                        <span>
                          {hasValidQty
                            ? t("flyerAttachment.previewRemaining", {
                                remaining: previewQty,
                                total: previewQty,
                              })
                            : t("flyerAttachment.previewRemainingEmpty")}
                        </span>
                        <span className="product-mobile-limit">
                          {t("flyerAttachment.previewLimitOne")}
                        </span>
                      </div>
                      <div className="product-mobile-progress">
                        <div className="product-mobile-progress-bar" style={{ width: hasValidQty ? "100%" : "0%" }} />
                      </div>
                    </div>

                    {currentAttachment.termsConditions?.trim() && (
                      <div className="product-mobile-terms">
                        <div className="product-mobile-terms-label">
                          {t("flyerAttachment.previewTerms")}
                        </div>
                        <p>{currentAttachment.termsConditions.trim()}</p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="product-mobile-cta">
                  {t("flyerAttachment.previewBuyNow", {
                    currency: selectedProduct.currency,
                    price: effectivePrice,
                  })}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};

export default ProductAttachmentBuilder;
