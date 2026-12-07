import React from "react";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import DashboardSearchContext from "../../src/components/Layout/DashboardSearchContext";
import PlatformAdmin from "../../src/pages/PlatformAdmin/PlatformAdmin";
import Users from "../../src/pages/PlatformAdmin/PlatformAdminUsersPage";
import Companies from "../../src/pages/PlatformAdmin/PlatformAdminCompaniesPage";
import CreditRequests from "../../src/pages/PlatformAdmin/PlatformAdminCreditRequestsPage";
import Blog from "../../src/pages/JetsoBlog/JetsoBlogListPage";
import ApiService from "../../src/services/ApiService";

jest.mock("react-i18next", () => {
  const t = (key) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: () => true }));
jest.mock("../../src/pages/PlatformAdmin/KpayUatTest", () => () => null);
jest.mock("../../src/components/PlatformAdmin", () => ({
  ...jest.requireActual("../../src/components/PlatformAdmin"),
  usePlatformAdminData: () => ({
    flyers: [], companies: [], collectionTotals: {}, setFlyers: () => {},
    setCompanies: () => {}, setCollectionTotals: () => {}, loading: false, error: "",
  }),
}));

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(ApiService, "getAdminUsers").mockResolvedValue({ success: true, data: { entries: [] } });
  jest.spyOn(ApiService, "getCreditRequests").mockResolvedValue({ success: true, data: [] });
  jest.spyOn(ApiService, "getJetsoBlogPosts").mockResolvedValue({ success: true, data: [], pagination: {} });
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test.each([
  [PlatformAdmin, "flyers", { id: "1", header: "searched flyer" }, "searched flyer"],
  [Users, "users", { id: "1", username: "searched user" }, "searched user"],
  [Companies, "companies", { id: "1", companyDisplayName: "searched company" }, "searched company"],
  [CreditRequests, "credit-requests", { id: "1", username: "searched request", amount: 10 }, "searched request"],
  [Blog, "jetso-blog", { id: "1", draft: { header: "searched blog" } }, "searched blog"],
])("renders search results for $page and restores the list when cleared", async (Page, page, record, label) => {
  const search = jest.spyOn(ApiService, "searchAdminPage").mockResolvedValue({
    success: true, data: [record], pagination: { nextCursor: null },
  });
  const pageView = (query) => (
    <MemoryRouter>
      <DashboardSearchContext.Provider value={{ query, setQuery: () => {} }}>
        <Page />
      </DashboardSearchContext.Provider>
    </MemoryRouter>
  );
  const view = render(pageView("search"));
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(await screen.findByText(label)).toBeInTheDocument();
  expect(search).toHaveBeenCalledWith(page, "search", null);
  view.rerender(pageView(""));
  expect(screen.queryByText(label)).not.toBeInTheDocument();
});
