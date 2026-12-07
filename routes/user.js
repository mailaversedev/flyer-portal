const { FieldValue } = require("firebase-admin/firestore");
const { getDb } = require("../config/firestore");
const express = require("express");
const bcrypt = require("bcryptjs");
const { isValidOptionalPhoneNumber } = require("./auth/phoneNumber");

const router = express.Router();
const db = getDb();
const ONBOARDING_GIFT_TOKENS = 50;
const ONBOARDING_GIFT_SOURCE = "onboarding_gift";
const ONBOARDING_GIFT_GRANTED_FIELD = "onboardingGiftGrantedAt";

// GET /profile - Get user profile
router.get("/profile", async (req, res) => {
  try {
    const userDoc = await db.collection("users").doc(req.user.userId).get();

    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const userData = userDoc.data();

    // Return user profile (without password)
    res.status(200).json({
      success: true,
      data: {
        id: userDoc.id,
        username: userData.username,
        phoneNumber: userData.phoneNumber,
        displayName: userData.displayName,
        createdAt: userData.createdAt,
        isActive: userData.isActive,
        location: userData.location,
        profile: userData.profile || {},
      },
    });
  } catch (error) {
    console.error("Error fetching user profile:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

// PUT /profile - Update user profile
router.put("/profile", async (req, res) => {
  try {
    const { userId } = req.user;
    const { displayName, phoneNumber, ...profileData } = req.body;

    if (phoneNumber !== undefined && !isValidOptionalPhoneNumber(phoneNumber)) {
      return res.status(400).json({
        success: false,
        message: "Phone number must include a country code and contain at most 15 digits",
      });
    }

    const userRef = db.collection("users").doc(userId);
    const timestamp = new Date().toISOString();

    await db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);

      if (!userDoc.exists) {
        throw new Error("__USER_NOT_FOUND__");
      }

      const userData = userDoc.data() || {};

      const updates = {
        updatedAt: timestamp,
        profile: profileData,
      };

      if (displayName) {
        updates.displayName = displayName;
      }
      if (phoneNumber !== undefined) {
        updates.phoneNumber = phoneNumber.trim();
      }

      const walletQuery = db
        .collection("wallets")
        .where("userId", "==", userId)
        .limit(1);
      const walletSnapshot = await transaction.get(walletQuery);

      if (walletSnapshot.empty) {
        throw new Error("__WALLET_NOT_FOUND__");
      }

      const userTransactionsQuery = db
        .collection("transactions")
        .where("userId", "==", userId);
      const userTransactionsSnapshot = await transaction.get(userTransactionsQuery);
      const onboardingGiftTransaction = userTransactionsSnapshot.docs.find(
        (transactionDoc) =>
          transactionDoc.data()?.metadata?.source === ONBOARDING_GIFT_SOURCE,
      );
      const hasOnboardingGift = Boolean(
        userData[ONBOARDING_GIFT_GRANTED_FIELD] || onboardingGiftTransaction,
      );

      const walletDoc = walletSnapshot.docs[0];
      const walletRef = walletDoc.ref;

      if (!hasOnboardingGift) {
        const walletData = walletDoc.data() || {};
        const previousBalance = Number(walletData.balance) || 0;
        const previousVersion = Number(walletData.version) || 0;
        const updatedBalance = previousBalance + ONBOARDING_GIFT_TOKENS;

        transaction.update(walletRef, {
          balance: updatedBalance,
          updatedAt: timestamp,
          version: previousVersion + 1,
        });

        const transactionRef = db.collection("transactions").doc();
        transaction.set(transactionRef, {
          transactionId: transactionRef.id,
          userId,
          walletId: walletDoc.id,
          type: "ADD",
          amount: ONBOARDING_GIFT_TOKENS,
          previousBalance,
          newBalance: updatedBalance,
          description: "Onboarding gift",
          status: "COMPLETED",
          createdAt: timestamp,
          updatedAt: timestamp,
          metadata: {
            source: ONBOARDING_GIFT_SOURCE,
          },
        });

        updates[ONBOARDING_GIFT_GRANTED_FIELD] = timestamp;
      } else if (
        !userData[ONBOARDING_GIFT_GRANTED_FIELD] &&
        onboardingGiftTransaction
      ) {
        updates[ONBOARDING_GIFT_GRANTED_FIELD] =
          onboardingGiftTransaction.data()?.createdAt || timestamp;
      }

      transaction.set(userRef, updates, { merge: true });
    });

    res.status(200).json({
      success: true,
      message: "User profile updated successfully",
    });
  } catch (error) {
    if (error.message === "__USER_NOT_FOUND__") {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (error.message === "__WALLET_NOT_FOUND__") {
      return res.status(409).json({
        success: false,
        message: "User wallet not found",
      });
    }

    console.error("Error updating user profile:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

// PUT /password - Change the authenticated user's password
router.put("/password", async (req, res) => {
  try {
    const { userId } = req.user;
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Current password and new password are required",
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters long",
      });
    }

    const userRef = db.collection("users").doc(userId);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const userData = userDoc.data();
    const isCurrentPasswordValid = await bcrypt.compare(
      currentPassword,
      userData.password,
    );

    if (!isCurrentPasswordValid) {
      return res.status(401).json({
        success: false,
        message: "Current password is incorrect",
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await userRef.update({
      password: hashedPassword,
      updatedAt: new Date().toISOString(),
    });

    return res.status(200).json({
      success: true,
      message: "Password updated successfully",
    });
  } catch (error) {
    console.error("Error updating user password:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

// DELETE /delete - Delete user account and all related data
router.delete("/delete", async (req, res) => {
  try {
    const userId = req.user.userId;
    const batchSize = 500;

    // Helper function to delete documents in batches
    const deleteQueryBatch = async (query, resolve) => {
      const snapshot = await query.limit(batchSize).get();

      if (snapshot.empty) {
        // When there are no documents left, we are done
        resolve();
        return;
      }

      const batch = db.batch();
      snapshot.docs.forEach((doc) => {
        batch.delete(doc.ref);
      });
      await batch.commit();

      // Recurse on the next process tick, to avoid stack overflow
      process.nextTick(() => {
        deleteQueryBatch(query, resolve);
      });
    };

    // 1. Delete User Document
    await db.collection("users").doc(userId).delete();

    // 2. Delete Wallet
    const walletQuery = db.collection("wallets").where("userId", "==", userId);
    await new Promise((resolve, reject) => {
      deleteQueryBatch(walletQuery, resolve).catch(reject);
    });

    // 3. Delete Transactions
    const transactionsQuery = db
      .collection("transactions")
      .where("userId", "==", userId);
    await new Promise((resolve, reject) => {
      deleteQueryBatch(transactionsQuery, resolve).catch(reject);
    });

    // 4. Delete Flyers (if any created by user)
    const flyersQuery = db.collection("flyers").where("userId", "==", userId);
    await new Promise((resolve, reject) => {
      deleteQueryBatch(flyersQuery, resolve).catch(reject);
    });

    // 5. Delete Claims (Collection Group)
    // Note: This requires a composite index on claims collection for userId
    const claimsQuery = db
      .collectionGroup("claims")
      .where("userId", "==", userId);
    await new Promise((resolve, reject) => {
      deleteQueryBatch(claimsQuery, resolve).catch(reject);
    });

    res.status(200).json({
      success: true,
      message: "User account and related data deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting user account:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error during account deletion",
      error: error.message,
    });
  }
});

// POST /device-token - Register a device token for push notifications
router.post("/device-token", async (req, res) => {
  try {
    const { token } = req.body;
    const { userId } = req.user;

    if (!token) {
      return res.status(400).json({
        success: false,
        message: "Device token is required",
      });
    }

    // Add token to user's fcmTokens array
    await db
      .collection("users")
      .doc(userId)
      .update({
        fcmTokens: FieldValue.arrayUnion(token),
        updatedAt: new Date().toISOString(),
      });

    res.status(200).json({
      success: true,
      message: "Device token registered successfully",
    });
  } catch (error) {
    console.error("Error registering device token:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

// PUT /location - Update user location information
router.put("/location", async (req, res) => {
  try {
    const { userId } = req.user;
    const { addressType, countryCity, district, buildingEstate } = req.body;

    // Validate inputs
    if (!addressType && !countryCity && !district && !buildingEstate) {
      return res.status(400).json({
        success: false,
        message: "At least one location field must be provided",
      });
    }

    const updates = {
      updatedAt: new Date().toISOString(),
      location: {
        addressType,
        countryCity,
        district,
        buildingEstate,
      },
    };

    // Update user document (merge true enables partial update of nested location object)
    await db.collection("users").doc(userId).set(updates, { merge: true });

    res.status(200).json({
      success: true,
      message: "User location updated successfully",
    });
  } catch (error) {
    console.error("Error updating user location:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

// GET /statistics - Get user statistics
router.get("/statistics", async (req, res) => {
  try {
    const { userId } = req.user;
    const { year } = req.query;

    let query = db.collection("users").doc(userId).collection("statistics");

    if (year) {
      query = query.where("year", "==", parseInt(year));
    }

    const snapshot = await query.get();

    let totalClaimCount = 0;
    let totalReward = 0;
    const flyerTypes = {};
    const monthlyStats = [];

    snapshot.forEach((doc) => {
      const data = doc.data();
      totalClaimCount += data.claimCount || 0;
      totalReward += data.totalReward || 0;

      // Aggregate flyer types
      if (data.flyerTypes) {
        Object.entries(data.flyerTypes).forEach(([type, count]) => {
          flyerTypes[type] = (flyerTypes[type] || 0) + count;
        });
      }

      monthlyStats.push({
        id: doc.id,
        ...data,
      });
    });

    res.status(200).json({
      success: true,
      data: {
        totalClaimCount,
        totalReward,
        flyerTypes,
        monthlyStats,
      },
    });
  } catch (error) {
    console.error("Error fetching user statistics:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

module.exports = router;
