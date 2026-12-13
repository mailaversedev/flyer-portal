import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import Leaflet from "../../src/pages/Flyer/FlyerCreation/Leaflet";
import QRGeneration from "../../src/pages/Flyer/FlyerCreation/QRGeneration";
import Query from "../../src/pages/Flyer/FlyerCreation/Query";
import ApiService from "../../src/services/ApiService";
import { toast } from "react-toastify";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }),
}));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("qrcode", () => ({ toDataURL: jest.fn().mockResolvedValue("data:image/png;base64,qr") }));
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: () => false }));
jest.mock("../../src/utils/FlyerValidationUtil", () => ({
  ...jest.requireActual("../../src/utils/FlyerValidationUtil"),
  validateTargetBudgetStep: () => ({ isValid: true }),
}));
jest.mock("../../src/services/ApiService", () => ({
  getCompanyWallet: jest.fn(),
  getCurrentCompany: jest.fn(),
  getDistricts: jest.fn(),
  createFlyer: jest.fn(),
  uploadFilesFromData: jest.fn(),
}));
jest.mock("../../src/components/Flyer/FlyerPreview", () => () => null);
jest.mock("../../src/components/Flyer/CouponBuilder", () => () => <div>coupon builder</div>);
jest.mock("../../src/pages/Wallet/CreditRequestModal", () => ({ onClose, onSuccess }) => (
  <div role="dialog" aria-label="manual credit request">
    <button onClick={onClose}>Close credit request</button>
    <button onClick={onSuccess}>Submit credit request</button>
  </div>
));

const cover = new File(["image"], "flyer.png", { type: "image/png" });
const uploadState = { uploadedFile: cover };

function WalletLocation() {
  const { pathname, search } = useLocation();
  return <div>{pathname + search}</div>;
}

function renderFlyer(type, Component, state) {
  const pathname = `/flyer/create/${type}`;
  render(
    <MemoryRouter initialEntries={[{ pathname, state }]}>
      <Routes>
        <Route path={pathname} element={<Component />} />
        <Route path="/wallet" element={<WalletLocation />} />
        <Route path="/flyer" element={<div>flyer list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function click(name) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function fill(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function openTargetBudget(type, Component) {
  renderFlyer(type, Component, uploadState);
  if (type === "qr") {
    fill("qrGeneration.header", "Flyer title");
    fill("qrGeneration.adContent", "Flyer description");
    fireEvent.change(screen.getByPlaceholderText("qrGeneration.websitePlaceholder"), {
      target: { value: "https://example.com" },
    });
    click("qrGeneration.proceedToQr");
    fireEvent.click(await screen.findByRole("button", { name: "qrGeneration.saveProceed" }));
  } else {
    fill("leafletPro.copyLine", "Flyer title");
    fill("leafletPro.adContent", "Flyer description");
    if (type === "query") {
      fill("queryStep2.questionType", "text-input");
      fill("queryStep2.questionLabel", "What would you change?");
    }
    click("creation.next");
  }
  return screen.findByRole("button", { name: "targetBudget.topUp" });
}

const creditError = (status = 402, code = "INSUFFICIENT_CREDIT") =>
  Object.assign(new Error("Insufficient HKD credit"), { status, code });

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  ApiService.getCompanyWallet.mockResolvedValue({ success: true, data: { creditBalanceHkd: 0 } });
  ApiService.getDistricts.mockResolvedValue({ success: true, data: [] });
  ApiService.uploadFilesFromData.mockResolvedValue({ coverPhoto: "https://example.com/uploaded.png" });
  ApiService.createFlyer.mockResolvedValue({ success: true });
});

test("Top up next to Budget warns before navigating only to Wallet and does not touch pending payments", async () => {
  const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    sessionStorage.setItem("kpayPending:target_budget_direct", "pending-payment");
    const topUp = await openTargetBudget("leaflet", Leaflet);
    const budget = screen.getByText("targetBudget.budgetHkd");
    expect(budget.parentElement).toContainElement(topUp);
    expect(ApiService.uploadFilesFromData).toHaveBeenCalledTimes(1);
    expect(ApiService.uploadFilesFromData).toHaveBeenCalledWith({ coverPhoto: cover });

    click("targetBudget.topUp");
    expect(confirm).toHaveBeenLastCalledWith("targetBudget.flyerTopUpLeaveWarning");
    expect(topUp).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    click("targetBudget.topUp");
    expect(await screen.findByText("/wallet")).toBeInTheDocument();
    expect(ApiService.createFlyer).not.toHaveBeenCalled();
    expect(ApiService.uploadFilesFromData).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("kpayPending:target_budget_direct")).toBe("pending-payment");
  } finally {
    confirm.mockRestore();
  }
});

test.each([
  ["leaflet", Leaflet],
  ["qr", QRGeneration],
  ["query", Query],
])("%s keeps the flyer in place and requests manual credit only after a confirmed post failure", async (type, Component) => {
  ApiService.createFlyer.mockRejectedValueOnce(creditError()).mockRejectedValueOnce(creditError());
  await openTargetBudget(type, Component);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  if (type !== "query") click("creation.proceedToCoupon");
  expect(ApiService.createFlyer).not.toHaveBeenCalled();

  click("flyerContent.publish");
  expect(await screen.findByRole("dialog", { name: "manual credit request" })).toBeInTheDocument();
  expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({ type }));
  click("Close credit request");
  if (type === "query") {
    expect(screen.getByRole("button", { name: "targetBudget.topUp" })).toBeInTheDocument();
  } else {
    expect(screen.getByText("coupon builder")).toBeInTheDocument();
  }
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  click("flyerContent.publish");
  await screen.findByRole("dialog", { name: "manual credit request" });
  click("Submit credit request");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledWith("targetBudget.flyerCreditRequestSubmitted");
  expect(ApiService.createFlyer).toHaveBeenCalledTimes(2);

  if (type !== "query") click("creation.back");
  await screen.findByText("HK$0.00");
  const budget = screen.getByRole("slider");
  fireEvent.change(budget, { target: { value: "700" } });
  let finishRefresh;
  ApiService.getCompanyWallet.mockReturnValueOnce(new Promise((resolve) => { finishRefresh = resolve; }));
  click("targetBudget.refreshBalance");
  expect(screen.getByRole("button", { name: "targetBudget.refreshingBalance" })).toBeDisabled();
  expect(ApiService.getCompanyWallet).toHaveBeenLastCalledWith({ cache: "no-store" });
  finishRefresh({ success: true, data: { creditBalanceHkd: 1250.5 } });
  expect(await screen.findByText("HK$1250.50")).toBeInTheDocument();
  expect(budget).toHaveValue("700");
  expect(ApiService.createFlyer).toHaveBeenCalledTimes(2);
});

test("a failed balance refresh keeps the last balance and can be retried", async () => {
  const logError = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    await openTargetBudget("leaflet", Leaflet);
    await screen.findByText("HK$0.00");
    ApiService.getCompanyWallet.mockRejectedValueOnce(new Error("Wallet unavailable"));
    click("targetBudget.refreshBalance");
    expect(await screen.findByRole("alert")).toHaveTextContent("targetBudget.walletRefreshError");
    expect(screen.getByText("HK$0.00")).toBeInTheDocument();
    ApiService.getCompanyWallet.mockResolvedValueOnce({ success: true, data: { creditBalanceHkd: 500 } });
    click("targetBudget.refreshBalance");
    expect(await screen.findByText("HK$500.00")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    logError.mockRestore();
  }
});

test.each([
  ["unrelated 402", creditError(402, "INSUFFICIENT_TOKENS")],
  ["wrong HTTP status", creditError(500)],
  ["uncertain network failure", new Error("Network unavailable")],
])("does not prompt for manual credit after an %s", async (_label, error) => {
  const logError = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    ApiService.createFlyer.mockRejectedValueOnce(error);
    await openTargetBudget("leaflet", Leaflet);
    click("creation.noCoupon");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(error.message));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  } finally {
    logError.mockRestore();
  }
});
