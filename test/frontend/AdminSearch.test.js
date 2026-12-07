import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import DashboardSearchContext from "../../src/components/Layout/DashboardSearchContext";
import useAdminSearch from "../../src/components/PlatformAdmin/useAdminSearch";
import AdminSearchState from "../../src/components/PlatformAdmin/AdminSearchState";
import Header from "../../src/components/Header/Header";
import ApiService from "../../src/services/ApiService";
import { isSuperAdmin } from "../../src/utils/AuthUtil";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
jest.mock("../../src/i18n", () => ({
  __esModule: true,
  default: { resolvedLanguage: "en", on: () => {}, off: () => {} },
  normalizeLocale: (locale) => locale || "en",
  applyLocale: async (locale) => locale,
  clearPendingLocale: () => {},
}));
jest.mock("../../src/utils/AuthUtil", () => ({
  isSuperAdmin: jest.fn(() => true),
  getStoredUser: () => null,
}));

function Results({ page }) {
  const search = useAdminSearch(page);
  return <div>{search.data.map((item) => <span key={item.id}>{item.id}</span>)}<AdminSearchState search={search} /></div>;
}
const content = (query, page = "users") => (
  <DashboardSearchContext.Provider value={{ query, setQuery: () => {} }}>
    <Results page={page} />
  </DashboardSearchContext.Provider>
);
beforeEach(() => {
  jest.useFakeTimers();
  isSuperAdmin.mockReturnValue(true);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test("debounces, loads more, and ignores responses from the previous page", async () => {
  let resolveFirst;
  const search = jest.spyOn(ApiService, "searchAdminPage")
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
    .mockResolvedValueOnce({ success: true, data: [{ id: "company" }], pagination: { nextCursor: "next" } })
    .mockResolvedValueOnce({ success: true, data: [{ id: "older" }], pagination: { nextCursor: null } });
  const { rerender } = render(content("jane"));
  await act(async () => { jest.advanceTimersByTime(400); });
  rerender(content("shop", "companies"));
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(screen.getByText("company")).toBeInTheDocument();
  await act(async () => resolveFirst({ success: true, data: [{ id: "stale" }], pagination: {} }));
  expect(screen.queryByText("stale")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("adminPage.loadMore"));
  await screen.findByText("older");
  expect(search).toHaveBeenLastCalledWith("companies", "shop", "next");
});

test("search errors are surfaced and can be retried", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  const search = jest.spyOn(ApiService, "searchAdminPage")
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce({ success: true, data: [], pagination: { nextCursor: null } });
  render(content("jane"));
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(screen.getByRole("alert")).toHaveTextContent("adminPage.searchError");
  fireEvent.click(screen.getByText("adminPage.searchRetry"));
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(screen.getByText("adminPage.searchEmpty")).toBeInTheDocument();
  expect(search).toHaveBeenCalledTimes(2);
});

test("header search is limited to selected super-admin list pages", () => {
  for (const [path, label] of [
    ["/platform-admin", "searchFlyers"], ["/platform-admin/users", "searchUsers"],
    ["/platform-admin/companies", "searchCompanies"], ["/platform-admin/credit-requests", "searchCreditRequests"],
    ["/jetso-blog", "searchBlog"],
  ]) {
    const view = render(<MemoryRouter initialEntries={[path]}><Header /></MemoryRouter>);
    expect(screen.getByRole("textbox", { name: `adminPage.${label}` })).toBeInTheDocument();
    view.unmount();
  }
  const view = render(<MemoryRouter initialEntries={["/jetso-blog/new"]}><Header /></MemoryRouter>);
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  view.unmount();
  isSuperAdmin.mockReturnValue(false);
  render(<MemoryRouter initialEntries={["/platform-admin/users"]}><Header /></MemoryRouter>);
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});
