import React from "react";
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import i18n from "../../src/i18n";
import ApiService from "../../src/services/ApiService";
import { usePlatformAdminData } from "../../src/components/PlatformAdmin";
import { PlatformAdminSummary } from "../../src/components/PlatformAdmin/PlatformAdminSummary";

const SummaryWithData = () => {
  const { collectionTotals } = usePlatformAdminData();
  return <PlatformAdminSummary collectionTotals={collectionTotals} t={i18n.getFixedT("en")} />;
};

afterEach(() => jest.restoreAllMocks());

test("displays the API user breakdown under the total alongside the credit request amount", async () => {
  jest.spyOn(ApiService, "getAdminUsers").mockResolvedValue({ success: true, data: { entries: [] } });
  jest.spyOn(ApiService, "getAdminCompanies").mockResolvedValue({ success: true, data: [] });
  jest.spyOn(ApiService, "getAdminFlyers").mockResolvedValue({ success: true, data: [] });
  jest.spyOn(ApiService, "getAdminCollectionTotals").mockResolvedValue({
    success: true,
    data: {
      users: 46, registeredUsers: 12, crmContacts: 34, companies: 3, flyers: 4,
      flyerGenerations: 5, creditRequests: 2, creditRequestAmountHkd: 30.25,
    },
  });

  render(<I18nextProvider i18n={i18n}><MemoryRouter><SummaryWithData /></MemoryRouter></I18nextProvider>);

  const userCard = screen.getByText("Total Users").closest(".platform-admin-card");
  expect(await within(userCard).findByText("46")).toBeInTheDocument();
  expect(within(userCard).getByText("Users: 12")).toBeInTheDocument();
  expect(within(userCard).getByText("CRM Contacts: 34")).toBeInTheDocument();
  expect(screen.getByText("Total Amount: HK$30.25")).toBeInTheDocument();
});

test("shows zero counts and marks unavailable counts explicitly", () => {
  const totals = {
    users: 0, registeredUsers: 0, crmContacts: null, companies: 0, flyers: 0,
    flyerGenerations: 0, creditRequests: 0, creditRequestAmountHkd: 0,
  };
  render(<MemoryRouter><PlatformAdminSummary collectionTotals={totals} t={i18n.getFixedT("en")} /></MemoryRouter>);
  expect(screen.getByText("Users: 0")).toBeInTheDocument();
  expect(screen.getByText("CRM Contacts: Unavailable")).toBeInTheDocument();
});
