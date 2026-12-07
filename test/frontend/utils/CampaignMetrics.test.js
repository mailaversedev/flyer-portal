import { campaignCoupons, couponConversionRate, couponDownloadRate, formatRate, grabbedRate } from "../../../src/utils/CampaignMetrics";

test("grabbed rate uses the full claim limit, including one-user campaigns", () => {
  expect(formatRate(grabbedRate({ claims: 57, maxUsers: 57 }))).toBe("100.00%");
  expect(formatRate(grabbedRate({ claims: 1, maxUsers: 1 }))).toBe("100.00%");
  expect(formatRate(grabbedRate({ claims: 0, maxUsers: 1 }))).toBe("0.00%");
  expect(formatRate(grabbedRate({ claims: 0, maxUsers: 0 }))).toBe("-");
});

test("download rate sums downloads and allocated copies across coupons", () => {
  const coupons = [{ quantity: 100, downloadCount: 20 }, { quantity: 200, downloadCount: 40 }];
  expect(formatRate(couponDownloadRate(coupons))).toBe("20.00%");
  expect(formatRate(couponDownloadRate([{ quantity: 5, downloadCount: 0 }]))).toBe("0.00%");
  expect(formatRate(couponDownloadRate([...coupons, { quantity: null, downloadCount: 1 }]))).toBe("-");
  expect(formatRate(couponDownloadRate([]))).toBe("-");
  expect(campaignCoupons({ coupons: [], coupon: { couponType: "fixed", quantity: 10 } })).toHaveLength(1);
});

test("conversion uses distinct user counts and handles zero downloads", () => {
  expect(formatRate(couponConversionRate({ downloaders: 4, used: 1 }))).toBe("25.00%");
  expect(formatRate(couponConversionRate({ downloaders: 4, used: 0 }))).toBe("0.00%");
  expect(formatRate(couponConversionRate({ downloaders: 0, used: 0 }))).toBe("-");
  expect(formatRate(couponConversionRate(null))).toBe("-");
});
