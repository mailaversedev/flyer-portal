import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import WalletKpayPayments, { useWalletKpay } from "../../src/pages/Wallet/WalletKpayPayments";
import CreditRequestModal from "../../src/pages/Wallet/CreditRequestModal";
import ApiService from "../../src/services/ApiService";
import { KPAY_CHECKOUT_TIMEOUT_MS } from "../../src/services/KpayCheckout";

const mockT = (key) => key;
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: mockT, i18n: { language: "en" } }) }));
jest.mock("../../src/services/ApiService", () => ({
  listKpayOrders: jest.fn(), getKpayOrder: jest.fn(), resumeKpayOrder: jest.fn(), createKpayOrder: jest.fn(),
  uploadFile: jest.fn(), submitCreditRequest: jest.fn(),
}));

const refreshWallet = jest.fn();
const payment = (paymentId, status, purpose = "wallet_topup") => ({ paymentId, status, purpose, amount: 100 });
const history = (orders = [], nextCursor = null) => ({ success: true, data: { orders, nextCursor } });
const response = (order) => ({ success: true, data: order });

function Harness() {
  const state = useWalletKpay({ refreshWallet });
  const location = useLocation();
  return <><span data-testid="search">{location.search}</span><WalletKpayPayments payment={state} /></>;
}

const renderWallet = (path = "/wallet") => render(<MemoryRouter initialEntries={[path]}><Harness /></MemoryRouter>);
const row = (id) => within(screen.getByText(id).closest("li"));

beforeEach(() => {
  jest.resetAllMocks();
  localStorage.setItem("user", JSON.stringify({ companyId: "company-1" }));
  sessionStorage.clear();
  window.history.replaceState({}, "", "/wallet");
  refreshWallet.mockResolvedValue(true);
  ApiService.listKpayOrders.mockResolvedValue(history());
});

test("uses server history without browser payment state and loads older payments", async () => {
  ApiService.listKpayOrders.mockResolvedValueOnce(history([
    payment("first-order", "PENDING"), payment("bundle-order", "PAID", "bundle_purchase"),
    payment("closed-order", "CANCELLED"),
  ], "page-2")).mockResolvedValueOnce(history([payment("older-order", "EXPIRED")]));
  renderWallet();
  await screen.findByText("first-order");
  expect(row("first-order").getByRole("button", { name: "walletKpay.resume" })).toBeEnabled();
  expect(row("bundle-order").getByText("walletKpay.status.PAID")).toBeInTheDocument();
  expect(row("bundle-order").queryByRole("button")).not.toBeInTheDocument();
  expect(row("closed-order").getByText("walletKpay.status.CANCELLED")).toBeInTheDocument();
  expect(row("closed-order").queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "walletPage.payWithKpay" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "walletKpay.more" }));
  await screen.findByText("older-order");
  expect(row("older-order").queryByRole("button")).not.toBeInTheDocument();
  expect(ApiService.listKpayOrders).toHaveBeenLastCalledWith("page-2", expect.objectContaining({ signal: expect.anything() }));
});

test("resumes the existing order without creating another order", async () => {
  const pending = payment("pending-order", "PENDING");
  ApiService.listKpayOrders.mockResolvedValue(history([pending]));
  ApiService.resumeKpayOrder.mockResolvedValue(response({ ...pending, checkoutUrl: "#existing-checkout" }));
  renderWallet();
  await screen.findByText("pending-order");
  fireEvent.click(row("pending-order").getByRole("button", { name: "walletKpay.resume" }));
  await waitFor(() => expect(window.location.hash).toBe("#existing-checkout"));
  expect(ApiService.resumeKpayOrder).toHaveBeenCalledWith("pending-order", expect.objectContaining({ signal: expect.anything() }));
  expect(ApiService.createKpayOrder).not.toHaveBeenCalled();
});

test("a resume that discovers expiration allows a different amount without redirecting", async () => {
  ApiService.listKpayOrders.mockResolvedValue(history([payment("expired-order", "PENDING")]));
  ApiService.resumeKpayOrder.mockResolvedValue(response(payment("expired-order", "EXPIRED")));
  renderWallet();
  await screen.findByText("expired-order");
  fireEvent.click(row("expired-order").getByRole("button", { name: "walletKpay.resume" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "walletPage.payWithKpay" })).toBeEnabled());
  expect(row("expired-order").getByText("walletKpay.status.EXPIRED")).toBeInTheDocument();
  expect(window.location.hash).toBe("");
});

test("checks a legacy return and distinguishes paid from a wallet refresh failure", async () => {
  ApiService.getKpayOrder.mockResolvedValue(response(payment("old-order", "PAID", "target_budget_direct")));
  refreshWallet.mockResolvedValueOnce(false);
  renderWallet("/wallet?kpayPaymentId=old-order");
  await screen.findByText("kpayPayment.refresh_error");
  expect(row("old-order").getByText("walletKpay.status.PAID")).toBeInTheDocument();
  expect(screen.queryByText("walletKpay.paid")).not.toBeInTheDocument();
  expect(row("old-order").queryByRole("button")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "walletKpay.refreshBalance" }));
  await screen.findByText("walletKpay.paid");
  expect(ApiService.getKpayOrder).toHaveBeenCalledWith("old-order", expect.objectContaining({ reconcile: true }));
  expect(ApiService.getKpayOrder).toHaveBeenCalledTimes(1);
  expect(refreshWallet).toHaveBeenCalledTimes(2);
});

test.each([
  ["KPAY_ORDER_NOT_FOUND", "walletKpay.orderNotFound", "check"],
  ["KPAY_ATTEMPT_UNVERIFIED", "walletKpay.attemptUnverified", "resume"],
])("%s keeps the payment retryable by status only", async (code, message, action) => {
  const pending = payment("pending-order", "PENDING");
  ApiService.listKpayOrders.mockResolvedValue(history([pending]));
  const request = action === "resume" ? ApiService.resumeKpayOrder : ApiService.getKpayOrder;
  request.mockRejectedValueOnce(Object.assign(new Error("Unconfirmed"), { code }));
  ApiService.getKpayOrder.mockResolvedValue(response(pending));
  renderWallet();
  await screen.findByText("pending-order");
  fireEvent.click(row("pending-order").getByRole("button", { name: `walletKpay.${action}` }));
  expect(await screen.findByText(message)).toHaveAttribute("role", "alert");
  expect(row("pending-order").queryByRole("button", { name: "walletKpay.resume" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "walletPage.payWithKpay" })).toBeDisabled();
  expect(window.location.hash).toBe("");
  fireEvent.click(row("pending-order").getByRole("button", { name: "walletKpay.check" }));
  await waitFor(() => expect(row("pending-order").getByRole("button", { name: "walletKpay.resume" })).toBeEnabled());
  expect(ApiService.createKpayOrder).not.toHaveBeenCalled();
});

test("a failed return remains retryable with its payment reference", async () => {
  ApiService.getKpayOrder.mockRejectedValueOnce(new Error("temporarily unavailable"))
    .mockResolvedValueOnce(response(payment("return-order", "CANCELLED")));
  renderWallet("/wallet?kpayPaymentId=return-order");
  await screen.findByText("kpayPayment.error");
  expect(screen.getByTestId("search")).toHaveTextContent("return-order");
  fireEvent.click(screen.getByRole("button", { name: "walletKpay.check" }));
  await waitFor(() => expect(screen.getByTestId("search")).toBeEmptyDOMElement());
  expect(row("return-order").getByText("walletKpay.status.CANCELLED")).toBeInTheDocument();
});

test("a hung status check times out without unlocking the pending order", async () => {
  const pending = payment("pending-order", "PENDING");
  ApiService.listKpayOrders.mockResolvedValue(history([pending]));
  ApiService.getKpayOrder.mockReturnValue(new Promise(() => {}));
  renderWallet();
  await screen.findByText("pending-order");
  jest.useFakeTimers();
  try {
    fireEvent.click(row("pending-order").getByRole("button", { name: "walletKpay.check" }));
    const signal = ApiService.getKpayOrder.mock.calls[0][1].signal;
    await act(async () => { jest.advanceTimersByTime(KPAY_CHECKOUT_TIMEOUT_MS); });
    expect(signal.aborted).toBe(true);
    expect(screen.getByText("kpayPayment.error")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "walletPage.payWithKpay" })).toBeDisabled();
    expect(row("pending-order").getByRole("button", { name: "walletKpay.check" })).toBeEnabled();
  } finally {
    jest.useRealTimers();
  }
});

test("retries a lost checkout response with the original key and amount", async () => {
  ApiService.createKpayOrder.mockRejectedValueOnce(new Error("response lost"))
    .mockResolvedValueOnce(response(payment("new-order", "CREATION_UNKNOWN")));
  renderWallet();
  await screen.findByText("walletKpay.empty");
  fireEvent.change(screen.getByLabelText("walletKpay.amount"), { target: { value: "50" } });
  fireEvent.click(screen.getByRole("button", { name: "walletPage.payWithKpay" }));
  await screen.findByText("walletKpay.creationError");
  fireEvent.change(screen.getByLabelText("walletKpay.amount"), { target: { value: "75" } });
  fireEvent.click(screen.getByRole("button", { name: "kpayPayment.retryCreation" }));
  await screen.findByText("new-order");
  expect(ApiService.createKpayOrder.mock.calls[1][0]).toEqual(ApiService.createKpayOrder.mock.calls[0][0]);
  expect(ApiService.createKpayOrder.mock.calls[1][0].amount).toBe(50);
});

test.each(["bank_transfer", "fps"])("manual request accepts a %s receipt and offers no card option", async (method) => {
  const onSuccess = jest.fn();
  ApiService.uploadFile.mockResolvedValue({ success: true, url: "/receipt.png" });
  ApiService.submitCreditRequest.mockResolvedValue({ success: true });
  render(<CreditRequestModal onClose={jest.fn()} onSuccess={onSuccess} />);
  expect(screen.getAllByRole("option").map((option) => option.value)).toEqual(["bank_transfer", "fps"]);
  fireEvent.change(screen.getByLabelText("Payment Method"), { target: { value: method } });
  fireEvent.change(screen.getByLabelText("Request Amount (HKD)"), { target: { value: "50" } });
  const receipt = new File(["receipt"], "receipt.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Upload Receipt"), { target: { files: [receipt] } });
  fireEvent.click(screen.getByRole("button", { name: "Submit Request" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(ApiService.uploadFile).toHaveBeenCalledWith(receipt, "receipts");
  expect(ApiService.submitCreditRequest).toHaveBeenCalledWith({ amount: 50, paymentMethod: method, receiptUrl: "/receipt.png" });
  expect(ApiService.createKpayOrder).not.toHaveBeenCalled();
});
