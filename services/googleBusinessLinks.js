const PLACE_ID_PATTERN = /^[A-Za-z0-9_-]{10,256}$/;

const normalizeGooglePlaceId = (value) => {
  if (typeof value !== "string") return null;
  const placeId = value.trim();
  return !placeId || PLACE_ID_PATTERN.test(placeId) ? placeId : null;
};

const normalizeGoogleReviewUrl = (value) => {
  if (typeof value !== "string") return null;
  const reviewUrl = value.trim();
  if (!reviewUrl) return "";
  if (reviewUrl.length > 2048) return null;

  try {
    const url = new URL(reviewUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) {
      return null;
    }

    if (
      url.hostname === "g.page" &&
      /^\/r\/[A-Za-z0-9_-]+\/review\/?$/.test(url.pathname)
    ) {
      return url.href;
    }

    if (
      url.hostname === "search.google.com" &&
      url.pathname === "/local/writereview" &&
      normalizeGooglePlaceId(url.searchParams.get("placeid")) !== null &&
      url.searchParams.get("placeid")
    ) {
      return url.href;
    }
  } catch (_error) {
    return null;
  }

  return null;
};

const normalizeGoogleBusinessLinks = (placeIdValue, reviewUrlValue) => {
  const googlePlaceId = normalizeGooglePlaceId(placeIdValue);
  const googleReviewUrl = normalizeGoogleReviewUrl(reviewUrlValue);
  if (googlePlaceId === null || googleReviewUrl === null) return null;

  if (googleReviewUrl) {
    const reviewPlaceId = new URL(googleReviewUrl).searchParams.get("placeid");
    if (reviewPlaceId && googlePlaceId && reviewPlaceId !== googlePlaceId) {
      return null;
    }
  }

  return { googlePlaceId, googleReviewUrl };
};

module.exports = {
  normalizeGooglePlaceId,
  normalizeGoogleReviewUrl,
  normalizeGoogleBusinessLinks,
};
