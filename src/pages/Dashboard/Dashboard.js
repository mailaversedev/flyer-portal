import React, { useState, useEffect, useContext, useRef } from "react";
import { useTranslation } from "react-i18next";
import PromotionalBanner from "../../components/Dashboard/PromotionalBanner";
import BudgetCard from "../../components/Dashboard/BudgetCard";
import PerformanceStats from "../../components/Dashboard/PerformanceStats";
import CarbonFootprint from "../../components/Dashboard/CarbonFootprint";
import CampaignTable from "../../components/Dashboard/CampaignTable";
import ApiService from "../../services/ApiService";
import { tokensToHkd } from "../../config/billingConfig";
import { campaignCoupons, couponConversionRate, couponDownloadRate, formatCostPerGrab, formatRate, grabbedRate } from "../../utils/CampaignMetrics";
import DashboardSearchContext from "../../components/Layout/DashboardSearchContext";
import "./Dashboard.css";

const TAB_TYPES = { read: "leaflet", survey: "query", scan: "qr" };

function formatCampaign(flyer, engagement, nowMs = Date.now()) {
  const lottery = flyer.lottery || {};
  const type = flyer.type || "";
  let status = flyer.status === "active" ? "Live" : "Inactive";
  if (flyer.status === "active" && flyer.scheduledAt &&
      new Date(flyer.scheduledAt).getTime() > nowMs) status = "Scheduled";
  return {
    id: flyer.id,
    flyerType: type,
    thumbnail: flyer.coverPhoto || "📄",
    adTitle: flyer.header || `Promotion ${flyer.id.substr(0, 6)}`,
    status,
    adType: type.charAt(0).toUpperCase() + type.slice(1),
    totalReached: lottery.userReached || 0,
    browseRate: formatRate(grabbedRate(lottery)),
    totalBudget: lottery.pool ? `HK$${tokensToHkd(lottery.pool).toFixed(2)}` : "-",
    remainingPool: lottery.remaining ? `HK$${tokensToHkd(lottery.remaining).toFixed(2)}` : "-",
    costPerBrowse: formatCostPerGrab(
      lottery.pool == null || lottery.pool === "" ? null : tokensToHkd(lottery.pool),
      lottery.userReached,
    ),
    downloadRate: formatRate(couponDownloadRate(campaignCoupons(flyer))),
    convertedRate: formatRate(engagement ? couponConversionRate(engagement[flyer.id]) : null),
  };
}

const Dashboard = () => {
  const { t } = useTranslation();
  const { query } = useContext(DashboardSearchContext);
  const searchQuery = query.trim();
  const [activeTab, setActiveTab] = useState("read");
  const [searchData, setSearchData] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searchEngagementError, setSearchEngagementError] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const searchVersion = useRef(0);
  const [campaignData, setCampaignData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [engagementError, setEngagementError] = useState(false);
  const [metrics, setMetrics] = useState({
    totalBudget: 0,
    avgBrowseRate: 0,
  });

  useEffect(() => {
    fetchCampaigns();
  }, []);

  useEffect(() => {
    const versionRef = searchVersion;
    const version = ++versionRef.current;
    setSearchData([]);
    setNextCursor(null);
    setSearchError(false);
    setSearchEngagementError(false);
    if (!searchQuery) {
      setSearchLoading(false);
      return undefined;
    }
    setSearchLoading(true);
    const timer = setTimeout(() => loadSearchPage(searchQuery, TAB_TYPES[activeTab], null, version), 400);
    return () => {
      clearTimeout(timer);
      versionRef.current++;
    };
  }, [searchQuery, activeTab]);

  const loadSearchPage = async (term, type, cursor, version) => {
    setSearchLoading(true);
    setSearchError(false);
    try {
      const response = await ApiService.searchCampaigns(term, type, cursor);
      if (!response.success || !Array.isArray(response.data) || !response.pagination) {
        throw new Error("Invalid campaign search response");
      }
      if (searchVersion.current !== version) return;
      let engagement = {};
      if (response.data.length) {
        try {
          const result = await ApiService.getCampaignCouponEngagement(response.data.map((flyer) => flyer.id));
          if (!result.success || !result.data) throw new Error("Invalid campaign engagement response");
          engagement = result.data;
        } catch (error) {
          console.error("Failed to fetch search campaign engagement", error);
          engagement = null;
          if (searchVersion.current === version) setSearchEngagementError(true);
        }
      }
      if (searchVersion.current !== version) return;
      const formatted = response.data.map((flyer) => formatCampaign(flyer, engagement));
      setSearchData((previous) => cursor ? [...previous, ...formatted] : formatted);
      setNextCursor(response.pagination.nextCursor || null);
    } catch (error) {
      console.error("Failed to search campaigns", error);
      if (searchVersion.current === version) setSearchError(true);
    } finally {
      if (searchVersion.current === version) setSearchLoading(false);
    }
  };

  const fetchCampaigns = async () => {
    try {
      setLoading(true);

      // Get companyId from localStorage
      let companyId = null;
      try {
        const companyStr = localStorage.getItem("company");
        if (companyStr) {
          companyId = JSON.parse(companyStr)?.id;
        }
      } catch (e) {
        console.warn("Failed to parse company info", e);
      }

      const response = await ApiService.getFlyers(
        100,
        null,
        "createdAt",
        "desc",
        companyId,
        true,
      );
      if (response.success) {
        let engagement = null;
        let totalConverted = null;
        try {
          if (response.data.length) {
            const result = await ApiService.getCampaignCouponEngagement(response.data.map((flyer) => flyer.id));
            if (!result.success || !result.data || !result.summary) throw new Error("Invalid campaign engagement response");
            engagement = result.data;
            totalConverted = result.summary.used;
          } else {
            engagement = {};
            totalConverted = 0;
          }
          setEngagementError(false);
        } catch (error) {
          console.error("Failed to fetch campaign coupon engagement", error);
          setEngagementError(true);
        }
        // Transform API data to table format
        let totalBudget = 0;
        let totalBrowseRate = 0;
        let totalInteracted = 0;
        let costInputsAvailable = true;
        let totalCouponDownloaded = 0;
        let typeCounts = {};
        let count = 0;

        const nowMs = Date.now();
        const formattedData = response.data.map((flyer) => {
          const lottery = flyer.lottery || {};
          const coupons = campaignCoupons(flyer);
          const flyerCouponDownloads = coupons.reduce((sum, item) => sum + (Number(item.downloadCount) || 0), 0);

          const pool = Number(lottery.pool);
          const reached = Number(lottery.userReached);
          if (lottery.pool == null || lottery.pool === "" || !Number.isFinite(pool) || pool < 0 ||
              lottery.userReached == null || lottery.userReached === "" || !Number.isFinite(reached) || reached < 0) {
            costInputsAvailable = false;
          }
          if (Number.isFinite(pool) && pool >= 0) totalBudget += pool;

          totalCouponDownloaded += flyerCouponDownloads;

          if (Number.isFinite(reached) && reached >= 0) totalInteracted += reached;

          const fType = flyer.type || "unknown";
          typeCounts[fType] = (typeCounts[fType] || 0) + 1;

          const browseRateVal = grabbedRate(lottery);
          if (browseRateVal !== null) {
            totalBrowseRate += browseRateVal;
            count++;
          }

          return formatCampaign(flyer, engagement, nowMs);
        });

        setMetrics({
          totalBudget,
          avgBrowseRate: count > 0 ? (totalBrowseRate / count).toFixed(2) : 0,
          totalInteracted,
          costPerBrowse: costInputsAvailable ? formatCostPerGrab(tokensToHkd(totalBudget), totalInteracted) : "-",
          totalCouponDownloaded,
          totalConverted,
          typeCounts,
        });

        setCampaignData(formattedData);
      }
    } catch (error) {
      console.error("Failed to fetch campaigns", error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="dashboard">
      <PromotionalBanner />

      <div className="dashboard-grid">
        <div className="left-column">
          <BudgetCard metrics={metrics} />
          <PerformanceStats statsData={metrics} />
        </div>

        <div className="middle-column">
          <CarbonFootprint metrics={metrics} />
        </div>
      </div>

      <div className="dashboard-table">
        {(searchQuery ? searchEngagementError : engagementError) && <p role="alert">{t("dashboard.couponEngagementError")}</p>}
        {searchQuery && searchError && <p role="alert">{t("dashboard.searchError")}</p>}
        <CampaignTable
          campaignData={searchQuery ? searchData : campaignData}
          loading={searchQuery ? searchLoading : loading}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          searching={Boolean(searchQuery)}
          searchError={searchError}
        />
        {searchQuery && (nextCursor || searchError) && !searchLoading && (
          <button className="dashboard-search-more" type="button" onClick={() => loadSearchPage(searchQuery, TAB_TYPES[activeTab], nextCursor, searchVersion.current)}>
            {t(searchError ? "dashboard.searchRetry" : "dashboard.searchLoadMore")}
          </button>
        )}
      </div>
    </div>
  );
};

export default Dashboard;
