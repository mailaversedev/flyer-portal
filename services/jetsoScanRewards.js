const { randomBytes, createHash } = require("node:crypto");

const JETSO_SCAN_POLICY = "qr_jetso_v1";
const SCAN_SESSIONS = "jetsoScanRewardSessions";
const SESSION_DURATION_MS = 10 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function getJetsoScanUrl(companyId, configuredOrigin = process.env.JETSO_SITE_URL) {
  const { origin, protocol } = new URL(configuredOrigin || "https://jetso.mailaverse.io");
  if (protocol !== "https:") throw new Error("JETSO_SITE_URL must use HTTPS");
  return `${origin}/companies/${encodeURIComponent(companyId)}`;
}

function isJetsoScanEligible(flyer, scannedValue, now = Date.now()) {
  return flyer?.type === "qr" &&
    flyer.rewardPolicy === JETSO_SCAN_POLICY &&
    flyer.status === "active" &&
    !flyer.noReward && Boolean(flyer.lottery) &&
    typeof flyer.companyId === "string" && flyer.companyId.length > 0 &&
    typeof scannedValue === "string" && scannedValue === flyer.website &&
    (!flyer.scheduledAt || Date.parse(flyer.scheduledAt) <= now);
}

const sessionId = (ticket) => createHash("sha256").update(ticket).digest("hex");

function parseScanClaim(claim) {
  if (typeof claim !== "string" || claim.length !== 87) return null;
  const [ticket, proof] = claim.split(".");
  return TOKEN.test(ticket) && TOKEN.test(proof) ? { ticket, proof } : null;
}

function isValidScanClaim(session, { userId, flyerId, proof }, now = Date.now()) {
  return Boolean(session &&
    session.userId === userId && session.flyerId === flyerId &&
    session.proof === proof && session.expiresAtMs > now);
}

async function beginJetsoScan(req, res, db) {
  res.set("Cache-Control", "no-store");
  if (!req.verifiedAppCheck) {
    return res.status(403).json({ success: false, message: "Open the flyer in the Mailaverse app" });
  }
  const { flyerId, scannedValue } = req.body || {};
  if (typeof flyerId !== "string" || !flyerId || flyerId.includes("/") || flyerId.length > 1500) {
    return res.status(400).json({ success: false, message: "A valid flyerId is required" });
  }
  const doc = await db.collection("flyers").doc(flyerId).get();
  const flyer = doc.exists ? doc.data() : null;
  if (!isJetsoScanEligible(flyer, scannedValue)) {
    return res.status(409).json({ success: false, message: "Flyer is no longer eligible for this scan reward" });
  }

  const ticket = randomBytes(32).toString("base64url");
  const proof = randomBytes(32).toString("base64url");
  const expiresAtMs = Date.now() + SESSION_DURATION_MS;
  await db.collection(SCAN_SESSIONS).doc(sessionId(ticket)).create({
    flyerId,
    userId: req.user.userId,
    companyId: flyer.companyId,
    website: flyer.website,
    proof,
    expiresAtMs,
    expiresAt: new Date(expiresAtMs),
  });
  return res.json({ success: true, ticket });
}

module.exports = {
  JETSO_SCAN_POLICY,
  SCAN_SESSIONS,
  getJetsoScanUrl,
  isJetsoScanEligible,
  sessionId,
  parseScanClaim,
  isValidScanClaim,
  beginJetsoScan,
};
