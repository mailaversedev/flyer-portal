import React, { useState, useEffect, useContext } from "react";
import { useLocation, useNavigate } from "react-router";
import { Search, Bell, LogOut } from "lucide-react";
import { useTranslation } from "react-i18next";

import ApiService from "../../services/ApiService";
import i18n, {
  applyLocale,
  clearPendingLocale,
  normalizeLocale,
} from "../../i18n";
import { getStoredUser, isSuperAdmin } from "../../utils/AuthUtil";
import DashboardSearchContext from "../Layout/DashboardSearchContext";

import "./Header.css";

const Header = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { query, setQuery } = useContext(DashboardSearchContext);
  const [company, setCompany] = useState(null);
  const [user, setUser] = useState(() => getStoredUser());
  const [selectedLocale, setSelectedLocale] = useState(
    normalizeLocale(localStorage.getItem("locale") || i18n.resolvedLanguage),
  );

  useEffect(() => {
    const handleStorageChange = () => {
      setUser(getStoredUser());

      const storedCompany = localStorage.getItem("company");
      if (storedCompany) {
        try {
          const parsedCompany = JSON.parse(storedCompany);
          setCompany(parsedCompany);
          ApiService.setCurrentCompany(parsedCompany);
        } catch (e) {
          console.error("Failed to parse company info", e);
        }
      } else {
        setCompany(null);
        ApiService.setCurrentCompany(null);
      }
    };

    const handleLanguageChanged = (locale) => {
      setSelectedLocale(normalizeLocale(locale));
    };

    // Initial load from storage mapping
    handleStorageChange();
    handleLanguageChanged(i18n.resolvedLanguage);

    window.addEventListener("storage", handleStorageChange);
    i18n.on("languageChanged", handleLanguageChanged);

    return () => {
      window.removeEventListener("storage", handleStorageChange);
      i18n.off("languageChanged", handleLanguageChanged);
    };
  }, []);

  const getPageTitle = () => {
    switch (location.pathname) {
      case "/":
      case "/dashboard":
        return t("common.dashboard");
      case "/marketplace":
        return t("common.marketplace");
      case "/flyer":
        return t("header.flyerTypes");
      case "/flyer/create":
        return t("header.createFlyer");
      case "/profile":
        return t("common.profile");
      case "/wallet":
        return t("common.wallet");
      case "/platform-admin":
        return t("common.platformAdmin");
      case "/platform-vouchers":
      case "/platform-vouchers/create":
        return t("common.vouchers");
      case "/crm-campaigns":
      case "/crm-campaigns/create":
        return t("common.crmCampaigns");
      case "/jetso-blog":
        return t("common.jetsoBlog");
      default:
        if (location.pathname.startsWith("/jetso-blog/")) {
          return t("common.jetsoBlog");
        }
        if (location.pathname.startsWith("/flyer/create")) {
          return t("header.createFlyer");
        }

        if (location.pathname.startsWith("/flyer/edit")) {
          return t("header.editFlyer");
        }

        if (location.pathname.startsWith("/platform-vouchers/")) {
          return t("common.vouchers");
        }

        return t("common.dashboard");
    }
  };

  const accountLabel = company?.name || user?.displayName || user?.username || null;
  const canOpenProfile = Boolean(company);
  const avatarSrc = isSuperAdmin()
    ? `${process.env.PUBLIC_URL}/favicon.ico`
    : company?.icon || null;
  const adminSearchKeys = {
    "/platform-admin": "searchFlyers",
    "/platform-admin/users": "searchUsers",
    "/platform-admin/companies": "searchCompanies",
    "/platform-admin/credit-requests": "searchCreditRequests",
    "/jetso-blog": "searchBlog",
  };
  const searchLabel = isSuperAdmin()
    ? adminSearchKeys[location.pathname] && t(`adminPage.${adminSearchKeys[location.pathname]}`)
    : (location.pathname === "/" || location.pathname === "/dashboard") && t("dashboard.searchCampaigns");

  const handleLocaleChange = async (event) => {
    const locale = event.target.value;
    const normalizedLocale = await applyLocale(locale, { markPending: true });
    setSelectedLocale(normalizedLocale);

    try {
      await ApiService.updateStaffProfile({ locale: normalizedLocale });
      clearPendingLocale(normalizedLocale);
    } catch (error) {
      console.error("Failed to persist locale", error);
      clearPendingLocale(normalizedLocale);
    }
  };

  const handleLogout = async () => {
    await ApiService.logoutSession();
    localStorage.removeItem("locale");
  };

  return (
    <header className="header">
      <div className="header-left">
        <h1 className="page-title">{getPageTitle()}</h1>
      </div>
      <div className="header-center">
        {searchLabel && (
        <div className="search-container">
          <Search className="search-icon" size={20} />
          <input
            type="text"
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="search-input"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        )}
      </div>
      <div className="header-right">
        <div className="locale-switcher">
          <label className="locale-label" htmlFor="header-locale-select">
            {t("common.language")}
          </label>
          <select
            id="header-locale-select"
            className="locale-select"
            value={selectedLocale}
            onChange={handleLocaleChange}
          >
            <option value="en">{t("common.english")}</option>
            <option value="zh-HK">{t("common.traditionalChinese")}</option>
          </select>
        </div>

        <button className="notification-btn" title={t("header.notifications")}>
          <Bell size={20} />
        </button>

        {accountLabel && (
          <div
            className="user-info"
            onClick={canOpenProfile ? () => navigate("/profile") : undefined}
            style={{ cursor: canOpenProfile ? "pointer" : "default" }}
            title={canOpenProfile ? t("header.editProfile") : accountLabel}
          >
            <div className="user-avatar">
              {avatarSrc ? (
                <img
                  src={avatarSrc}
                  alt={accountLabel}
                  style={{
                    width: 28,
                    height: 28,
                    objectFit: "cover",
                  }}
                  onError={(e) => {
                    e.target.style.display = "none";
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    backgroundColor: "#ccc",
                  }}
                />
              )}
            </div>
            <span className="user-name">{accountLabel}</span>
          </div>
        )}

        <button className="logout-btn" onClick={handleLogout} title={t("common.logout")}>
          <LogOut size={20} />
        </button>
      </div>
    </header>
  );
};

export default Header;
