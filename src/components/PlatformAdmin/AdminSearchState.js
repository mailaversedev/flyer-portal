import React from "react";
import { useTranslation } from "react-i18next";

export default function AdminSearchState({ search }) {
  const { t } = useTranslation();
  if (!search.active) return null;
  return (
    <div className="platform-admin-infinite-state" aria-live="polite">
      {search.loading && t("adminPage.loading")}
      {search.error && (
        <span role="alert">
          {t("adminPage.searchError")}{" "}
          <button type="button" onClick={search.retry}>{t("adminPage.searchRetry")}</button>
        </span>
      )}
      {!search.loading && !search.error && search.data.length === 0 && t("adminPage.searchEmpty")}
      {!search.loading && !search.error && search.cursor && (
        <button type="button" onClick={search.loadMore}>{t("adminPage.loadMore")}</button>
      )}
    </div>
  );
}
