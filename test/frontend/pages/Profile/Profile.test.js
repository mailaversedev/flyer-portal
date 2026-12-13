import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import i18n from "../../../../src/i18n";
import ApiService from "../../../../src/services/ApiService";
import Profile from "../../../../src/pages/Profile/Profile";

jest.mock("../../../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getCompanyIndustries: jest.fn(),
    getDistricts: jest.fn(),
  },
}));

const originalJetsoSiteUrl = process.env.REACT_APP_JETSO_SITE_URL;

beforeEach(() => {
  delete process.env.REACT_APP_JETSO_SITE_URL;
  ApiService.getCompanyIndustries.mockResolvedValue({ success: true, data: [] });
  ApiService.getDistricts.mockResolvedValue({ success: true, data: [] });
});

afterEach(async () => {
  if (originalJetsoSiteUrl === undefined) {
    delete process.env.REACT_APP_JETSO_SITE_URL;
  } else {
    process.env.REACT_APP_JETSO_SITE_URL = originalJetsoSiteUrl;
  }
  localStorage.clear();
  await i18n.changeLanguage("en");
});

const renderProfile = async (company, locale = "en") => {
  localStorage.setItem("company", JSON.stringify(company));
  await i18n.changeLanguage(locale);
  render(
    <MemoryRouter initialEntries={["/profile"]}>
      <Profile />
    </MemoryRouter>,
  );
  await screen.findByText(i18n.t("profilePage.selectIndustry"));
};

test.each([
  ["en", "Preview on Jetso", "/companies/merchant%20%231"],
  ["zh-HK", "在 Jetso 預覽", "/zh-hant/companies/merchant%20%231"],
])("links to the saved company profile on Jetso in %s", async (locale, label, path) => {
  await renderProfile({ id: "merchant #1", name: "Test Merchant" }, locale);

  const preview = screen.getByRole("link", { name: label });
  expect(preview).toHaveAttribute("href", `https://jetso.mailaverse.io${path}`);
  expect(preview).toHaveAttribute("target", "_blank");
  expect(preview).toHaveAttribute("rel", "noopener noreferrer");
});

test("uses the configured Jetso origin, not its article path", async () => {
  process.env.REACT_APP_JETSO_SITE_URL = "https://jetso.example.com/blog/:id";
  await renderProfile({ id: "merchant-1" });

  expect(screen.getByRole("link", { name: "Preview on Jetso" })).toHaveAttribute(
    "href",
    "https://jetso.example.com/companies/merchant-1",
  );
});

test("does not show a preview when no company ID is available", async () => {
  await renderProfile({ name: "Test Merchant" });

  expect(screen.queryByRole("link", { name: "Preview on Jetso" })).not.toBeInTheDocument();
});
