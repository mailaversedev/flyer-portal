const { getDb } = require("../../config/firestore");
const admin = require("firebase-admin");

const { authenticateToken } = require("../auth");
const { INITIAL_COMPANY_TOKENS } = require("../../config/billingConfig");
const {
  createCompanyWallet,
  createCompanyWalletTransaction,
} = require("../../services/companyWalletService");
const authContext = require("../auth/context");

const db = getDb();

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET environment variable is required");
}

const normalizeEmail = (value = "") => value.trim().toLowerCase();
const isValidEmail = (value = "") => /\S+@\S+\.\S+/.test(value);

const JWT_OPTIONS = {
  expiresIn: "1h",
  issuer: "flyer-portal",
  audience: "flyer-portal-staff",
};

const ALLOWED_STAFF_ROLES = new Set(["staff", "admin"]);

module.exports = {
  db,
  JWT_SECRET,
  JWT_OPTIONS,
  normalizeEmail,
  isValidEmail,
  ALLOWED_STAFF_ROLES,
  authenticateToken,
  INITIAL_COMPANY_TOKENS,
  createCompanyWallet,
  createCompanyWalletTransaction,
  generateOtp: authContext.generateOtp,
  sendPasswordResetEmail: authContext.sendPasswordResetEmail,
  storePasswordResetOtp: authContext.storePasswordResetOtp,
  consumePasswordResetOtp: authContext.consumePasswordResetOtp,
  createRefreshSession: require("../auth/session").createRefreshSession,
  rotateRefreshSession: require("../auth/session").rotateRefreshSession,
  revokeRefreshSession: require("../auth/session").revokeRefreshSession,
  revokeAllRefreshSessions: require("../auth/session").revokeAllRefreshSessions,
};
