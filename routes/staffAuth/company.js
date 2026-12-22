const express = require("express");
const { normalizeGoogleBusinessLinks } = require("../../services/googleBusinessLinks");
const { normalizeSocialLinks } = require("../../services/socialLinks");

module.exports = function createCompanyRouter(context) {
  const { db, authenticateToken } = context;

  const router = express.Router();

  router.put("/company", authenticateToken, async (req, res) => {
    try {
      const { userId } = req.user;
      const {
        companyDisplayName,
        name,
        nature,
        district,
        address,
        contact,
        icon,
        coverPhotos,
        introduction,
        website,
        googlePlaceId,
        googleReviewUrl,
        instagramUrl,
        facebookUrl,
        youtubeUrl,
        threadsUrl,
        whatsappUrl,
      } = req.body;

      const staffDoc = await db.collection("staffs").doc(userId).get();
      if (!staffDoc.exists) {
        return res.status(404).json({ success: false, message: "Staff not found" });
      }

      const staffData = staffDoc.data();
      if (!staffData.companyId) {
        return res.status(400).json({
          success: false,
          message: "No company associated with this staff",
        });
      }

      const companyRef = db.collection("companies").doc(staffData.companyId);
      const companyDoc = await companyRef.get();
      if (!companyDoc.exists) {
        return res.status(404).json({ success: false, message: "Company not found" });
      }
      const currentCompany = companyDoc.data() || {};

      const updateData = {
        updatedAt: new Date().toISOString(),
      };
      const locationChanged = ["name", "companyDisplayName", "district", "address"].some(
        (field) =>
          req.body[field] !== undefined &&
          req.body[field] !== (currentCompany[field] || ""),
      );
      if (googlePlaceId !== undefined || googleReviewUrl !== undefined) {
        const links = normalizeGoogleBusinessLinks(
          googlePlaceId === undefined ? currentCompany.googlePlaceId || "" : googlePlaceId,
          googleReviewUrl === undefined ? currentCompany.googleReviewUrl || "" : googleReviewUrl,
        );
        if (!links) {
          return res.status(400).json({
            success: false,
            message: "Enter a valid Google Place ID and Google review link",
          });
        }
        Object.assign(updateData, links);
      }
      const linksChanged =
        updateData.googlePlaceId !== undefined &&
        (updateData.googlePlaceId !== (currentCompany.googlePlaceId || "") ||
          updateData.googleReviewUrl !== (currentCompany.googleReviewUrl || ""));
      if (locationChanged || linksChanged) {
        updateData.googleLinksVerified = false;
        updateData.googleLinksVerifiedAt = "";
        updateData.googleLinksVerifiedBy = "";
      }
      if (companyDisplayName !== undefined) {
        updateData.companyDisplayName = companyDisplayName;
      }
      if (name !== undefined) {
        updateData.name = name;
      }
      if (nature !== undefined) {
        updateData.nature = nature;
      }
      if (district !== undefined) {
        updateData.district = district;
      }
      if (address !== undefined) {
        updateData.address = address;
      }
      if (contact !== undefined) {
        updateData.contact = contact;
      }
      if (icon !== undefined) {
        updateData.icon = icon;
      }
      if (coverPhotos !== undefined) {
        updateData.coverPhotos = Array.isArray(coverPhotos)
          ? coverPhotos
              .filter((photo) => typeof photo === "string" && photo.trim())
              .slice(0, 5)
          : [];
      }
      if (introduction !== undefined) {
        updateData.introduction = introduction;
      }
      if (website !== undefined) {
        updateData.website = website;
      }

      const { normalized: socialUpdates, invalidLabels } = normalizeSocialLinks({
        instagramUrl,
        facebookUrl,
        youtubeUrl,
        threadsUrl,
        whatsappUrl,
      });
      if (invalidLabels.length > 0) {
        return res.status(400).json({
          success: false,
          message: `Enter a valid ${invalidLabels.join(", ")} link`,
        });
      }
      Object.assign(updateData, socialUpdates);

      await companyRef.update(updateData);

      res.status(200).json({
        success: true,
        message: "Company profile updated successfully",
        data: updateData,
      });
    } catch (error) {
      console.error("Error updating company:", error);
      res.status(500).json({
        success: false,
        message: "Internal server error during company update",
        error: error.message,
      });
    }
  });

  return router;
};
