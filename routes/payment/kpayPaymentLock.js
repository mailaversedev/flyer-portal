const crypto = require("crypto");

const paymentLockId = (companyId, purpose) =>
  crypto.createHash("sha256").update(`${companyId}:${purpose}`).digest("hex");

module.exports = { paymentLockId };
