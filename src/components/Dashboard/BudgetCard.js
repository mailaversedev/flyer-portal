import React from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { tokensToHkd } from "../../config/billingConfig";
import UserMetrics from "./UserMetrics";
import "./BudgetCard.css";

const BudgetCard = ({ metrics }) => {
  const { t, i18n } = useTranslation();
  const totalBudget = metrics?.totalBudget || 0;
  const years = Array.from(
    { length: 5 },
    (_, i) => new Date().getFullYear() - i,
  );
  const [selectedYear, setSelectedYear] = React.useState("2025");
  const [dropdownOpen, setDropdownOpen] = React.useState(false);

  return (
    <div className="budget-card">
      <div className="budget-header">
        <div className="budget-title-section">
          <h3 className="budget-title">{t("dashboard.totalBudgetSpent")}</h3>
          <div className="time-filter">
            <span
              className="dropdown-label"
              onClick={() => setDropdownOpen((open) => !open)}
            >
              {selectedYear}
              <ChevronDown size={16} />
            </span>
            {dropdownOpen && (
              <ul className="dropdown-menu">
                {years.map((year) => (
                  <li
                    key={year}
                    onClick={() => {
                      setSelectedYear(year);
                      setDropdownOpen(false);
                    }}
                  >
                    {year}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <UserMetrics
            totalCouponDownloaded={metrics?.totalCouponDownloaded || 0}
            totalInteracted={metrics?.totalInteracted || 0}
            avgBrowseRate={metrics?.avgBrowseRate || 0}
            totalConverted={metrics?.totalConverted}
          />
        </div>
        <div className="budget-amount">
          <span className="currency">HK$</span>
          <span className="amount">
            {totalBudget
              ? tokensToHkd(totalBudget).toLocaleString(i18n.language, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              : "0.00"}
          </span>
        </div>
      </div>
    </div>
  );
};

export default BudgetCard;
