const { FieldValue } = require("firebase-admin/firestore");
const { getDb } = require("../config/firestore");
const express = require("express");
const { v4: uuidv4 } = require("uuid");

const { authenticateToken } = require("./auth");
const { calculateLotteryMetricsFromHkd } = require("../config/lotteryConfig");
const {
  JETSO_SCAN_POLICY, SCAN_SESSIONS, isJetsoScanEligible, sessionId,
  parseScanClaim, isValidScanClaim, beginJetsoScan,
} = require("../services/jetsoScanRewards");

const router = express.Router();
const db = getDb();

// GET /api/lottery/stream - SSE endpoint for real-time lottery updates
router.get("/stream", (req, res) => {
  const flyerId = req.query.flyerId;
  if (!flyerId) {
    return res.status(400).send("flyerId is required");
  }

  // SSE Headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders(); // flush the headers to establish SSE with client

  // Send initial connection message
  res.write(`data: ${JSON.stringify({ type: "connected", flyerId })}\n\n`);

  // Listen to Firestore changes in real-time
  // We listen to the specific lottery document for this flyer
  const unsubscribe = db
    .collection("lottery")
    .doc(flyerId)
    .onSnapshot(
      (doc) => {
        if (doc.exists) {
          const data = doc.data();
          // Send update to client
          res.write(`data: ${JSON.stringify(data)}\n\n`);
        } else {
          // If doc doesn't exist yet (no claims), send empty state or specific message
          res.write(
            `data: ${JSON.stringify({
              claims: 0,
              remaining: null,
              message: "No lottery state yet",
            })}\n\n`,
          );
        }
      },
      (error) => {
        console.error(`Firestore stream error for flyer ${flyerId}:`, error);
        res.write(
          `event: error\ndata: ${JSON.stringify({
            message: "Stream error",
          })}\n\n`,
        );
      },
    );

  // Cleanup on client disconnect
  req.on("close", () => {
    // console.log(`Client disconnected from stream for flyer ${flyerId}`);
    unsubscribe();
  });
});

// GET /api/lottery - Lottery endpoint (idempotent per user, fluctuating reward, pool depletion)
// Requires ?flyerId=xxx as query params. userId is extracted from the token.
async function claimLottery(req, res) {
  try {
    const userId = req.user.userId;
    const flyerId = req.query.flyerId;
    if (!flyerId) {
      return res
        .status(400)
        .json({ success: false, message: "flyerId is required" });
    }

    // Retrieve flyer for event/lottery parameters
    const flyerDoc = await db.collection("flyers").doc(flyerId).get();
    if (!flyerDoc.exists) {
      return res
        .status(404)
        .json({ success: false, message: "Flyer not found" });
    }

    const flyer = flyerDoc.data();
    let jetsoClaim;
    if (flyer.rewardPolicy === JETSO_SCAN_POLICY) {
      res.set("Cache-Control", "no-store");
      jetsoClaim = req.method === "POST" && req.verifiedAppCheck && parseScanClaim(req.body?.jetsoClaim);
      if (!jetsoClaim) {
        return res.status(403).json({ success: false, message: "Claim your scan reward from the Jetso company page in the Mailaverse app" });
      }
    } else if (req.body?.jetsoClaim !== undefined) {
      return res.status(403).json({ success: false, message: "Invalid Jetso scan reward claim" });
    }

    if (flyer?.rewardPolicy === "event_checkin_v1") {
      return res.status(409).json({
        success: false,
        message: "Event rewards are available only through attendance confirmation",
      });
    }
    if (flyer?.rewardPolicy === "qr_scan_v1") {
      if (req.method !== "POST" || typeof req.body?.scannedValue !== "string" ||
          typeof flyer.website !== "string" || req.body.scannedValue !== flyer.website) {
        return res.status(403).json({ success: false, message: "Scan the QR code for this flyer to claim its reward" });
      }
      if (flyer.scheduledAt && Date.parse(flyer.scheduledAt) > Date.now()) {
        return res.status(409).json({ success: false, message: "Flyer is not yet available" });
      }
    }

    if (flyer?.status !== "active") {
      return res.status(200).json({
        success: false,
      });
    }

    if (flyer?.noReward || !flyer?.lottery) {
      return res.status(409).json({
        success: false,
        message: "Rewards are disabled for this flyer",
      });
    }

    // Use flyer fields or fallback to defaults
    const poolHkd = flyer?.targetBudget?.budget || 5000;
    const { pool, lotteryMoney, maxUsers, avgMoneyPerUser, mailcoinHkdRate } =
      calculateLotteryMetricsFromHkd(poolHkd, flyer?.companyNature);

    // --- Firestore collections ---
    const lotteryStateRef = db.collection("lottery").doc(flyerId);
    const userClaimsRef = db
      .collection("lottery")
      .doc(flyerId)
      .collection("claims")
      .doc(userId);

    const flyerRef = db.collection("flyers").doc(flyerId);

    // Find user's wallet
    const walletQuery = await db
      .collection("wallets")
      .where("userId", "==", userId)
      .limit(1)
      .get();

    if (walletQuery.empty) {
      return res.status(404).json({
        success: false,
        message: "User wallet not found",
      });
    }
    const walletRef = walletQuery.docs[0].ref;

    // --- Transaction for idempotency and atomicity ---
    const result = await db.runTransaction(async (transaction) => {
      if (jetsoClaim) {
        const currentFlyer = await transaction.get(flyerRef);
        const sessionDoc = await transaction.get(db.collection(SCAN_SESSIONS).doc(sessionId(jetsoClaim.ticket)));
        const current = currentFlyer.exists ? currentFlyer.data() : null;
        const session = sessionDoc.exists ? sessionDoc.data() : null;
        if (!isValidScanClaim(session, { userId, flyerId, proof: jetsoClaim.proof }) ||
            session.companyId !== current?.companyId || !isJetsoScanEligible(current, session.website)) {
          throw Object.assign(new Error("Flyer is no longer eligible for this scan reward"), { status: 409 });
        }
      }
      if (flyer.rewardPolicy === "qr_scan_v1") {
        const currentFlyer = await transaction.get(flyerRef);
        const current = currentFlyer.exists ? currentFlyer.data() : null;
        if (!current || current.status !== "active" || current.noReward ||
            current.rewardPolicy !== "qr_scan_v1" || current.website !== req.body.scannedValue ||
            (current.scheduledAt && Date.parse(current.scheduledAt) > Date.now())) {
          throw Object.assign(new Error("Flyer is no longer eligible for this scan reward"), { status: 409 });
        }
      }
      // 1. Check if user already claimed
      const userClaimDoc = await transaction.get(userClaimsRef);
      if (userClaimDoc.exists) {
        // Already claimed, return previous result
        const data = userClaimDoc.data();
        const effectiveMaxUsers = Math.max(
          1,
          Math.floor(data.maxUsers || maxUsers),
        );
        const effectiveAvgMoneyPerUser = Math.max(
          0,
          Math.floor(data.avgMoneyPerUser || avgMoneyPerUser),
        );
        return {
          success: true,
          message: "Already claimed",
          ...data,
          avgMoneyPerUser: effectiveAvgMoneyPerUser,
          maxUsers: effectiveMaxUsers,
          unit: "mailcoin",
          mailcoinHkdRate,
        };
      }

      // 2. Get or initialize lottery state
      let lotteryStateDoc = await transaction.get(lotteryStateRef);
      let state;
      if (!lotteryStateDoc.exists) {
        // First claim, initialize state
        state = {
          pool,
          lotteryMoney,
          maxUsers,
          claims: 0,
          remaining: lotteryMoney,
          unit: "mailcoin",
          mailcoinHkdRate,
        };
        // We must perform the write later, after all reads
      } else {
        state = lotteryStateDoc.data();
      }

      state.claims = Math.max(0, Math.floor(state.claims || 0));
      state.maxUsers = Math.max(1, Math.floor(state.maxUsers || maxUsers));
      state.lotteryMoney = Math.max(
        0,
        Math.floor(state.lotteryMoney || lotteryMoney),
      );
      state.remaining = Math.max(0, Math.floor(state.remaining || 0));

      const effectiveAvgMoneyPerUser = Math.max(
        0,
        Math.floor(state.lotteryMoney / state.maxUsers),
      );

      // 3. Check if pool is depleted or max users reached
      if (state.claims >= state.maxUsers || state.remaining <= 0) {
        return {
          success: false,
          message: "All lottery rewards have been claimed",
          avgMoneyPerUser: effectiveAvgMoneyPerUser,
          maxUsers: state.maxUsers,
          unit: "mailcoin",
          mailcoinHkdRate,
        };
      }

      // 7. Get user wallet (READ)
      const walletDoc = await transaction.get(walletRef);
      if (!walletDoc.exists) {
        throw Object.assign(new Error("User wallet not found"), { status: 404 });
      }

      const date = new Date();
      const year = date.getFullYear();
      const month = date.getMonth() + 1; // 1-12
      const statsDocId = `${year}-${String(month).padStart(2, "0")}`;

      // 8. Get Company Statistics (READ)
      let statsRef;
      let statsDoc;
      if (flyer.companyId) {
        statsRef = db
          .collection("companies")
          .doc(flyer.companyId)
          .collection("statistics")
          .doc(statsDocId);

        statsDoc = await transaction.get(statsRef);
      }

      // 8.1 Get User Statistics (READ)
      const userStatsRef = db
        .collection("users")
        .doc(userId)
        .collection("statistics")
        .doc(statsDocId);
      const userStatsDoc = await transaction.get(userStatsRef);

      // --- ALL READS COMPLETE, START WRITES ---

      // 2b. Initialize lottery state if needed (WRITE)
      if (!lotteryStateDoc.exists) {
        transaction.set(lotteryStateRef, state);
      }

      // 4. Calculate reward for this user
      let reward;
      if (state.claims === state.maxUsers - 1) {
        // Last user gets all remaining
        reward = state.remaining;
      } else {
        // Fluctuate +-50% of average in integer mailcoin, bounded by remaining
        const min = Math.max(0, Math.floor(effectiveAvgMoneyPerUser * 0.5));
        const max = Math.min(
          state.remaining,
          Math.floor(effectiveAvgMoneyPerUser * 1.5),
        );
        if (max <= min) {
          reward = Math.min(state.remaining, min);
        } else {
          reward = Math.floor(Math.random() * (max - min + 1)) + min;
        }
      }

      // 5. Update state (WRITE)
      const newClaims = state.claims + 1;
      const newRemaining = Math.max(0, state.remaining - reward);
      transaction.update(lotteryStateRef, {
        claims: newClaims,
        remaining: newRemaining,
      });

      // 6. Record user claim (WRITE)
      const claimData = {
        userId,
        flyerId,
        reward,
        claimedAt: new Date().toISOString(),
        claimNumber: newClaims,
        avgMoneyPerUser: effectiveAvgMoneyPerUser,
        maxUsers: state.maxUsers,
        remainingAfter: newRemaining,
        unit: "mailcoin",
        mailcoinHkdRate,
      };
      transaction.set(userClaimsRef, claimData);

      // 7b. Update user wallet (WRITE)
      if (walletDoc.exists) {
        const currentBalance = walletDoc.data().balance || 0;
        const newBalance = currentBalance + reward;
        const timestamp = new Date().toISOString();

        transaction.update(walletRef, {
          balance: newBalance,
          updatedAt: timestamp,
        });

        // Create transaction record
        const transactionId = uuidv4();
        const transactionData = {
          transactionId: transactionId,
          userId: userId,
          walletId: walletDoc.id,
          type: "ADD",
          amount: reward,
          previousBalance: currentBalance,
          newBalance: newBalance,
          description: flyer.header,
          status: "COMPLETED",
          createdAt: timestamp,
          updatedAt: timestamp,
          metadata: {
            source: "flyer_lottery",
            type: flyer.type || "unknown",
            id: flyerId,
            companyIcon: flyer.companyIcon || null,
          },
        };

        const txRef = db.collection("transactions").doc();
        transaction.set(txRef, transactionData);
      }

      // 8b. Update Company Statistics (WRITE)
      if (flyer.companyId && statsRef) {
        if (statsDoc.exists) {
          transaction.update(statsRef, {
            claimCount: FieldValue.increment(1),
            totalReward: FieldValue.increment(reward),
            updatedAt: new Date().toISOString(),
          });
        } else {
          transaction.set(statsRef, {
            year,
            month,
            claimCount: 1,
            totalReward: reward,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
      }

      // 8c. Update User Statistics (WRITE)
      const flyerType = flyer.type || "unknown";
      if (userStatsDoc.exists) {
        transaction.update(userStatsRef, {
          claimCount: FieldValue.increment(1),
          totalReward: FieldValue.increment(reward),
          [`flyerTypes.${flyerType}`]: FieldValue.increment(1),
          updatedAt: new Date().toISOString(),
        });
      } else {
        transaction.set(userStatsRef, {
          year,
          month,
          claimCount: 1,
          totalReward: reward,
          flyerTypes: {
            [flyerType]: 1,
          },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }

      // 8d. Update Flyer Document to reflect latest lottery state (WRITE)
      // This allows the main feed/dashboard to see updated numbers without querying the lottery collection
      transaction.update(flyerRef, {
        "lottery.claims": newClaims,
        "lottery.remaining": newRemaining,
        // Optional: you might want to update updatedAt or similar
        updatedAt: new Date().toISOString(),
      });

      // 9. Respond
      return {
        success: true,
        ...claimData,
      };
    });
    return res.status(200).json(result);
  } catch (error) {
    if (
      (error?.status === 409 && error.message === "Flyer is no longer eligible for this scan reward") ||
      (error?.status === 404 && error.message === "User wallet not found")
    ) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error("Lottery error:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

router.post("/jetso-scan", authenticateToken, async (req, res) => {
  try {
    return await beginJetsoScan(req, res, db);
  } catch (error) {
    console.error("Unable to start Jetso scan reward:", error);
    return res.status(500).json({ success: false, message: "Unable to start Jetso scan reward" });
  }
});
router.get("/", authenticateToken, claimLottery);
router.post("/", authenticateToken, claimLottery);

module.exports = router;
