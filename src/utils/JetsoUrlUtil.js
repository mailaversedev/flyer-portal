const DEFAULT_JETSO_ORIGIN = "https://jetso.mailaverse.io";

export const getJetsoPostUrl = (postId) => {
  const configured = process.env.REACT_APP_JETSO_SITE_URL
    || `${DEFAULT_JETSO_ORIGIN}/blog/:id`;
  const encodedId = encodeURIComponent(postId);
  if (configured.includes(":id")) return configured.replaceAll(":id", encodedId);
  return `${configured.replace(/\/+$/, "")}/${encodedId}`;
};

export const getJetsoCompanyUrl = (companyId, locale) => {
  if (typeof companyId !== "string" || !companyId.trim()) return null;

  try {
    const { origin, protocol } = new URL(
      process.env.REACT_APP_JETSO_SITE_URL || DEFAULT_JETSO_ORIGIN,
    );
    if (protocol !== "https:" && protocol !== "http:") {
      throw new TypeError("REACT_APP_JETSO_SITE_URL must use HTTP or HTTPS");
    }

    const localePrefix = locale === "zh-HK" ? "/zh-hant" : "";
    return `${origin}${localePrefix}/companies/${encodeURIComponent(companyId)}`;
  } catch (error) {
    console.error("Unable to build the Jetso company preview URL", error);
    return null;
  }
};
