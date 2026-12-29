const crypto = require("crypto");

const MAX_FLYER_PRODUCTS = 1;
const MAX_TERMS_LENGTH = 2000;
const PAYABLE_HKD_RE = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/;

const parsePayableHkdCents = (value) => {
  const match = PAYABLE_HKD_RE.exec(`${value ?? ""}`.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return cents;
};

const prepareFlyerProducts = async ({ db, data = {}, type, companyId }) => {
  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const hasCoupons = Array.isArray(data.coupons) && data.coupons.length > 0;

  if (rawProducts.length === 0) {
    return {
      ...data,
      products: [],
      attachmentType: hasCoupons ? "coupon" : "none",
    };
  }

  if (type !== "leaflet") {
    throw new Error("Products can only be attached to Read to Earn (leaflet) flyers");
  }

  if (hasCoupons) {
    throw new Error("A flyer cannot attach both coupons and products");
  }

  if (rawProducts.length > MAX_FLYER_PRODUCTS) {
    throw new Error(`A flyer can include at most ${MAX_FLYER_PRODUCTS} product`);
  }

  if (!companyId) {
    throw new Error("A merchant company is required to attach products to a flyer");
  }

  const productsRef = db.collection("companies").doc(companyId).collection("products");
  const prepared = [];

  for (let index = 0; index < rawProducts.length; index += 1) {
    const entry = rawProducts[index] || {};
    const sourceProductId =
      typeof entry.sourceProductId === "string"
        ? entry.sourceProductId.trim()
        : typeof entry.productId === "string"
          ? entry.productId.trim()
          : "";

    if (!sourceProductId) {
      throw new Error("Product selection is required");
    }

    const quantity = Number(entry.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new Error("Product quota must be a positive whole number");
    }

    const termsConditions =
      typeof entry.termsConditions === "string" ? entry.termsConditions.trim() : "";
    if (termsConditions.length > MAX_TERMS_LENGTH) {
      throw new Error(`Terms and conditions must be ${MAX_TERMS_LENGTH} characters or fewer`);
    }

    const productDoc = await productsRef.doc(sourceProductId).get();
    if (!productDoc.exists) {
      throw new Error("Selected product was not found");
    }

    const product = productDoc.data() || {};
    if (product.active !== true) {
      throw new Error("Selected product must be active");
    }

    const currency = `${product.currency || ""}`.trim().toUpperCase();
    if (currency !== "HKD") {
      throw new Error("Only HKD products can be attached to flyers for KPay purchase");
    }

    const price = `${product.price ?? ""}`.trim();
    const discountedPrice =
      product.discountedPrice !== null &&
      product.discountedPrice !== undefined &&
      `${product.discountedPrice}`.trim() !== ""
        ? `${product.discountedPrice}`.trim()
        : null;

    const payablePrice = discountedPrice || price;
    const payableCents = parsePayableHkdCents(payablePrice);
    if (payableCents === null) {
      throw new Error(
        "Product payable price must be a positive HKD amount with at most two decimal places",
      );
    }

    prepared.push({
      id: index === 0 ? "primary" : crypto.randomUUID(),
      sourceProductId,
      name: `${product.name || ""}`.trim(),
      currency: "HKD",
      price,
      discountedPrice,
      image: `${product.image || ""}`.trim(),
      description: `${product.description || ""}`.trim(),
      url: `${product.url || ""}`.trim(),
      termsConditions,
      quantity,
      soldCount: 0,
      reservedCount: 0,
    });
  }

  return {
    ...data,
    products: prepared,
    coupons: [],
    coupon: {},
    attachmentType: "product",
  };
};

module.exports = {
  MAX_FLYER_PRODUCTS,
  parsePayableHkdCents,
  prepareFlyerProducts,
};
