import React from "react";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import Dashboard from "../../src/pages/Dashboard/Dashboard";
import ApiService from "../../src/services/ApiService";
import { PlatformAdminFlyersTable } from "../../src/components/PlatformAdmin/PlatformAdminFlyersTable";
import UserMetrics from "../../src/components/Dashboard/UserMetrics";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }) }));
jest.mock("../../src/components/Dashboard/PromotionalBanner", () => () => null);
jest.mock("../../src/components/Dashboard/BudgetCard", () => () => null);
jest.mock("../../src/components/Dashboard/PerformanceStats", () => () => null);
jest.mock("../../src/components/Dashboard/CarbonFootprint", () => () => null);
jest.mock("../../src/components/Dashboard/CampaignTable", () => ({ campaignData }) => (
  <div>{campaignData.map((campaign) => (
    <div key={campaign.id} data-testid={campaign.id}>
      {campaign.browseRate}|{campaign.downloadRate}|{campaign.convertedRate}
    </div>
  ))}</div>
));

const flyer = {
  id: "flyer", header: "Campaign", type: "leaflet", status: "active",
  lottery: { claims: 57, maxUsers: 57, userReached: 285 },
  coupons: [{ quantity: 100, downloadCount: 20 }, { quantity: 200, downloadCount: 40 }],
};

afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

test("dashboard shows corrected rates from campaign and engagement data", async () => {
  localStorage.setItem("company", JSON.stringify({ id: "shop" }));
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [flyer] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockResolvedValue({
    success: true, data: { flyer: { downloaders: 4, used: 1 } }, summary: { downloaders: 4, used: 1 },
  });
  render(<Dashboard />);
  expect(await screen.findByTestId("flyer")).toHaveTextContent("100.00%|20.00%|25.00%");
});

test("dashboard shows an error rather than a false conversion rate when engagement fails", async () => {
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [flyer] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockRejectedValue(new Error("unavailable"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  render(<Dashboard />);
  expect(await screen.findByTestId("flyer")).toHaveTextContent("100.00%|20.00%|-");
  expect(screen.getByRole("alert")).toHaveTextContent("dashboard.couponEngagementError");
});

test("admin flyer table uses the same grabbed and inventory rates", () => {
  render(<MemoryRouter><PlatformAdminFlyersTable flyers={[flyer]} t={(key) => key} /></MemoryRouter>);
  const row = screen.getByText("Campaign").closest("tr");
  expect(within(row).getByText("100.00%")).toBeInTheDocument();
  expect(within(row).getByText("20.00%")).toBeInTheDocument();
});

test("overall converted count displays zero instead of unavailable", () => {
  render(<UserMetrics totalInteracted={0} avgBrowseRate={0} totalCouponDownloaded={0} totalConverted={0} />);
  const label = screen.getByText("dashboard.converted");
  expect(label.previousSibling).toHaveTextContent("0");
});
