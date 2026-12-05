const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { isValidOptionalPhoneNumber } = require("./phoneNumber");

module.exports = function createRegisterRouter(context) {
  const {
    db,
    JWT_SECRET,
    JWT_OPTIONS,
    LEGACY_JWT_OPTIONS,
    ROTATING_SESSION_MODE,
    normalizeEmail,
    isValidEmail,
    findUserByEmail,
    createRefreshSession,
  } = context;

  const router = express.Router();

  router.post("/register", async (req, res) => {
    try {
      const { username, password, email, phoneNumber, sessionMode } = req.body;
      const usesRotatingSession = sessionMode === ROTATING_SESSION_MODE;
      const normalizedUsername = username?.trim();
      const normalizedEmail = normalizeEmail(email);

      if (!normalizedUsername || !password || !normalizedEmail) {
        return res.status(400).json({
          success: false,
          message: "Username, email, and password are required",
        });
      }

      if (!isValidEmail(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: "A valid email address is required",
        });
      }

      if (
        phoneNumber !== undefined &&
        !isValidOptionalPhoneNumber(phoneNumber)
      ) {
        return res.status(400).json({
          success: false,
          message: "Phone number must include a country code and contain at most 15 digits",
        });
      }

      if (password.length < 6) {
        return res.status(400).json({
          success: false,
          message: "Password must be at least 6 characters long",
        });
      }

      const existingUserQuery = await db
        .collection("users")
        .where("username", "==", normalizedUsername)
        .limit(1)
        .get();

      if (!existingUserQuery.empty) {
        return res.status(409).json({
          success: false,
          message: "Username already exists",
        });
      }

      const existingEmailUser = await findUserByEmail(normalizedEmail);

      if (existingEmailUser) {
        return res.status(409).json({
          success: false,
          message: "Email already exists",
        });
      }

      const saltRounds = 12;
      const hashedPassword = await bcrypt.hash(password, saltRounds);

      const userData = {
        username: normalizedUsername,
        email: normalizedEmail,
        ...(phoneNumber?.trim() ? { phoneNumber: phoneNumber.trim() } : {}),
        password: hashedPassword,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isActive: true,
      };

      const timestamp = new Date().toISOString();

      const result = await db.runTransaction(async (transaction) => {
        const userRef = db.collection("users").doc();
        transaction.set(userRef, userData);

        const walletData = {
          userId: userRef.id,
          username: userData.username,
          email: userData.email,
          balance: 0,
          currency: "TOKEN",
          createdAt: timestamp,
          updatedAt: timestamp,
          isActive: true,
          version: 1,
        };

        const walletRef = db.collection("wallets").doc();
        transaction.set(walletRef, walletData);

        return { userId: userRef.id, walletId: walletRef.id };
      });

      const tokenPayload = {
        userId: result.userId,
        username: userData.username,
        locale: null,
      };

      const token = jwt.sign(
        tokenPayload,
        JWT_SECRET,
        usesRotatingSession ? JWT_OPTIONS : LEGACY_JWT_OPTIONS,
      );
      const session = usesRotatingSession
        ? await createRefreshSession({
            db,
            userId: result.userId,
            subjectType: "user",
            rollingDays: 30,
            absoluteDays: 90,
            metadata: { userAgent: req.get("user-agent") || null },
          })
        : null;

      res.status(201).json({
        success: true,
        message: "User registered successfully and wallet created",
        data: {
          token,
          ...(session
            ? {
                refreshToken: session.refreshToken,
                refreshTokenExpiresAt: session.expiresAt,
              }
            : {}),
          user: tokenPayload,
        },
      });
    } catch (error) {
      console.error("Error registering user:", error);
      res.status(500).json({
        success: false,
        message: "Internal server error during registration",
        error: error.message,
      });
    }
  });

  return router;
};
