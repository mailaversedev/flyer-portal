import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import i18n from "../../../../src/i18n";
import ApiService from "../../../../src/services/ApiService";
import Profile from "../../../../src/pages/Profile/Profile";

jest.mock("../../../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getCompanyIndustries: jest.fn(),
    getDistricts: jest.fn(),
    updateCompanyProfile: jest.fn(),
    updateStaffProfile: jest.fn(),
    setCurrentCompany: jest.fn(),
  },
}));

const originalJetsoSiteUrl = process.env.REACT_APP_JETSO_SITE_URL;

beforeEach(() => {
  delete process.env.REACT_APP_JETSO_SITE_URL;
  ApiService.getCompanyIndustries.mockResolvedValue({ success: true, data: [] });
  ApiService.getDistricts.mockResolvedValue({ success: true, data: [] });
  ApiService.updateCompanyProfile.mockResolvedValue({
    success: true,
    data: { googleLinksVerified: false },
  });
  ApiService.updateStaffProfile.mockResolvedValue({ success: true });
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
  const result = render(
    <MemoryRouter initialEntries={["/profile"]}>
      <Profile />
    </MemoryRouter>,
  );
  await screen.findByText(i18n.t("profilePage.selectIndustry"));
  return result;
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

test("saves the merchant Google Place ID and review URL with the company profile", async () => {
  ApiService.getCompanyIndustries.mockResolvedValue({
    success: true,
    data: ["Retail"],
  });
  const { container } = await renderProfile({
    id: "merchant-1",
    name: "Test Merchant",
    nature: "Retail",
    googlePlaceId: "ChIJVVWZa7cABDQRJognrpCdjeQ",
    googleReviewUrl: "https://g.page/r/CSaIJ66QnY3kEBM/review",
  });

  expect(screen.getByLabelText("Google Maps Place ID")).toHaveValue(
    "ChIJVVWZa7cABDQRJognrpCdjeQ",
  );
  expect(screen.getByLabelText("Google review link")).toHaveValue(
    "https://g.page/r/CSaIJ66QnY3kEBM/review",
  );

  fireEvent.submit(container.querySelector("form"));

  await waitFor(() => {
    expect(ApiService.updateCompanyProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        googlePlaceId: "ChIJVVWZa7cABDQRJognrpCdjeQ",
        googleReviewUrl: "https://g.page/r/CSaIJ66QnY3kEBM/review",
      }),
    );
  });
});

test("loads, edits, and saves merchant social links", async () => {
  ApiService.getCompanyIndustries.mockResolvedValue({
    success: true,
    data: ["Retail"],
  });
  const { container } = await renderProfile({
    id: "merchant-1",
    name: "Test Merchant",
    nature: "Retail",
    instagramUrl: "https://www.instagram.com/oldshop/",
    facebookUrl: "https://www.facebook.com/oldshop",
  });

  expect(screen.getByLabelText("Instagram")).toHaveValue(
    "https://www.instagram.com/oldshop/",
  );
  expect(screen.getByLabelText("Facebook")).toHaveValue(
    "https://www.facebook.com/oldshop",
  );

  fireEvent.change(screen.getByLabelText("Instagram"), {
    target: { value: "https://www.instagram.com/newshop/" },
  });
  fireEvent.change(screen.getByLabelText("YouTube"), {
    target: { value: "https://www.youtube.com/@newshop" },
  });
  fireEvent.change(screen.getByLabelText("Threads"), {
    target: { value: "https://www.threads.net/@newshop" },
  });
  fireEvent.change(screen.getByLabelText("WhatsApp"), {
    target: { value: "https://wa.me/85212345678" },
  });

  fireEvent.submit(container.querySelector("form"));

  await waitFor(() => {
    expect(ApiService.updateCompanyProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        instagramUrl: "https://www.instagram.com/newshop/",
        facebookUrl: "https://www.facebook.com/oldshop",
        youtubeUrl: "https://www.youtube.com/@newshop",
        threadsUrl: "https://www.threads.net/@newshop",
        whatsappUrl: "https://wa.me/85212345678",
      }),
    );
  });
});
