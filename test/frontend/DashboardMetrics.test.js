import React from "react";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import Dashboard from "../../src/pages/Dashboard/Dashboard";
import ApiService from "../../src/services/ApiService";
import { PlatformAdminFlyersTable } from "../../src/components/PlatformAdmin/PlatformAdminFlyersTable";
import UserMetrics from "../../src/components/Dashboard/UserMetrics";
import { formatCostPerGrab } from "../../src/utils/CampaignMetrics";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }) }));
jest.mock("../../src/components/Dashboard/PromotionalBanner", () => () => null);
jest.mock("../../src/components/Dashboard/BudgetCard", () => () => null);
jest.mock("../../src/components/Dashboard/CarbonFootprint", () => () => null);

const flyer = {
  id: "flyer", header: "Campaign", type: "leaflet", status: "active",
  lottery: { claims: 57, maxUsers: 57, userReached: 285, pool: 25000 },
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
  render(<MemoryRouter><Dashboard /></MemoryRouter>);
  const row = (await screen.findByText("Campaign")).closest("tr");
  expect(within(row).getByText("100.00%")).toBeInTheDocument();
  expect(within(row).getByText("20.00%")).toBeInTheDocument();
  expect(within(row).getByText("25.00%")).toBeInTheDocument();
  expect(within(row).getByText("HK$1.75")).toBeInTheDocument();
  expect(screen.getAllByText("HK$1.75")).toHaveLength(2);
});

test("dashboard shows an error rather than a false conversion rate when engagement fails", async () => {
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [flyer] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockRejectedValue(new Error("unavailable"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  render(<MemoryRouter><Dashboard /></MemoryRouter>);
  const row = (await screen.findByText("Campaign")).closest("tr");
  expect(within(row).getByText("100.00%")).toBeInTheDocument();
  expect(within(row).getByText("20.00%")).toBeInTheDocument();
  expect(row.cells[10]).toHaveTextContent("-");
  expect(screen.getByRole("alert")).toHaveTextContent("dashboard.couponEngagementError");
});

test("overall cost per grab uses total budget divided by total reach, not the average of campaign costs", async () => {
  const second = { ...flyer, id: "second", header: "Second", lottery: { pool: "50000", userReached: "1000" } };
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [flyer, second] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockResolvedValue({
    success: true, data: {}, summary: { used: 0 },
  });
  render(<MemoryRouter><Dashboard /></MemoryRouter>);
  const row = (await screen.findByText("Second")).closest("tr");
  expect(within(row).getByText("HK$1.00")).toBeInTheDocument();
  expect(screen.getByText("HK$1.17")).toBeInTheDocument();
});

test("cost per grab handles zero and missing inputs", () => {
  expect(formatCostPerGrab(0, 10)).toBe("HK$0.00");
  expect(formatCostPerGrab(100, 0)).toBe("-");
  expect(formatCostPerGrab(null, 10)).toBe("-");
  expect(formatCostPerGrab(100, undefined)).toBe("-");
  expect(formatCostPerGrab("invalid", 10)).toBe("-");
  expect(formatCostPerGrab(100, -1)).toBe("-");
});

test("dashboard displays unavailable cost for missing budget", async () => {
  const noBudget = { ...flyer, lottery: { userReached: 10 } };
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [noBudget] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockResolvedValue({
    success: true, data: {}, summary: { used: 0 },
  });
  render(<MemoryRouter><Dashboard /></MemoryRouter>);
  const row = (await screen.findByText("Campaign")).closest("tr");
  expect(row.cells[8]).toHaveTextContent("-");
  expect(screen.getByText("dashboard.costPerBrowse", { selector: ".stat-label" }).previousSibling).toHaveTextContent("-");
});

test("dashboard displays unavailable cost when reach is zero", async () => {
  const noReach = { ...flyer, lottery: { pool: 25000, userReached: 0 } };
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [noReach] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockResolvedValue({
    success: true, data: {}, summary: { used: 0 },
  });
  render(<MemoryRouter><Dashboard /></MemoryRouter>);
  const row = (await screen.findByText("Campaign")).closest("tr");
  expect(row.cells[8]).toHaveTextContent("-");
  expect(screen.getByText("dashboard.costPerBrowse", { selector: ".stat-label" }).previousSibling).toHaveTextContent("-");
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
