const KEY = "kpayTopUpAttemptV1";

export function readTopUpAttempt() {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const attempt = JSON.parse(raw);
    if (!attempt?.key || !attempt?.companyId || !attempt?.path || !attempt?.amount) {
      throw new Error("Invalid saved checkout attempt");
    }
    return attempt;
  } catch (error) {
    console.error("Could not read the saved KPay attempt:", error);
    return { invalid: true };
  }
}

export function saveTopUpAttempt(attempt) {
  sessionStorage.setItem(KEY, JSON.stringify(attempt));
}

export function clearTopUpAttempt() {
  sessionStorage.removeItem(KEY);
}
