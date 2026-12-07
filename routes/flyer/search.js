const express = require("express");
const { and, documentMatches, field, or } = require("@google-cloud/firestore/pipelines");
const { authenticateToken } = require("../auth");

const PAGE_SIZE = 25;
const TYPES = new Set(["leaflet", "query", "qr"]);

function decodeCursor(value) {
  if (!value) return null;
  if (typeof value !== "string" || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid cursor");
  }
  let cursor;
  try {
    cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid cursor");
  }
  if (!cursor || typeof cursor.createdAt !== "string" || cursor.createdAt.length > 100 ||
      typeof cursor.id !== "string" || !cursor.id || cursor.id.length > 512 || cursor.id.includes("/")) {
    throw new Error("Invalid cursor");
  }
  return cursor;
}

function createSearchRouter({ db }) {
  const router = express.Router();

  router.get("/merchant/campaigns/search", authenticateToken, async (req, res) => {
    if (req.user?.aud !== "flyer-portal-staff" || !req.user?.userId) {
      return res.status(403).json({ success: false, message: "Staff access required" });
    }

    const { q, type, cursor: cursorValue } = req.query;
    if (typeof q !== "string" || !q.trim() || q.length > 100 ||
        typeof type !== "string" || !TYPES.has(type)) {
      return res.status(400).json({ success: false, message: "Invalid search query or campaign type" });
    }
    const terms = q.match(/[\p{L}\p{N}]+/gu);
    if (!terms) {
      return res.status(400).json({ success: false, message: "Search must contain letters or numbers" });
    }
    let cursor;
    try {
      cursor = decodeCursor(cursorValue);
    } catch {
      return res.status(400).json({ success: false, message: "Invalid cursor" });
    }

    try {
      const staff = await db.collection("staffs").doc(req.user.userId).get();
      const companyId = staff.exists ? staff.data()?.companyId : null;
      if (typeof companyId !== "string" || !companyId) {
        return res.status(403).json({ success: false, message: "Staff company is required" });
      }

      let pipeline = db.pipeline().collection("flyers")
        .search({ query: documentMatches(terms.map((term) => `header:${term}`).join(" ")) })
        .where(field("companyId").equal(companyId))
        .where(field("type").equal(type));
      if (cursor) {
        pipeline = pipeline.where(or(
          field("createdAt").lessThan(cursor.createdAt),
          and(field("createdAt").equal(cursor.createdAt),
            field("__name__").lessThan(db.collection("flyers").doc(cursor.id))),
        ));
      }
      const snapshot = await pipeline
        .sort(field("createdAt").descending(), field("__name__").descending())
        .limit(PAGE_SIZE + 1)
        .execute();
      const rows = snapshot.results.slice(0, PAGE_SIZE);
      const flyers = rows.map((row) => {
        const data = row.data();
        if (!row.id || data.companyId !== companyId || data.type !== type ||
            typeof data.createdAt !== "string") {
          throw new Error("Invalid campaign search result");
        }
        const flyer = { ...data, id: row.id };
        delete flyer.logoImage;
        return flyer;
      });

      if (flyers.length) {
        const lotteryDocs = await db.getAll(...flyers.map((flyer) => db.collection("lottery").doc(flyer.id)));
        lotteryDocs.forEach((doc, index) => {
          if (doc.exists) flyers[index].lottery = doc.data();
        });
      }
      const last = flyers.at(-1);
      const nextCursor = snapshot.results.length > PAGE_SIZE && last
        ? Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id })).toString("base64url")
        : null;
      return res.status(200).json({ success: true, data: flyers, pagination: { nextCursor } });
    } catch (error) {
      console.error("Error searching merchant campaigns:", error);
      return res.status(500).json({ success: false, message: "Failed to search campaigns" });
    }
  });

  return router;
}

module.exports = createSearchRouter;
