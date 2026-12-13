import React from "react";

import { formatDate, formatHkd } from "./index";

const getGoogleReviewUrl = (value) => {
  if (typeof value !== "string" || value.length > 2048) return "";
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash
    )
      return "";
    if (
      url.hostname === "g.page" &&
      /^\/r\/[A-Za-z0-9_-]+\/review\/?$/.test(url.pathname)
    ) {
      return url.href;
    }
    if (
      url.hostname === "search.google.com" &&
      url.pathname === "/local/writereview" &&
      /^[A-Za-z0-9_-]{10,256}$/.test(url.searchParams.get("placeid") || "")
    ) {
      return url.href;
    }
  } catch (_error) {
    return "";
  }
  return "";
};

const getGoogleMapsUrl = (company) => {
  if (!/^[A-Za-z0-9_-]{10,256}$/.test(company.googlePlaceId || "")) return "";
  const query = [company.companyDisplayName || company.name, company.address]
    .filter(Boolean)
    .join(" ");
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", query || company.googlePlaceId);
  url.searchParams.set("query_place_id", company.googlePlaceId);
  return url.href;
};

export const PlatformAdminCompaniesTable = ({
  companies,
  managingCompanyId,
  onManageCompany,
  onVerifyGoogleLinks,
  t,
}) => (
  <div className="platform-admin-company-panel">
    <table className="campaigns-table">
      <thead>
        <tr>
          <th>{t("adminPage.companyDisplayName")}</th>
          <th>{t("adminPage.status")}</th>
          <th>{t("adminPage.industry")}</th>
          <th>{t("adminPage.contact")}</th>
          <th>{t("adminPage.googleLinks")}</th>
          <th>{t("adminPage.companyTokens")}</th>
          <th>{t("adminPage.companyWalletCredit")}</th>
          <th>{t("adminPage.createdAt")}</th>
          <th>{t("adminPage.walletUpdatedAt")}</th>
          <th>{t("adminPage.actions")}</th>
        </tr>
      </thead>
      <tbody>
        {companies.map((company) => (
          <tr key={company.id} className="campaign-row-disabled">
            <td className="platform-admin-text-cell">
              {company.companyDisplayName || "-"}
            </td>
            <td>
              <span
                className={`status ${company.isActive ? "live" : "completed"}`}
              >
                {company.isActive
                  ? t("adminPage.active")
                  : t("adminPage.inactive")}
              </span>
            </td>
            <td>{company.nature || "-"}</td>
            <td>{company.contact || "-"}</td>
            <td>
              <span>
                {company.googlePlaceId || company.googleReviewUrl
                  ? company.googleLinksVerified
                    ? t("adminPage.googleLinksVerifiedStatus")
                    : t("adminPage.googleLinksPending")
                  : t("adminPage.googleLinksMissing")}
              </span>
              {company.address && <small>{company.address}</small>}
              {getGoogleMapsUrl(company) && (
                <a
                  href={getGoogleMapsUrl(company)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("adminPage.googleMapsPreview")}
                </a>
              )}
              {getGoogleReviewUrl(company.googleReviewUrl) && (
                <a
                  href={getGoogleReviewUrl(company.googleReviewUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("adminPage.googleReviewPreview")}
                </a>
              )}
              {(company.googlePlaceId || company.googleReviewUrl) && (
                <button
                  type="button"
                  className="platform-admin-manage-button"
                  onClick={() =>
                    onVerifyGoogleLinks(company, !company.googleLinksVerified)
                  }
                  disabled={managingCompanyId === company.id}
                >
                  {managingCompanyId === company.id
                    ? t("adminPage.managingGoogleLinks")
                    : t(
                        company.googleLinksVerified
                          ? "adminPage.revokeGoogleLinks"
                          : "adminPage.verifyGoogleLinks",
                      )}
                </button>
              )}
            </td>
            <td>{company.walletBalance ?? 0}</td>
            <td>{formatHkd(company.walletCreditBalanceHkd)}</td>
            <td>{formatDate(company.createdAt)}</td>
            <td>{formatDate(company.walletUpdatedAt)}</td>
            <td>
              <button
                type="button"
                className="platform-admin-manage-button"
                onClick={() => onManageCompany(company)}
                disabled={managingCompanyId === company.id}
              >
                {managingCompanyId === company.id
                  ? t("adminPage.managingWallet")
                  : t("adminPage.manageWalletButton")}
              </button>
            </td>
          </tr>
        ))}
        {companies.length === 0 && (
          <tr>
            <td colSpan="10" className="platform-admin-empty-cell">
              {t("adminPage.noCompanies")}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  </div>
);
