import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { openDB } from "idb";
import { toast } from "react-toastify";
import FlyerTopUpReturn from "../../src/components/Flyer/FlyerTopUpReturn";
import LeafletCreation from "../../src/pages/Flyer/FlyerCreation/Leaflet";
import QueryCreation from "../../src/pages/Flyer/FlyerCreation/Query";
import QRGeneration from "../../src/pages/Flyer/FlyerCreation/QRGeneration";
import WalletPage from "../../src/pages/Wallet/WalletPage";
import ApiService from "../../src/services/ApiService";
import { DRAFT_IMAGE_UNAVAILABLE, getFlyerTopUpId, markNewFlyerCreation, prepareFlyerTopUp, readFlyerTopUp, saveFlyerTopUp } from "../../src/utils/FlyerTopUpDraft";
import { saveTopUpAttempt } from "../../src/utils/KpayTopUpAttempt";

const mockT = (key) => key;
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: mockT, i18n: { language: "en" } }) }));
jest.mock("idb", () => ({ openDB: jest.fn() }));
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: () => false }));
jest.mock("../../src/components/Flyer/CouponBuilder", () => () => <div>Coupons</div>);
jest.mock("../../src/components/Flyer/FlyerPreview", () => ({ coverPhoto }) => <span>{coverPhoto}</span>);
jest.mock("../../src/services/ApiService", () => ({
  getCurrentCompany: () => null, getCompanyWallet: jest.fn(), getWalletTransactions: jest.fn(),
  getDistricts: jest.fn(), createKpayOrder: jest.fn(), getKpayOrder: jest.fn(),
  uploadFile: jest.fn(), submitCreditRequest: jest.fn(),
}));

const path = "/flyer/create/leaflet";
const search = "?kpayPurpose=wallet_topup&kpayPaymentId=order-1";
const renderFlyer = (entry) => render(
  <MemoryRouter initialEntries={[entry]}><FlyerTopUpReturn page={LeafletCreation} /></MemoryRouter>,
);

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  localStorage.setItem("user", JSON.stringify({ companyId: "company-1" }));
  window.history.replaceState({}, "", path);
  const records = new Map();
  openDB.mockResolvedValue({
    put: (_, record, id) => records.set(id, record), get: (_, id) => records.get(id),
    delete: (_, id) => records.delete(id), close: jest.fn(),
  });
  ApiService.getDistricts.mockResolvedValue({ success: true, data: [] });
  ApiService.getCompanyWallet.mockResolvedValue({ success: true, data: { creditBalanceHkd: 0 } });
  ApiService.getWalletTransactions.mockResolvedValue({ success: true, data: [] });
});

test("revokes restored image URLs if the saved draft is incomplete", async () => {
  URL.createObjectURL = jest.fn(() => "blob:restored");
  URL.revokeObjectURL = jest.fn();
  const db = await openDB();
  await db.put("drafts", { path, draft: { image: "blob:missing" }, blobs: [["blob:other", new Blob()]] }, "broken");
  await expect(readFlyerTopUp(path, "broken")).rejects.toThrow("Flyer image not found");
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:restored");
});

test("reuses restored image bytes even before their new URL has been saved", async () => {
  const originalFetch = global.fetch;
  const blob = new Blob(["flyer"], { type: "image/png" });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob });
  URL.createObjectURL = jest.fn(() => "blob:restored-image");
  URL.revokeObjectURL = jest.fn();
  try {
    await saveFlyerTopUp(path, "saved-draft", { image: "blob:old-image" });
    const restored = await readFlyerTopUp(path, "saved-draft");
    global.fetch.mockRejectedValue(new TypeError("Image URL expired"));
    await saveFlyerTopUp(path, "saved-draft", restored.draft);
    const db = await openDB.mock.results[0].value;
    expect((await db.get("drafts", "saved-draft")).blobs).toEqual([["blob:restored-image", blob]]);
    restored.release();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:restored-image");
  } finally {
    global.fetch = originalFetch;
  }
});

test("does not substitute a different saved image when an image is unavailable", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["saved"]) });
  try {
    await saveFlyerTopUp(path, "saved-draft", { image: "blob:saved" });
    global.fetch.mockRejectedValue(new TypeError("Image URL expired"));
    await expect(prepareFlyerTopUp({ image: "blob:missing" }, { path, draftId: "saved-draft" }))
      .rejects.toMatchObject({ code: DRAFT_IMAGE_UNAVAILABLE });
    const db = await openDB.mock.results[0].value;
    expect((await db.get("drafts", "saved-draft")).draft.image).toBe("blob:saved");
  } finally {
    global.fetch = originalFetch;
  }
});

test("reports an unrecoverable image and does not create a checkout", async () => {
  const originalFetch = global.fetch;
  const showError = jest.spyOn(toast, "error").mockImplementation(() => {});
  const logError = jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch = jest.fn().mockRejectedValue(new TypeError("Image URL expired"));
  try {
    renderFlyer({
      pathname: path,
      state: markNewFlyerCreation({ isDirectUpload: true, uploadedImage: "blob:missing" }),
    });
    await screen.findByText("blob:missing");
    fireEvent.click(screen.getByRole("button", { name: "targetBudget.topUp" }));
    fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
    fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith("kpayPayment.draftImageUnavailable"));
    expect(ApiService.createKpayOrder).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kpayTopUpAttemptV1")).toBeNull();
  } finally {
    global.fetch = originalFetch;
    showError.mockRestore();
    logError.mockRestore();
  }
});

test("top-up restores a direct-upload flyer at its budget step before checking the refreshed balance", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["flyer"]) });
  URL.createObjectURL = jest.fn(() => "blob:restored");
  URL.revokeObjectURL = jest.fn();
  try {
    const first = renderFlyer({ pathname: path, state: { isDirectUpload: true, uploadedImage: "blob:original" } });
    await screen.findByText("blob:original");
    fireEvent.change(screen.getByPlaceholderText("targetBudget.headerPlaceholder"), { target: { value: "Winter sale" } });
    fireEvent.change(screen.getByPlaceholderText("targetBudget.adContentPlaceholder"), { target: { value: "Details" } });
    fireEvent.change(screen.getByRole("slider"), { target: { value: "700" } });
    expect(screen.queryByText("targetBudget.payment")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "targetBudget.topUp" }));
    fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
    expect(screen.queryByLabelText("Upload Receipt")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "750.25" } });
    ApiService.createKpayOrder.mockResolvedValue({ success: true, data: { paymentId: "order-1", status: "PENDING", checkoutUrl: "#checkout" } });
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await waitFor(() => expect(window.location.hash).toBe("#checkout"));
    expect(ApiService.createKpayOrder).toHaveBeenCalledWith(expect.objectContaining({
      amount: 750.25, purpose: "wallet_topup", returnPath: `${path}?kpayPurpose=wallet_topup`,
    }), expect.objectContaining({ signal: expect.anything() }));
    expect(ApiService.submitCreditRequest).not.toHaveBeenCalled();
    expect(getFlyerTopUpId({ pathname: path, search: "" })).toBeFalsy();
    expect(getFlyerTopUpId({ pathname: path, search: search.replace("order-1", "other") })).toBeFalsy();
    first.unmount();

    window.history.replaceState({}, "", path + search);
    let confirm;
    ApiService.getKpayOrder.mockImplementation(() => new Promise((resolve) => { confirm = resolve; }));
    const restored = renderFlyer(path + search);
    await screen.findByText("kpayPayment.pending");
    expect(screen.getByDisplayValue("Winter sale")).toBeInTheDocument();
    expect(screen.getByRole("slider")).toHaveValue("700");
    expect(screen.getByText("blob:restored")).toBeInTheDocument();
    ApiService.getCompanyWallet.mockResolvedValue({ success: true, data: { creditBalanceHkd: 750.25 } });
    confirm({ success: true, data: { purpose: "wallet_topup", status: "PAID" } });
    await screen.findByText("HK$750.25");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(window.location.search).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "creation.proceedToCoupon" }));
    expect(screen.getByText("Coupons")).toBeInTheDocument();
    expect(ApiService.createKpayOrder).toHaveBeenCalledTimes(1);
    await waitFor(async () => {
      const db = await openDB.mock.results[0].value;
      const saved = await db.get("drafts", sessionStorage.getItem(`flyerTopUp:${path}`));
      expect(saved.draft.currentStep).toBe(3);
    });
    restored.unmount();
    window.history.replaceState({}, "", path);
    renderFlyer(path);
    expect(await screen.findByText("Coupons")).toBeInTheDocument();
  } finally {
    global.fetch = originalFetch;
  }
});

test.each([
  ["/flyer/create/query", QueryCreation, {
    currentStep: 3, queryData: { coverPhoto: "https://example.com/query.png", targetBudget: { budget: 1200 } },
  }],
  ["/flyer/create/qr", QRGeneration, {
    currentStep: 2, qrData: { coverPhoto: "https://example.com/qr.png", targetBudget: { budget: 1200 } },
    history: [], isFreeAttempt: false,
  }],
])("restores the %s flyer budget after a confirmed payment", async (route, Page, draft) => {
  const paymentSearch = "?kpayPurpose=wallet_topup&kpayPaymentId=order-1";
  await saveFlyerTopUp(route, "draft-id", draft);
  saveTopUpAttempt({ key: "key", companyId: "company-1", path: route, amount: 100, paymentId: "order-1", checkoutStarted: true });
  window.history.replaceState({}, "", route + paymentSearch);
  ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "wallet_topup", status: "PAID" } });
  render(<MemoryRouter initialEntries={[route + paymentSearch]}><FlyerTopUpReturn page={Page} /></MemoryRouter>);
  expect(await screen.findByRole("slider")).toHaveValue("1200");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(window.location.search).toBe("");
  expect(sessionStorage.getItem(`flyerTopUp:${route}`)).toBe("draft-id");
});

test("a wallet top-up callback is not polled as a bundle purchase", async () => {
  window.history.replaceState({}, "", `/wallet${search}`);
  ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "wallet_topup", status: "FAILED" } });
  render(<WalletPage />);
  await screen.findByText("kpayPayment.review");
  expect(ApiService.getKpayOrder).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "walletPage.closeCreditRequest" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(window.location.search).toBe(search);
  fireEvent.click(screen.getByRole("button", { name: "kpayPayment.resume" }));
  await screen.findByText("kpayPayment.review");
});

test.each(["bank_transfer", "fps"])("%s still uploads a receipt and does not create a KPay order", async (method) => {
  window.history.replaceState({}, "", "/wallet");
  render(<WalletPage />);
  fireEvent.click(screen.getByRole("button", { name: "Request Credit" }));
  fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: method } });
  fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "100" } });
  const file = new File(["receipt"], "receipt.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Upload Receipt"), { target: { files: [file] } });
  ApiService.uploadFile.mockResolvedValue({ success: true, url: "/receipt.png" });
  ApiService.submitCreditRequest.mockResolvedValue({ success: true });
  fireEvent.click(screen.getByRole("button", { name: "Submit Request" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(ApiService.submitCreditRequest).toHaveBeenCalledWith({ amount: 100, paymentMethod: method, receiptUrl: "/receipt.png" });
  expect(ApiService.createKpayOrder).not.toHaveBeenCalled();
});

test("a lost checkout response keeps the draft and retries the same attempt after reload", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["flyer"]) });
  URL.createObjectURL = jest.fn(() => "blob:restored");
  URL.revokeObjectURL = jest.fn();
  try {
    const first = renderFlyer({ pathname: path, state: { isDirectUpload: true, uploadedImage: "blob:original" } });
    await screen.findByText("blob:original");
    fireEvent.change(screen.getByPlaceholderText("targetBudget.headerPlaceholder"), { target: { value: "Before checkout" } });
    fireEvent.click(screen.getByRole("button", { name: "targetBudget.topUp" }));
    fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
    fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "100" } });
    ApiService.createKpayOrder.mockRejectedValueOnce(new Error("network lost"));
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await screen.findByText("kpayPayment.creationUncertain");
    const firstKey = ApiService.createKpayOrder.mock.calls[0][0].idempotencyKey;
    fireEvent.click(screen.getByRole("button", { name: "walletPage.closeCreditRequest" }));
    fireEvent.change(screen.getByPlaceholderText("targetBudget.headerPlaceholder"), { target: { value: "Edited after closing" } });
    await waitFor(async () => {
      const db = await openDB.mock.results[0].value;
      const saved = await db.get("drafts", sessionStorage.getItem(`flyerTopUp:${path}`));
      expect(saved.draft.leafletData.header).toBe("Edited after closing");
    });
    first.unmount();

    renderFlyer(path);
    await screen.findByDisplayValue("Edited after closing");
    fireEvent.click(screen.getByRole("button", { name: "kpayPayment.resume" }));
    ApiService.createKpayOrder.mockResolvedValueOnce({
      success: true, data: { paymentId: "order-1", status: "CREATION_UNKNOWN" },
    });
    ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "wallet_topup", status: "CREATION_UNKNOWN" } });
    fireEvent.click(screen.getByRole("button", { name: "kpayPayment.retryCreation" }));
    await screen.findByText("kpayPayment.review");
    expect(ApiService.createKpayOrder.mock.calls[1][0].idempotencyKey).toBe(firstKey);
    expect(sessionStorage.getItem("kpayTopUpAttemptV1")).toContain("order-1");
    fireEvent.click(screen.getByRole("button", { name: "walletPage.closeCreditRequest" }));
    expect(screen.getByText("kpayPayment.unresolved")).toBeInTheDocument();
  } finally {
    global.fetch = originalFetch;
  }
});

test("restores a direct-upload draft after returning to an old browser history entry", async () => {
  const originalFetch = global.fetch;
  const blob = new Blob(["flyer"], { type: "image/png" });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob });
  URL.createObjectURL = jest.fn(() => "blob:restored");
  URL.revokeObjectURL = jest.fn();
  try {
    await saveFlyerTopUp(path, "saved-draft", {
      leafletData: { coverPhoto: "blob:old-document", header: "Preserved flyer", targetBudget: { budget: 700 } },
      currentStep: 2, generatedHistory: [], isDirectUpload: true,
    });
    global.fetch.mockClear();
    global.fetch.mockImplementation(async (url) => {
      if (url === "blob:old-document") throw new TypeError("NetworkError when attempting to fetch resource");
      if (url === "blob:restored") return { ok: true, blob: async () => blob };
      throw new Error(`Unexpected fetch ${url}`);
    });
    window.history.replaceState({}, "", `${path}?language=zh_HK`);
    ApiService.createKpayOrder.mockResolvedValue({
      success: true, data: { paymentId: "order-2", status: "PENDING", checkoutUrl: "#checkout-2" },
    });
    renderFlyer({
      pathname: path, search: "?language=zh_HK",
      state: { isDirectUpload: true, uploadedImage: "blob:old-document" },
    });
    expect(await screen.findByDisplayValue("Preserved flyer")).toBeInTheDocument();
    expect(screen.getByText("blob:restored")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "targetBudget.topUp" }));
    fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
    fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await waitFor(() => expect(ApiService.createKpayOrder).toHaveBeenCalledTimes(1));
    expect(global.fetch).not.toHaveBeenCalledWith("blob:old-document");
  } finally {
    global.fetch = originalFetch;
  }
});

test("resumes a cancelled payment after browser back and starts a new checkout with the recovered image", async () => {
  const originalFetch = global.fetch;
  const blob = new Blob(["flyer"], { type: "image/png" });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob });
  URL.createObjectURL = jest.fn(() => "blob:restored");
  URL.revokeObjectURL = jest.fn();
  try {
    await saveFlyerTopUp(path, "saved-draft", {
      leafletData: { coverPhoto: "blob:old-document", header: "Preserved flyer", targetBudget: { budget: 700 } },
      currentStep: 2, generatedHistory: [], isDirectUpload: true,
    });
    saveTopUpAttempt({
      key: "cancelled-key", companyId: "company-1", path, amount: 50,
      paymentId: "order-1", checkoutStarted: true,
    });
    global.fetch.mockImplementation(async (url) => {
      if (url === "blob:restored") return { ok: true, blob: async () => blob };
      throw new TypeError("NetworkError when attempting to fetch resource");
    });
    window.history.replaceState({}, "", `${path}?language=zh_HK`);
    ApiService.getKpayOrder.mockResolvedValue({
      success: true, data: { purpose: "wallet_topup", status: "EXPIRED" },
    });
    ApiService.createKpayOrder.mockResolvedValue({
      success: true, data: { paymentId: "order-2", status: "PENDING", checkoutUrl: "#checkout-2" },
    });
    renderFlyer({
      pathname: path, search: "?language=zh_HK",
      state: { isDirectUpload: true, uploadedImage: "blob:old-document", creationDocumentId: "previous-document" },
    });
    expect(await screen.findByDisplayValue("Preserved flyer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "kpayPayment.resume" }));
    await screen.findByText("kpayPayment.failed");
    fireEvent.click(screen.getByRole("button", { name: "kpayPayment.dismiss" }));
    fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
    fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await waitFor(() => expect(ApiService.createKpayOrder).toHaveBeenCalledTimes(1));
    expect(ApiService.createKpayOrder.mock.calls[0][0].idempotencyKey).not.toBe("cancelled-key");
    expect(screen.getByText("blob:restored")).toBeInTheDocument();
    expect(sessionStorage.getItem(`flyerTopUp:${path}`)).toBe("saved-draft");
  } finally {
    global.fetch = originalFetch;
  }
});

test("starts another checkout if the current document's saved image URL has expired", async () => {
  const originalFetch = global.fetch;
  const blob = new Blob(["flyer"], { type: "image/png" });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob });
  try {
    renderFlyer({
      pathname: path,
      state: markNewFlyerCreation({ isDirectUpload: true, uploadedImage: "blob:original" }),
    });
    await screen.findByText("blob:original");
    fireEvent.change(screen.getByPlaceholderText("targetBudget.headerPlaceholder"), { target: { value: "Original flyer" } });
    fireEvent.click(screen.getByRole("button", { name: "targetBudget.topUp" }));
    fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
    fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "50" } });
    ApiService.createKpayOrder
      .mockResolvedValueOnce({ success: true, data: { paymentId: "order-1", status: "PENDING", checkoutUrl: "#checkout-1" } })
      .mockResolvedValueOnce({ success: true, data: { paymentId: "order-2", status: "PENDING", checkoutUrl: "#checkout-2" } });
    ApiService.getKpayOrder.mockResolvedValue({
      success: true, data: { purpose: "wallet_topup", status: "EXPIRED" },
    });
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await screen.findByText("kpayPayment.failed");
    global.fetch.mockRejectedValue(new TypeError("NetworkError when attempting to fetch resource"));
    fireEvent.click(screen.getByRole("button", { name: "kpayPayment.dismiss" }));
    fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
    await waitFor(() => expect(ApiService.createKpayOrder).toHaveBeenCalledTimes(2));
    expect(ApiService.createKpayOrder.mock.calls[1][0].idempotencyKey)
      .not.toBe(ApiService.createKpayOrder.mock.calls[0][0].idempotencyKey);
  } finally {
    global.fetch = originalFetch;
  }
});

test("a fresh upload in the current document does not restore an unrelated saved draft", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["saved"]) });
  try {
    await saveFlyerTopUp(path, "saved-draft", {
      leafletData: { coverPhoto: "blob:old", header: "Existing draft" }, currentStep: 2, isDirectUpload: true,
    });
    renderFlyer({
      pathname: path,
      state: markNewFlyerCreation({ isDirectUpload: true, uploadedImage: "blob:fresh-upload" }),
    });
    expect(await screen.findByText("blob:fresh-upload")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Existing draft")).not.toBeInTheDocument();
    expect(sessionStorage.getItem(`flyerTopUp:${path}`)).toBe("saved-draft");
  } finally {
    global.fetch = originalFetch;
  }
});

test("restores a QR draft instead of an old uploaded-file history entry", async () => {
  const route = "/flyer/create/qr";
  const savedFile = new File(["saved"], "saved.png", { type: "image/png" });
  const oldFile = new File(["old"], "old.png", { type: "image/png" });
  await saveFlyerTopUp(route, "qr-draft", {
    currentStep: 2,
    qrData: { coverPhoto: "https://example.com/saved.png", targetBudget: { budget: 1200 } },
    uploadedFile: savedFile,
    history: [],
    isFreeAttempt: false,
  });
  window.history.replaceState({}, "", route);
  render(<MemoryRouter initialEntries={[{
    pathname: route,
    state: { isDirectUpload: true, uploadedFile: oldFile, creationDocumentId: "previous-document" },
  }]}><FlyerTopUpReturn page={QRGeneration} /></MemoryRouter>);
  expect(await screen.findByRole("slider")).toHaveValue("1200");
  expect(screen.getByText("https://example.com/saved.png")).toBeInTheDocument();
});

test("a missing flyer draft reports the problem and still checks the returned payment", async () => {
  window.history.replaceState({}, "", path + search);
  ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "wallet_topup", status: "RECONCILIATION_REQUIRED" } });
  renderFlyer(path + search);
  expect(screen.getByRole("alert")).toHaveTextContent("kpayPayment.draftMissing");
  await screen.findByText("kpayPayment.review");
  expect(ApiService.getKpayOrder).toHaveBeenCalledWith("order-1", expect.objectContaining({ signal: expect.anything() }));
});

test("a checkout blocked by an earlier payment tracks that payment instead of creating another", async () => {
  window.history.replaceState({}, "", "/wallet");
  const error = Object.assign(new Error("Earlier payment unresolved"), {
    code: "KPAY_UNRESOLVED", data: { paymentId: "previous-order" },
  });
  ApiService.createKpayOrder.mockRejectedValueOnce(error);
  ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "wallet_topup", status: "RECONCILIATION_REQUIRED" } });
  render(<WalletPage />);
  fireEvent.click(screen.getByRole("button", { name: "Request Credit" }));
  fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: "credit_card" } });
  fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "100" } });
  fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
  await screen.findByText("kpayPayment.review");
  expect(screen.getByText("previous-order")).toBeInTheDocument();
  expect(ApiService.createKpayOrder).toHaveBeenCalledTimes(1);
});

test("confirmed bundle payment reports a wallet refresh failure instead of success", async () => {
  window.history.replaceState({}, "", "/wallet?kpayPurpose=bundle_purchase&kpayPaymentId=bundle-1");
  sessionStorage.setItem("kpayPending:bundle_purchase", "bundle-1");
  ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "bundle_purchase", status: "PAID" } });
  ApiService.getWalletTransactions.mockRejectedValue(new Error("transactions unavailable"));
  render(<WalletPage />);
  await screen.findByText("kpayPayment.refresh_error");
  expect(screen.queryByText("walletPage.kpayBundleSuccess")).not.toBeInTheDocument();
  expect(sessionStorage.getItem("kpayPending:bundle_purchase")).toBe("bundle-1");
});

test("a confirmed expired top-up can be dismissed before starting another", async () => {
  window.history.replaceState({}, "", "/wallet?kpayPurpose=wallet_topup&kpayPaymentId=order-1");
  saveTopUpAttempt({ key: "key", companyId: "company-1", path: "/wallet", amount: 100, paymentId: "order-1", checkoutStarted: true });
  ApiService.getKpayOrder.mockResolvedValue({ success: true, data: { purpose: "wallet_topup", status: "EXPIRED" } });
  render(<WalletPage />);
  await screen.findByText("kpayPayment.failed");
  fireEvent.click(screen.getByRole("button", { name: "kpayPayment.dismiss" }));
  expect(screen.getByLabelText("Request Amount (HKD)")).toBeInTheDocument();
  expect(sessionStorage.getItem("kpayTopUpAttemptV1")).toBeNull();
  expect(window.location.search).toBe("");
});
