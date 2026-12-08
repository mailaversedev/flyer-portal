const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { buildSignatureText, getManagedOrderResult } = require("../services/kpayService");

test("managed-order result requests use the documented GET signature", async () => {
  const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const names = ["KPAY_MERCHANT_CODE", "KPAY_PRIVATE_KEY", "KPAY_PLATFORM_PUBLIC_KEY", "KPAY_PUBLIC_BASE_URL", "KPAY_API_BASE_URL", "KPAY_APP_ID"];
  const original = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const originalFetch = global.fetch;
  try {
    process.env.KPAY_MERCHANT_CODE = "merchant";
    process.env.KPAY_PRIVATE_KEY = keys.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
    process.env.KPAY_PLATFORM_PUBLIC_KEY = keys.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    process.env.KPAY_PUBLIC_BASE_URL = "https://portal.example";
    process.env.KPAY_API_BASE_URL = "https://payment.uat.kpay-group.com";
    process.env.KPAY_APP_ID = "app-id";
    global.fetch = async (url, options) => {
      const pathWithQuery = "/v1/managed/order/result?managedOutTradeNo=merchant-order";
      assert.equal(url, `https://payment.uat.kpay-group.com${pathWithQuery}`);
      assert.equal(options.method, "GET");
      const headers = options.headers;
      const text = buildSignatureText({
        method: "GET", pathWithQuery, timestamp: headers["K-Timestamp"],
        nonce: headers["K-Nonce-Str"], merchantCode: "merchant", appId: "app-id", body: "",
      });
      assert.equal(crypto.verify("RSA-SHA256", Buffer.from(text), keys.publicKey, Buffer.from(headers["K-Signature"], "base64")), true);
      return { ok: true, json: async () => ({ code: 10000, data: { managedOrderState: 1 } }) };
    };
    assert.deepEqual(await getManagedOrderResult("merchant-order"), { managedOrderState: 1 });
    global.fetch = async () => ({
      ok: true, status: 200, json: async () => ({ message: "訂單不存在" }),
    });
    await assert.rejects(getManagedOrderResult("merchant-order"), { code: "KPAY_ORDER_NOT_FOUND", gatewayStatus: 200 });
    global.fetch = async () => ({
      ok: false, status: 503, json: async () => ({ message: "Unavailable" }),
    });
    await assert.rejects(getManagedOrderResult("merchant-order"), { code: "KPAY_GATEWAY_ERROR", gatewayStatus: 503 });
  } finally {
    global.fetch = originalFetch;
    for (const name of names) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  }
});
