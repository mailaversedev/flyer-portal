import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { toast } from "react-toastify";
import { embedQrLogo, renderFlyerQr } from "../../src/components/Flyer/QR/flyerQrImage";
import QRGeneration from "../../src/pages/Flyer/FlyerCreation/QRGeneration";
import Flyer from "../../src/pages/Flyer/Flyer";
import ApiService from "../../src/services/ApiService";
import { isSuperAdmin } from "../../src/utils/AuthUtil";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key) => key }),
}));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));
jest.mock("../../src/components/Flyer/QR/flyerQrImage", () => ({
  ...jest.requireActual("../../src/components/Flyer/QR/flyerQrImage"),
  embedQrLogo: jest.fn(),
  renderFlyerQr: jest.fn(),
}));
jest.mock("../../src/utils/AuthUtil", () => ({
  ...jest.requireActual("../../src/utils/AuthUtil"),
  isSuperAdmin: jest.fn(),
}));
jest.mock("../../src/utils/FlyerValidationUtil", () => ({
  validateTargetBudgetStep: () => ({ isValid: true, missingFields: [] }),
}));
jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getCompanyWallet: jest.fn(),
    getCurrentCompany: jest.fn(),
    generateLeaflet: jest.fn(),
    consumeLeafletTokens: jest.fn(),
    uploadFilesFromData: jest.fn(),
    createFlyer: jest.fn(),
    getFlyerById: jest.fn(),
    updateFlyer: jest.fn(),
  },
}));
jest.mock("../../src/components/Flyer/TargetBudget", () => (props) => (
  <div>
    <span>budget: {props.data.coverPhoto}</span>
    <span>free: {String(props.isFreeAttempt)}</span>
  </div>
));
jest.mock("../../src/components/Flyer/CouponBuilder", () => () => <div>coupon</div>);
jest.mock("../../src/pages/Wallet/CreditRequestModal", () => () => null);

beforeEach(() => {
  jest.clearAllMocks();
  isSuperAdmin.mockReturnValue(false);
  ApiService.getCurrentCompany.mockReturnValue(null);
  embedQrLogo.mockResolvedValue("data:image/png;base64,logo");
  renderFlyerQr.mockResolvedValue(new Blob(["qr"], { type: "image/png" }));
  URL.createObjectURL = jest.fn(() => "blob:preview");
  URL.revokeObjectURL = jest.fn();
  ApiService.getCompanyWallet.mockResolvedValue({
    success: true,
    data: { balance: 0, dailyFreeAttemptsRemaining: 1 },
  });
  ApiService.generateLeaflet.mockResolvedValue({ images: [{ url: "https://example.com/generated.png" }] });
  ApiService.consumeLeafletTokens.mockResolvedValue({ success: true, data: { usedFreeAttempt: true } });
  ApiService.uploadFilesFromData.mockImplementation(async ({ coverPhoto }) => ({
    coverPhoto: coverPhoto instanceof File ? "https://example.com/uploaded.png" : undefined,
  }));
  ApiService.createFlyer.mockResolvedValue({ success: true });
});

function renderFlow(entry = "/flyer/create/qr") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/flyer" element={<Flyer />} />
        <Route path="/flyer/create/qr" element={<QRGeneration />} />
        <Route path="/flyer/edit/qr/:flyerId" element={<QRGeneration />} />
        <Route path="/dashboard" element={<div>dashboard</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function enterWebsite() {
  fireEvent.change(screen.getByPlaceholderText("qrGeneration.websitePlaceholder"), {
    target: { value: "https://example.com" },
  });
}

function enterCopy() {
  fireEvent.change(screen.getByLabelText("qrGeneration.header"), { target: { value: "Flyer title" } });
  fireEvent.change(screen.getByLabelText("qrGeneration.adContent"), { target: { value: "Flyer description" } });
}

async function proceedToBudget() {
  if (!screen.getByLabelText("qrGeneration.header").value) enterCopy();
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  fireEvent.click(await screen.findByRole("button", { name: "qrGeneration.saveProceed" }));
}

test("generates and bills a flyer, then creates the QR flyer with its image", async () => {
  renderFlow();
  expect(screen.getByRole("button", { name: "qrGeneration.proceedToQr" })).toBeDisabled();
  enterWebsite();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Summer sale" } });
  await proceedToBudget();
  expect(ApiService.generateLeaflet).toHaveBeenCalledWith(expect.objectContaining({
    flyerPrompts: "Summer sale", aspectRatio: "1:1", resolution: "1K",
  }));
  expect(ApiService.consumeLeafletTokens).toHaveBeenCalledWith({
    resolution: "1K", flyerOutputPath: "https://example.com/generated.png",
  });
  expect(screen.getByText("budget: https://example.com/generated.png")).toBeInTheDocument();
  expect(screen.getByText("free: true")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "creation.noCoupon" }));
  await waitFor(() => expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    type: "qr",
    data: expect.objectContaining({ website: "https://example.com", coverPhoto: "https://example.com/generated.png" }),
  })));
});

test("direct upload requires title and description before proceeding without generation or billing", async () => {
  renderFlow("/flyer");
  const file = new File(["image"], "flyer.png", { type: "image/png" });
  userEvent.upload(screen.getByLabelText("flyerPage.qrTitle: flyerPage.leafletSecondary"), file);
  expect(await screen.findByText("flyer.png")).toBeInTheDocument();
  expect(screen.getByAltText("flyerContent.preview")).toBeInTheDocument();
  enterWebsite();
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  expect(await screen.findByText("qrGeneration.headerRequired")).toBeInTheDocument();
  expect(screen.getByText("qrGeneration.adContentRequired")).toBeInTheDocument();
  expect(ApiService.uploadFilesFromData).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("qrGeneration.header"), { target: { value: "Flyer title" } });
  fireEvent.change(screen.getByLabelText("qrGeneration.adContent"), { target: { value: "Flyer description" } });
  await proceedToBudget();
  expect(ApiService.uploadFilesFromData).toHaveBeenCalledWith({ coverPhoto: file });
  expect(screen.getByText("budget: https://example.com/uploaded.png")).toBeInTheDocument();
  expect(ApiService.generateLeaflet).not.toHaveBeenCalled();
  expect(ApiService.consumeLeafletTokens).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "creation.noCoupon" }));
  await waitFor(() => expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({
      coverPhoto: "https://example.com/uploaded.png",
      header: "Flyer title",
      productDescriptions: "Flyer description",
    }),
  })));
});

test("requires a prompt on the generation path and reports billing failures", async () => {
  renderFlow();
  enterWebsite();
  enterCopy();
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  expect(await screen.findByText("flyerContent.promptRequired")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  ApiService.consumeLeafletTokens.mockRejectedValueOnce(new Error("Billing failed"));
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Billing failed"));
  expect(screen.queryByRole("button", { name: "qrGeneration.saveProceed" })).not.toBeInTheDocument();
});

test("reports a direct upload failure without offering a prompt switch", async () => {
  const file = new File(["image"], "flyer.png", { type: "image/png" });
  renderFlow({ pathname: "/flyer/create/qr", state: { uploadedFile: file } });
  enterWebsite();
  enterCopy();
  ApiService.uploadFilesFromData.mockRejectedValueOnce(new Error("Upload failed"));
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Upload failed"));
  expect(screen.queryByRole("button", { name: "qrGeneration.saveProceed" })).not.toBeInTheDocument();
  expect(screen.getByText("flyer.png")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "qrGeneration.usePrompt" })).not.toBeInTheDocument();
});

test("does not generate when the wallet has no free attempts or tokens", async () => {
  ApiService.getCompanyWallet.mockResolvedValue({ success: true, data: { balance: 0, dailyFreeAttemptsRemaining: 0 } });
  renderFlow();
  enterWebsite();
  enterCopy();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("leafletCreation.tokenIndicatorLowBalance"));
  expect(ApiService.generateLeaflet).not.toHaveBeenCalled();
});

test("reuses the prepared image when going back", async () => {
  ApiService.consumeLeafletTokens.mockResolvedValue({
    success: true,
    data: { usedFreeAttempt: true, newBalance: 0, dailyFreeAttemptsRemaining: 0 },
  });
  renderFlow();
  expect(await screen.findByText("leafletCreation.freeAttemptMessage")).toBeInTheDocument();
  enterWebsite();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  await proceedToBudget();
  fireEvent.click(screen.getByRole("button", { name: "creation.back" }));
  expect(screen.getByText("leafletCreation.tokenIndicatorLowBalance")).toBeInTheDocument();
  await proceedToBudget();
  expect(ApiService.generateLeaflet).toHaveBeenCalledTimes(1);
  expect(ApiService.consumeLeafletTokens).toHaveBeenCalledTimes(1);
});

test("super admins generate without a wallet or token charge", async () => {
  isSuperAdmin.mockReturnValue(true);
  renderFlow();
  enterWebsite();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  await proceedToBudget();
  expect(ApiService.getCompanyWallet).not.toHaveBeenCalled();
  expect(ApiService.consumeLeafletTokens).not.toHaveBeenCalled();
  expect(screen.getByText("free: false")).toBeInTheDocument();
});

test("QR modal cancel preserves the image, and the coupon step can create the flyer", async () => {
  const file = new File(["image"], "flyer.png", { type: "image/png" });
  renderFlow({ pathname: "/flyer/create/qr", state: { uploadedFile: file } });
  enterWebsite();
  enterCopy();
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  expect(await screen.findByAltText("qrGeneration.previewAlt")).toHaveAttribute("src", "blob:preview");
  expect(renderFlyerQr).toHaveBeenCalledWith("https://example.com", expect.any(Object), undefined);
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.cancel" }));
  expect(screen.queryByRole("button", { name: "qrGeneration.saveProceed" })).not.toBeInTheDocument();
  await proceedToBudget();
  expect(ApiService.uploadFilesFromData).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "creation.proceedToCoupon" }));
  expect(screen.getByText("coupon")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "flyerContent.publish" }));
  await waitFor(() => expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    type: "qr",
    data: expect.objectContaining({ coverPhoto: "https://example.com/uploaded.png" }),
  })));
});

test("editing an existing QR flyer keeps the image locked and saves only editable fields", async () => {
  ApiService.getFlyerById.mockResolvedValue({
    success: true,
    data: { type: "qr", adContent: "Legacy copy", coverPhoto: "https://example.com/existing.png" },
  });
  ApiService.updateFlyer.mockResolvedValue({ success: true });
  renderFlow("/flyer/edit/qr/123");
  expect(await screen.findByAltText("Cover preview")).toHaveAttribute("src", "https://example.com/existing.png");
  expect(screen.queryByLabelText("qrGeneration.imagePrompt")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("qrGeneration.upload")).not.toBeInTheDocument();
  expect(screen.getByLabelText("qrGeneration.adContent")).toHaveValue("Legacy copy");
  fireEvent.change(screen.getByLabelText("qrGeneration.adContent"), { target: { value: "New QR copy" } });
  fireEvent.click(screen.getByRole("button", { name: "creation.saveChanges" }));
  await waitFor(() => expect(ApiService.updateFlyer).toHaveBeenCalledWith("123", expect.objectContaining({ productDescriptions: "New QR copy" })));
  expect(ApiService.updateFlyer.mock.calls[0][1]).not.toHaveProperty("coverPhoto");
});

test("Scan creation uses Pro controls and bills the selected resolution", async () => {
  renderFlow();
  expect(screen.getByLabelText("qrGeneration.website")).toBeRequired();
  expect(screen.queryByText("qrGeneration.backgroundInformation")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "qrGeneration.upload" })).not.toBeInTheDocument();
  for (const field of [
    "dashboard.adType", "qrGeneration.location", "qrGeneration.startingDate", "qrGeneration.promotionMessage",
  ]) {
    expect(screen.queryByLabelText(field)).not.toBeInTheDocument();
  }
  expect(screen.getByLabelText("leafletPro.aspectRatio")).toHaveValue("1:1");
  expect(screen.getByLabelText("leafletPro.resolution")).toHaveValue("1K");
  fireEvent.change(screen.getByLabelText("leafletPro.resolution"), { target: { value: "2K" } });
  enterWebsite();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  fireEvent.change(screen.getByLabelText("qrGeneration.header"), { target: { value: "Sale title" } });
  fireEvent.change(screen.getByLabelText("qrGeneration.adContent"), { target: { value: "Shared description" } });
  await proceedToBudget();
  expect(ApiService.generateLeaflet).toHaveBeenCalledWith(expect.objectContaining({
    aspectRatio: "1:1", resolution: "2K", header: "Sale title",
    adContent: "Shared description", productDescriptions: "Shared description",
  }));
  expect(ApiService.consumeLeafletTokens).toHaveBeenCalledWith({
    resolution: "2K", flyerOutputPath: "https://example.com/generated.png",
  });
  fireEvent.click(screen.getByRole("button", { name: "creation.noCoupon" }));
  await waitFor(() => expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    type: "qr",
    data: expect.objectContaining({ productDescriptions: "Shared description" }),
  })));
  const saved = ApiService.createFlyer.mock.calls[0][0].data;
  expect(saved).not.toHaveProperty("logoImage");
  expect(saved).not.toHaveProperty("adContent");
  expect(saved).not.toHaveProperty("productPhoto");
  expect(saved).not.toHaveProperty("referenceFlyer");
});

test("one token covers the original 1K generation when free attempts are exhausted", async () => {
  ApiService.getCompanyWallet.mockResolvedValue({
    success: true, data: { balance: 1, dailyFreeAttemptsRemaining: 0 },
  });
  renderFlow();
  enterWebsite();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  await proceedToBudget();
  expect(ApiService.consumeLeafletTokens).toHaveBeenCalledWith(expect.objectContaining({ resolution: "1K" }));
});

test("changing creative inputs regenerates but changing the QR website reuses the cover", async () => {
  renderFlow();
  enterWebsite();
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "Sale" } });
  await proceedToBudget();
  fireEvent.click(screen.getByRole("button", { name: "creation.back" }));
  fireEvent.change(screen.getByLabelText("qrGeneration.website"), { target: { value: "https://example.com/new" } });
  await proceedToBudget();
  expect(ApiService.generateLeaflet).toHaveBeenCalledTimes(1);
  expect(renderFlyerQr).toHaveBeenLastCalledWith("https://example.com/new", expect.any(Object), undefined);
  fireEvent.click(screen.getByRole("button", { name: "creation.back" }));
  fireEvent.change(screen.getByLabelText("qrGeneration.imagePrompt"), { target: { value: "New sale flyer" } });
  await proceedToBudget();
  expect(ApiService.generateLeaflet).toHaveBeenCalledTimes(2);
  expect(ApiService.consumeLeafletTokens).toHaveBeenCalledTimes(2);
});

test("customizes and downloads the QR before proceeding to Target & Budget", async () => {
  const companyIcon = "https://example.com/company.png";
  ApiService.getCurrentCompany.mockReturnValue({ icon: companyIcon });
  renderFlow({ pathname: "/flyer/create/qr", state: { uploadedFile: new File(["flyer"], "flyer.png") } });
  enterWebsite();
  enterCopy();
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  await screen.findByRole("link", { name: "qrGeneration.downloadPng" });
  expect(embedQrLogo).toHaveBeenCalledWith(companyIcon);
  expect(renderFlyerQr).toHaveBeenLastCalledWith(
    "https://example.com", expect.objectContaining({ imageMode: "company" }), "data:image/png;base64,logo",
  );

  const settings = { topTitle: "Scan & save", bottomTitle: "立即掃描", color: "#123456", dots: "rounded", corners: "dot" };
  for (const [label, value] of Object.entries({
    topTitle: settings.topTitle, bottomTitle: settings.bottomTitle, qrColor: settings.color,
    dotsStyle: settings.dots, cornersStyle: settings.corners,
  })) {
    fireEvent.change(screen.getByLabelText(`qrGeneration.${label}`), { target: { value } });
  }
  const file = new File(["custom"], "logo.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("qrGeneration.uploadCenterImage"), { target: { files: [file] } });
  expect(screen.queryByRole("link", { name: "qrGeneration.downloadPng" })).not.toBeInTheDocument();
  const download = await screen.findByRole("link", { name: "qrGeneration.downloadPng" });
  expect(embedQrLogo).toHaveBeenCalledWith(file);
  expect(renderFlyerQr).toHaveBeenLastCalledWith(
    "https://example.com",
    expect.objectContaining({ ...settings, imageMode: "custom", imageFile: file }),
    "data:image/png;base64,logo",
  );
  expect(download).toHaveAttribute("download", "flyer-qr-code.png");
  expect(download.getAttribute("href")).toBe(screen.getByAltText("qrGeneration.previewAlt").getAttribute("src"));

  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.proceedToQr" }));
  expect(await screen.findByLabelText("qrGeneration.topTitle")).toHaveValue(settings.topTitle);
  expect(screen.getByLabelText("qrGeneration.centerImage")).toHaveValue("custom");
  fireEvent.click(screen.getByRole("button", { name: "qrGeneration.saveProceed" }));
  expect(screen.getByText("budget: https://example.com/uploaded.png")).toBeInTheDocument();
});
