const { getAppCheck } = require("firebase-admin/app-check");

function createAppCheckMonitor({
  verifyToken = (token) => getAppCheck().verifyToken(token),
  log = (entry) => console.info(JSON.stringify(entry)),
  verificationTimeoutMs = 3000,
} = {}) {
  return async (req, res, next) => {
    const token = req.get("X-Firebase-AppCheck");
    const mobileClaim = req.get("X-Mailaverse-Client") === "mobile";
    if (!token && !mobileClaim) return next();

    const entry = {
      event: "app_check_monitor",
      client: mobileClaim ? "mobile-claimed" : "other",
      method: req.method,
    };

    if (!token) {
      log({ ...entry, outcome: "missing" });
      return next();
    }

    let timer;
    try {
      const decoded = await Promise.race([
        Promise.resolve().then(() => verifyToken(token)),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(Object.assign(new Error("App Check verification timed out"), {
              code: "verification-timeout",
            }));
          }, verificationTimeoutMs);
        }),
      ]);
      req.verifiedAppCheck = true;
      log({ ...entry, outcome: "verified", appId: decoded.app_id });
    } catch (error) {
      log({
        ...entry,
        outcome: "verification_failed",
        errorCode: typeof error?.code === "string" ? error.code : "unknown",
      });
    } finally {
      clearTimeout(timer);
    }
    return next();
  };
}

module.exports = { createAppCheckMonitor };
