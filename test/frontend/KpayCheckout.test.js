import ApiService from "../../src/services/ApiService";
import { createKpayCheckout, KPAY_CHECKOUT_TIMEOUT_MS } from "../../src/services/KpayCheckout";

jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: { createKpayOrder: jest.fn() },
}));

afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

test("a hung checkout request is aborted and returns an error", async () => {
  jest.useFakeTimers();
  ApiService.createKpayOrder.mockReturnValue(new Promise(() => {}));
  const pending = createKpayCheckout({ idempotencyKey: "same-attempt" });
  const signal = ApiService.createKpayOrder.mock.calls[0][1].signal;
  expect(signal.aborted).toBe(false);
  const result = expect(pending).rejects.toThrow("timed out");
  jest.advanceTimersByTime(KPAY_CHECKOUT_TIMEOUT_MS);
  await result;
  expect(signal.aborted).toBe(true);
});
