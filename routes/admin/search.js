const express = require("express");
const { documentMatches, field } = require("@google-cloud/firestore/pipelines");

const PAGE_SIZE = 25;
const SOURCES = {
  flyers: ["flyers"],
  users: ["users", "crm_contacts"],
  companies: ["companies"],
  "credit-requests": ["creditRequests"],
  "jetso-blog": ["jetsoPosts"],
};

function decodeCursor(value, sources) {
  if (!value) return null;
  if (typeof value !== "string" || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid cursor");
  }
  const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  if (!parsed || !sources.includes(parsed.source) || typeof parsed.id !== "string" ||
      !parsed.id || parsed.id.length > 512 || parsed.id.includes("/")) {
    throw new Error("Invalid cursor");
  }
  return parsed;
}

module.exports = function createAdminSearchRouter({ db, serializeAdminUser, serializeCrmContact }) {
  const router = express.Router();
  router.get("/search/:page", async (req, res) => {
    if (req.user?.role !== "super-admin") {
      return res.status(403).json({ success: false, message: "Super admin access is required" });
    }
    const sources = Object.hasOwn(SOURCES, req.params.page) ? SOURCES[req.params.page] : null;
    const { q } = req.query;
    if (!sources || typeof q !== "string" || !q.trim() || q.length > 100) {
      return res.status(400).json({ success: false, message: "Invalid search page or query" });
    }
    const terms = q.match(/[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)*/gu);
    if (!terms) return res.status(400).json({ success: false, message: "Search must contain letters or numbers" });
    let cursor;
    try {
      cursor = decodeCursor(req.query.cursor, sources);
    } catch {
      return res.status(400).json({ success: false, message: "Invalid cursor" });
    }

    try {
      const entries = [];
      const start = cursor ? sources.indexOf(cursor.source) : 0;
      for (let i = start; i < sources.length && entries.length < PAGE_SIZE + 1; i++) {
        const source = sources[i];
        let query = db.pipeline().collection(source).search({ query: documentMatches(terms.join(" ")) });
        if (source === "jetsoPosts") {
          query = query.where(field("kind").equal("blog")).where(field("channel").equal("jetso"));
        }
        if (cursor && source === cursor.source) {
          query = query.where(field("__name__").greaterThan(db.collection(source).doc(cursor.id)));
        }
        const snapshot = await query.sort(field("__name__").ascending()).limit(PAGE_SIZE + 1 - entries.length).execute();
        entries.push(...snapshot.results.map((row) => ({ source, row })));
      }

      const visible = entries.slice(0, PAGE_SIZE);
      let data = visible.map(({ source, row }) => {
        if (!row.id) throw new Error("Search result has no document ID");
        const doc = { id: row.id, data: () => row.data() };
        if (source === "users") return serializeAdminUser(doc);
        if (source === "crm_contacts") return serializeCrmContact(doc);
        if (source === "jetsoPosts") {
          const post = row.data();
          if (post.kind !== "blog" || post.channel !== "jetso") throw new Error("Invalid blog search result");
          return {
            id: row.id, kind: post.kind, channel: post.channel, status: post.status,
            revision: post.revision, createdAt: post.createdAt, updatedAt: post.updatedAt,
            publishedAt: post.publishedAt,
            draft: { header: post.draft?.header, scheduledAt: post.draft?.scheduledAt },
          };
        }
        return { ...row.data(), id: row.id };
      });

      if (req.params.page === "flyers" && data.length) {
        const docs = await db.getAll(...data.map((flyer) => db.collection("lottery").doc(flyer.id)));
        docs.forEach((doc, index) => { if (doc.exists) data[index].lottery = doc.data(); });
      }
      if (req.params.page === "companies" && data.length) {
        const wallets = await db.collection("wallets").where("ownerType", "==", "company")
          .where("isActive", "==", true).get();
        const byCompany = new Map();
        wallets.docs.forEach((doc) => {
          const wallet = doc.data();
          if (wallet.companyId && !byCompany.has(wallet.companyId)) {
            byCompany.set(wallet.companyId, { ...wallet, id: doc.id });
          }
        });
        data = data.map((company) => {
          const wallet = byCompany.get(company.id);
          return {
            id: company.id, companyDisplayName: company.companyDisplayName || "",
            name: company.name || "", icon: company.icon || "", nature: company.nature || "",
            contact: company.contact || "", address: company.address || "",
            website: company.website || "", createdAt: company.createdAt || null,
            googlePlaceId: company.googlePlaceId || "",
            googleReviewUrl: company.googleReviewUrl || "",
            googleLinksVerified: company.googleLinksVerified === true,
            updatedAt: company.updatedAt || null, isActive: company.isActive !== false,
            walletId: wallet?.id || null,
            walletBalance: Number(wallet?.balance) || 0,
            walletCreditBalanceHkd: Number(wallet?.creditBalanceHkd) || 0,
            walletCreditCurrency: wallet?.creditCurrency || "HKD",
            walletUpdatedAt: wallet?.updatedAt || null,
          };
        });
      }
      const last = visible.at(-1);
      const nextCursor = entries.length > PAGE_SIZE
        ? Buffer.from(JSON.stringify({ source: last.source, id: last.row.id })).toString("base64url")
        : null;
      return res.json({ success: true, data, pagination: { nextCursor } });
    } catch (error) {
      console.error("Error searching admin collection:", error);
      return res.status(500).json({ success: false, message: "Failed to search records" });
    }
  });
  return router;
};
