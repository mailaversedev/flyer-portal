import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import PromotionalBanner from "../../components/Dashboard/PromotionalBanner";
import BudgetCard from "../../components/Dashboard/BudgetCard";
import PerformanceStats from "../../components/Dashboard/PerformanceStats";
import CarbonFootprint from "../../components/Dashboard/CarbonFootprint";
import CampaignTable from "../../components/Dashboard/CampaignTable";
import ApiService from "../../services/ApiService";
import { tokensToHkd } from "../../config/billingConfig";
import { campaignCoupons, couponConversionRate, couponDownloadRate, formatRate, grabbedRate } from "../../utils/CampaignMetrics";
import "./Dashboard.css";

const Dashboard = () => {
  const { t } = useTranslation();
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
        let totalCouponDownloaded = 0;
        let typeCounts = {};
        let count = 0;

        const nowMs = Date.now();
        const formattedData = response.data.map((flyer) => {
          const lottery = flyer.lottery || {};
          const coupons = campaignCoupons(flyer);
          const flyerCouponDownloads = coupons.reduce((sum, item) => sum + (Number(item.downloadCount) || 0), 0);

          if (lottery.pool) {
            totalBudget += lottery.pool;
          }

          totalCouponDownloaded += flyerCouponDownloads;

          totalInteracted += lottery.userReached || 0;

          const fType = flyer.type || "unknown";
          typeCounts[fType] = (typeCounts[fType] || 0) + 1;

          const browseRateVal = grabbedRate(lottery);
          if (browseRateVal !== null) {
            totalBrowseRate += browseRateVal;
            count++;
          }

          const downloadRateVal = couponDownloadRate(coupons);
          const conversionRateVal = engagement
            ? couponConversionRate(engagement[flyer.id])
            : null;

          let statusLabel = flyer.status === "active" ? "Live" : "Inactive";
          if (
            flyer.status === "active" &&
            flyer.scheduledAt &&
            new Date(flyer.scheduledAt).getTime() > nowMs
          ) {
            statusLabel = "Scheduled";
          }

          return {
            id: flyer.id,
            flyerType: flyer.type,
            thumbnail: flyer?.coverPhoto || "📄",
            adTitle: flyer.header || `Promotion ${flyer.id.substr(0, 6)}`,
            status: statusLabel,
            adType: flyer.type.charAt(0).toUpperCase() + flyer.type.slice(1),
            totalReached: lottery.userReached || 0,
            browseRate: formatRate(browseRateVal),
            totalBudget: lottery.pool
              ? `HK$${tokensToHkd(lottery.pool).toFixed(2)}`
              : "-",
            remainingPool: lottery.remaining
              ? `HK$${tokensToHkd(lottery.remaining).toFixed(2)}`
              : "-",
            costPerBrowse: "-",
            downloadRate: formatRate(downloadRateVal),
            convertedRate: formatRate(conversionRateVal),
          };
        });

        setMetrics({
          totalBudget,
          avgBrowseRate: count > 0 ? (totalBrowseRate / count).toFixed(2) : 0,
          totalInteracted,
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
        {engagementError && <p role="alert">{t("dashboard.couponEngagementError")}</p>}
        <CampaignTable campaignData={campaignData} loading={loading} />
      </div>
    </div>
  );
};

export default Dashboard;
