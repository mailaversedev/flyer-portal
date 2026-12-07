import ApiService from "../../../src/services/ApiService";

afterEach(() => {
  jest.restoreAllMocks();
  delete global.fetch;
});

test("sends an encoded coupon ID and propagates the server conflict code", async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 409,
    statusText: "Conflict",
    json: async () => ({ message: "Linked", code: "COUPON_LINKED" }),
  });
  jest.spyOn(console, "error").mockImplementation(() => {});

  await expect(ApiService.deleteCompanyCoupon("coupon/id", "rev1")).rejects.toMatchObject({
    message: "Linked",
    code: "COUPON_LINKED",
  });
  const [url, options] = global.fetch.mock.calls[0];
  expect(url).toContain("/api/company/me/coupons/coupon%2Fid");
  expect(options.method).toBe("DELETE");
  expect(JSON.parse(options.body)).toEqual({ expectedUpdatedAt: "rev1" });
});
