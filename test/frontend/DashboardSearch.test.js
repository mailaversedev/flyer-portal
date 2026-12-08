import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import Dashboard from "../../src/pages/Dashboard/Dashboard";
import Header from "../../src/components/Header/Header";
import DashboardSearchContext from "../../src/components/Layout/DashboardSearchContext";
import ApiService from "../../src/services/ApiService";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
jest.mock("../../src/i18n", () => ({
  __esModule: true,
  default: { resolvedLanguage: "en", on: () => {}, off: () => {} },
  normalizeLocale: (locale) => locale || "en",
  applyLocale: async (locale) => locale,
  clearPendingLocale: () => {},
}));
jest.mock("../../src/components/Dashboard/PromotionalBanner", () => () => null);
jest.mock("../../src/components/Dashboard/BudgetCard", () => ({ metrics }) => <div data-testid="budget">{metrics.totalBudget}</div>);
jest.mock("../../src/components/Dashboard/PerformanceStats", () => () => null);
jest.mock("../../src/components/Dashboard/CarbonFootprint", () => () => null);
jest.mock("../../src/components/Dashboard/CampaignTable", () => (props) => (
  <div>
    <button onClick={() => props.onTabChange("scan")}>Scan tab</button>
    {props.loading ? <div>Loading</div> : props.campaignData.map((item) => <div key={item.id}>{item.adTitle}<span>{item.costPerBrowse}</span></div>)}
  </div>
));

const flyer = (id, type = "leaflet", pool = 0) => ({
  id, header: id, type, status: "active", lottery: { pool }, coupons: [],
});

function dashboard(query) {
  return (
    <DashboardSearchContext.Provider value={{ query, setQuery: () => {} }}>
      <Dashboard />
    </DashboardSearchContext.Provider>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(ApiService, "getFlyers").mockResolvedValue({ success: true, data: [flyer("original", "leaflet", 50)] });
  jest.spyOn(ApiService, "getCampaignCouponEngagement").mockResolvedValue({
    success: true, data: {}, summary: { used: 0 },
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  localStorage.clear();
});

test("debounces, pages, preserves metrics and scopes searches to the active tab", async () => {
  const search = jest.spyOn(ApiService, "searchCampaigns")
    .mockResolvedValueOnce({ success: true, data: [{ ...flyer("match", "leaflet", 15000), lottery: { pool: 15000, userReached: 100 } }], pagination: { nextCursor: "next" } })
    .mockResolvedValueOnce({ success: true, data: [flyer("older")], pagination: { nextCursor: null } })
    .mockResolvedValueOnce({ success: true, data: [flyer("scan result", "qr")], pagination: { nextCursor: null } });
  const { rerender } = render(dashboard(""));
  await screen.findByText("original");
  expect(screen.getByTestId("budget")).toHaveTextContent("50");

  rerender(dashboard("sale"));
  await act(async () => { jest.advanceTimersByTime(399); });
  expect(search).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(1); });
  await screen.findByText("match");
  expect(screen.getByText("HK$3.00")).toBeInTheDocument();
  expect(search).toHaveBeenNthCalledWith(1, "sale", "leaflet", null);
  expect(screen.getByTestId("budget")).toHaveTextContent("50");
  fireEvent.click(screen.getByText("dashboard.searchLoadMore"));
  await screen.findByText("older");
  expect(search).toHaveBeenNthCalledWith(2, "sale", "leaflet", "next");
  fireEvent.click(screen.getByText("Scan tab"));
  await act(async () => { jest.advanceTimersByTime(400); });
  await screen.findByText("scan result");
  expect(search).toHaveBeenNthCalledWith(3, "sale", "qr", null);
  rerender(dashboard(""));
  await screen.findByText("original");
});

test("ignores stale search results and surfaces errors", async () => {
  let resolveFirst;
  const search = jest.spyOn(ApiService, "searchCampaigns")
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
    .mockRejectedValueOnce(new Error("unavailable"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  const { rerender } = render(dashboard("first"));
  await act(async () => { jest.advanceTimersByTime(400); });
  rerender(dashboard("second"));
  await act(async () => { jest.advanceTimersByTime(400); });
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("dashboard.searchError"));
  await act(async () => resolveFirst({ success: true, data: [flyer("stale")], pagination: {} }));
  expect(screen.queryByText("stale")).not.toBeInTheDocument();
  expect(search).toHaveBeenCalledTimes(2);
});

test("header search is only visible on the merchant dashboard", () => {
  const renderHeader = (path) => (
    <MemoryRouter initialEntries={[path]}>
      <DashboardSearchContext.Provider value={{ query: "sale", setQuery: () => {} }}>
        <Header />
      </DashboardSearchContext.Provider>
    </MemoryRouter>
  );
  const { unmount } = render(renderHeader("/dashboard"));
  expect(screen.getByRole("textbox", { name: "dashboard.searchCampaigns" })).toHaveValue("sale");
  unmount();
  render(renderHeader("/profile/products"));
  expect(screen.queryByRole("textbox", { name: "dashboard.searchCampaigns" })).not.toBeInTheDocument();
});
