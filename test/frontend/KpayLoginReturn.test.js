import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import StaffLogin from "../../src/pages/Login/StaffLogin";
import ApiService from "../../src/services/ApiService";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));
jest.mock("../../src/i18n", () => ({
  __esModule: true, default: { resolvedLanguage: "en" },
  normalizeLocale: (locale) => locale, applyLocale: jest.fn().mockResolvedValue("en"),
}));
jest.mock("../../src/components/Login/RegistrationForm", () => () => null);
jest.mock("../../src/components/Login/ResetPasswordForm", () => () => null);
jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: { loginStaff: jest.fn(), setAccessToken: jest.fn(), setCurrentCompany: jest.fn() },
}));

function Destination() {
  const location = useLocation();
  return <div data-testid="destination">{location.pathname}{location.search}</div>;
}

beforeEach(() => {
  jest.clearAllMocks();
  ApiService.loginStaff.mockResolvedValue({
    success: true, data: { token: "token", user: { companyId: "company-1" } },
  });
});

test.each([
  [{ pathname: "/staff/login", state: { from: { pathname: "/flyer/create/leaflet", search: "?kpayPurpose=wallet_topup&kpayPaymentId=abc" } } },
    "/flyer/create/leaflet?kpayPurpose=wallet_topup&kpayPaymentId=abc"],
  ["/staff/login?returnTo=%2Fwallet%3FkpayPurpose%3Dwallet_topup%26kpayPaymentId%3Dabc",
    "/wallet?kpayPurpose=wallet_topup&kpayPaymentId=abc"],
  ["/staff/login?returnTo=%2Fflyer%2Fcreate%2Fleaflet", "/flyer/create/leaflet"],
  ["/staff/login?returnTo=%2F%2Fevil.example", "/dashboard"],
])("login restores a safe attempted payment path", async (entry, expected) => {
  render(<MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/staff/login" element={<StaffLogin />} />
    <Route path="*" element={<Destination />} />
  </Routes></MemoryRouter>);
  fireEvent.change(screen.getByPlaceholderText("login.enterUsername"), { target: { value: "staff" } });
  fireEvent.change(screen.getByPlaceholderText("login.enterPassword"), { target: { value: "password" } });
  fireEvent.click(screen.getByRole("button", { name: "login.login" }));
  await waitFor(() => expect(screen.getByTestId("destination")).toHaveTextContent(expected));
});
