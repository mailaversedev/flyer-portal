const SOCIAL_LINK_FIELDS = [
  {
    field: "instagramUrl",
    label: "Instagram",
    hosts: ["instagram.com", "instagr.am"],
  },
  {
    field: "facebookUrl",
    label: "Facebook",
    hosts: ["facebook.com", "fb.com", "fb.me"],
  },
  {
    field: "youtubeUrl",
    label: "YouTube",
    hosts: ["youtube.com", "youtu.be"],
  },
  {
    field: "threadsUrl",
    label: "Threads",
    hosts: ["threads.net", "threads.com"],
  },
  {
    field: "whatsappUrl",
    label: "WhatsApp",
    hosts: ["wa.me", "whatsapp.com", "wa.link"],
  },
];

const matchesAllowedHost = (hostname, allowedHosts) => {
  const normalized = hostname.toLowerCase();
  return allowedHosts.some(
    (host) => normalized === host || normalized.endsWith(`.${host}`),
  );
};

const normalizeSocialLink = (value, allowedHosts) => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 2048) return null;

  const candidate = /^[a-z][a-z\d+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const url = new URL(candidate);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    if (!matchesAllowedHost(url.hostname, allowedHosts)) {
      return null;
    }

    return url.href;
  } catch (_error) {
    return null;
  }
};

const normalizeSocialLinks = (body) => {
  const normalized = {};
  const invalidLabels = [];

  for (const { field, label, hosts } of SOCIAL_LINK_FIELDS) {
    if (body[field] === undefined) continue;
    const value = normalizeSocialLink(body[field], hosts);
    if (value === null) {
      invalidLabels.push(label);
    } else {
      normalized[field] = value;
    }
  }

  return { normalized, invalidLabels };
};

module.exports = {
  SOCIAL_LINK_FIELDS,
  normalizeSocialLink,
  normalizeSocialLinks,
};
