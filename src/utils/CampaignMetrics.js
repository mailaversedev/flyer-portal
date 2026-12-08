export function grabbedRate(lottery) {
  const claims = Number(lottery?.claims);
  const maxUsers = Number(lottery?.maxUsers);
  return Number.isFinite(claims) && claims >= 0 && Number.isFinite(maxUsers) && maxUsers > 0
    ? (claims / maxUsers) * 100
    : null;
}

export function campaignCoupons(flyer) {
  if (Array.isArray(flyer.coupons) && flyer.coupons.length) return flyer.coupons;
  return flyer.coupon?.couponType ? [flyer.coupon] : [];
}

export function couponDownloadRate(coupons) {
  if (!coupons.length) return null;
  let downloads = 0;
  let quantity = 0;
  for (const coupon of coupons) {
    const available = Number(coupon.quantity);
    const count = Number(coupon.downloadCount ?? 0);
    if (!Number.isSafeInteger(available) || available <= 0 ||
        !Number.isSafeInteger(count) || count < 0) return null;
    quantity += available;
    downloads += count;
  }
  return (downloads / quantity) * 100;
}

export function couponConversionRate(engagement) {
  if (!engagement || engagement.downloaders <= 0) return null;
  return (engagement.used / engagement.downloaders) * 100;
}

export function formatRate(rate) {
  return rate == null || !Number.isFinite(rate) ? "-" : `${rate.toFixed(2)}%`;
}

export function formatCostPerGrab(budget, reach) {
  if (budget == null || budget === "" || reach == null || reach === "") return "-";
  const amount = Number(budget);
  const count = Number(reach);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(count) || count <= 0) return "-";
  return `HK$${(amount / count).toFixed(2)}`;
}
