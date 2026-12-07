const { getFlyerCoupons, claimDocumentId } = require("./flyerCoupons");
const { normalizeCompanyCouponEntry } = require("./companyCouponLibrary");

const TEXT_FIELDS = [
  "termsConditions", "expiredDate", "discountValue", "itemDescription", "promotionCode",
];
const FILE_FIELDS = ["couponFile", "qrCodeImage", "barcodeImage"];
const EDITABLE_FIELDS = new Set(["couponType", "quantity", ...TEXT_FIELDS, ...FILE_FIELDS]);
const COUPON_TYPES = new Set(["percentage", "fixed", "free", "buy_one_get_one"]);

function validateCouponChanges(changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes) ||
      !Object.keys(changes).length ||
      Object.keys(changes).some((field) => !EDITABLE_FIELDS.has(field))) {
    throw new Error("Invalid coupon fields");
  }
  if (Object.hasOwn(changes, "couponType") && !COUPON_TYPES.has(changes.couponType)) {
    throw new Error("Invalid coupon type");
  }
  for (const field of TEXT_FIELDS) {
    if (Object.hasOwn(changes, field) && typeof changes[field] !== "string") {
      throw new Error(`Invalid ${field}`);
    }
  }
  for (const field of FILE_FIELDS) {
    if (Object.hasOwn(changes, field) && changes[field] !== null &&
        (typeof changes[field] !== "string" || /^(data:|blob:)/i.test(changes[field]))) {
      throw new Error(`Invalid ${field}`);
    }
  }
  if (Object.hasOwn(changes, "quantity") && changes.quantity !== null &&
      (!Number.isSafeInteger(changes.quantity) || changes.quantity <= 0)) {
    throw new Error("Coupon quantity must be a positive integer or null");
  }
  if (changes.expiredDate) {
    const date = new Date(`${changes.expiredDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(changes.expiredDate) ||
        Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== changes.expiredDate) {
      throw new Error("Invalid expiry date");
    }
  }
  return changes;
}

function couponIndex(flyerId, flyer, couponId) {
  return getFlyerCoupons(flyer).findIndex((coupon, index) =>
    claimDocumentId(flyerId, coupon, index) === couponId);
}

async function findCouponFlyer(db, companyId, couponId, libraryEntry) {
  const flyers = db.collection("flyers");
  const candidateId = typeof libraryEntry.flyerId === "string" && libraryEntry.flyerId &&
    !libraryEntry.flyerId.includes("/") ? libraryEntry.flyerId : couponId;
  const candidate = await flyers.doc(candidateId).get();
  if (candidate.exists && candidate.data()?.companyId === companyId &&
      couponIndex(candidate.id, candidate.data(), couponId) !== -1) {
    return candidate.ref;
  }

  // Older secondary coupons have hashed IDs and no source reference.
  const snapshot = await flyers.where("companyId", "==", companyId).get();
  const matches = snapshot.docs.filter((doc) =>
    couponIndex(doc.id, doc.data(), couponId) !== -1);
  if (matches.length !== 1) return null;
  return matches[0].ref;
}

async function updateCompanyCoupon({ db, companyId, couponId, changes, expectedUpdatedAt }) {
  validateCouponChanges(changes);
  const libraryRef = db.collection("companies").doc(companyId).collection("coupons").doc(couponId);
  const library = await libraryRef.get();
  if (!library.exists) throw new Error("__COUPON_NOT_FOUND__");
  const flyerRef = await findCouponFlyer(db, companyId, couponId, library.data() || {});
  if (!flyerRef) throw new Error("__SOURCE_NOT_FOUND__");

  return db.runTransaction(async (transaction) => {
    const [libraryDoc, flyerDoc] = await Promise.all([
      transaction.get(libraryRef), transaction.get(flyerRef),
    ]);
    if (!libraryDoc.exists) throw new Error("__COUPON_NOT_FOUND__");
    if (!flyerDoc.exists || flyerDoc.data()?.companyId !== companyId) {
      throw new Error("__SOURCE_NOT_FOUND__");
    }
    if (expectedUpdatedAt !== undefined &&
        (libraryDoc.data()?.updatedAt || null) !== expectedUpdatedAt) {
      throw new Error("__COUPON_CHANGED__");
    }
    const flyer = flyerDoc.data();
    const coupons = getFlyerCoupons(flyer);
    const index = couponIndex(flyerDoc.id, flyer, couponId);
    if (index < 0) throw new Error("__SOURCE_NOT_FOUND__");
    const editedCoupon = { ...coupons[index], ...changes };
    if (editedCoupon.quantity != null &&
        Number(editedCoupon.quantity) < Number(editedCoupon.downloadCount || 0)) {
      throw new Error("__QUANTITY_BELOW_CLAIMS__");
    }
    coupons[index] = editedCoupon;
    const previousUpdatedAt = Date.parse(libraryDoc.data()?.updatedAt);
    const now = new Date(Number.isFinite(previousUpdatedAt)
      ? Math.max(Date.now(), previousUpdatedAt + 1)
      : Date.now()).toISOString();
    const flyerUpdate = { updatedAt: now, coupon: coupons[0] };
    if (Array.isArray(flyer.coupons) && flyer.coupons.length) flyerUpdate.coupons = coupons;
    const entry = normalizeCompanyCouponEntry({
      flyerId: flyerDoc.id, companyId, flyerData: flyer, coupon: editedCoupon, now,
    });
    transaction.update(flyerRef, flyerUpdate);
    transaction.set(libraryRef, entry, { merge: true });
    return { ...libraryDoc.data(), ...entry };
  });
}

async function deleteCompanyCoupon({ db, companyId, couponId, expectedUpdatedAt }) {
  const libraryRef = db.collection("companies").doc(companyId).collection("coupons").doc(couponId);
  const flyers = db.collection("flyers").where("companyId", "==", companyId);

  await db.runTransaction(async (transaction) => {
    const libraryDoc = await transaction.get(libraryRef);
    if (!libraryDoc.exists) throw new Error("__COUPON_NOT_FOUND__");
    if (expectedUpdatedAt !== undefined &&
        (libraryDoc.data()?.updatedAt || null) !== expectedUpdatedAt) {
      throw new Error("__COUPON_CHANGED__");
    }

    const snapshot = await transaction.get(flyers);
    if (snapshot.docs.some((doc) => couponIndex(doc.id, doc.data(), couponId) !== -1)) {
      throw new Error("__COUPON_LINKED__");
    }
    transaction.delete(libraryRef);
  });
}

module.exports = { validateCouponChanges, updateCompanyCoupon, deleteCompanyCoupon };
