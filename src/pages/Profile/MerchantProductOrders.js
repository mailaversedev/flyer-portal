import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ApiService from "../../services/ApiService";
import ProfileNavigation from "./ProfileNavigation";
import "./Profile.css";

const MerchantProductOrders = () => {
  const { t } = useTranslation();
  const [orders, setOrders] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState("");

  const loadOrders = useCallback(
    async (query = "") => {
      setLoading(true);
      setError("");
      try {
        const response = await ApiService.getMerchantProductOrders(query);
        if (!response.success || !Array.isArray(response.data)) {
          throw new Error(response.message || t("profilePage.ordersLoadFailed"));
        }
        setOrders(response.data);
        setHasLoaded(true);
      } catch (err) {
        setError(err.message || t("profilePage.ordersLoadFailed"));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    loadOrders("");
  }, [loadOrders]);

  const handleSearch = (event) => {
    event.preventDefault();
    loadOrders(search.trim());
  };

  return (
    <div className="profile-container">
      <ProfileNavigation />
      <section className="profile-card product-management-card">
        <div className="profile-header">
          <div>
            <h2>{t("profilePage.ordersTitle")}</h2>
            <p className="form-hint">{t("profilePage.ordersHint")}</p>
          </div>
        </div>

        <form onSubmit={handleSearch} style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <input
            type="text"
            className="form-input"
            placeholder={t("profilePage.ordersSearchPlaceholder")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            style={{ flex: 1 }}
          />
          <button className="product-refresh-button" type="submit" disabled={loading}>
            {t("profilePage.ordersSearch")}
          </button>
        </form>

        {error && (
          <p className="product-list-error" role="alert">
            {error}
          </p>
        )}
        {loading && <p className="form-hint">{t("common.loading")}</p>}
        {hasLoaded && !loading && orders.length === 0 && (
          <p className="form-hint">{t("profilePage.ordersEmpty")}</p>
        )}

        <div className="merchant-product-list">
          {orders.map((order) => (
            <div className="merchant-product-row" key={order.orderId}>
              {order.productImage && <img src={order.productImage} alt="" />}
              <div className="merchant-product-summary">
                <strong>
                  <code>{order.redemptionCode}</code> — {order.productName}
                </strong>
                <span>
                  {order.currency} {Number(order.amount).toFixed(2)} · {order.flyerHeader}
                </span>
                {order.paidAt && (
                  <small>{new Date(order.paidAt).toLocaleString()}</small>
                )}
              </div>
              <span className="merchant-product-status is-active">{order.status}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default MerchantProductOrders;
