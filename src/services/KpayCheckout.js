import ApiService from "./ApiService";

export const KPAY_CHECKOUT_TIMEOUT_MS = 15000;

export async function createKpayCheckout(payload) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      ApiService.createKpayOrder(payload, { signal: controller.signal }),
      new Promise((_, reject) => {
        timer = window.setTimeout(() => {
          controller.abort();
          reject(new Error("KPay checkout request timed out"));
        }, KPAY_CHECKOUT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}
