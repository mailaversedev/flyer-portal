import { openDB } from "idb";
import { readTopUpAttempt } from "./KpayTopUpAttempt";

export const TOP_UP_PURPOSE = "wallet_topup";
const STORE = "drafts";
const pendingKey = (path) => `flyerTopUp:${path}`;
const database = () => openDB("flyer-top-ups", 1, {
  upgrade: (db) => db.createObjectStore(STORE),
});

// IndexedDB preserves File objects, but object URLs belong to the old document.
function mapUrls(value, visit) {
  if (typeof value === "string" && value.startsWith("blob:")) return visit(value);
  if (Array.isArray(value)) return value.map((item) => mapUrls(item, visit));
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapUrls(item, visit)]));
  }
  return value;
}

export async function prepareFlyerTopUp(draft) {
  const urls = new Set();
  mapUrls(draft, (url) => urls.add(url));
  const blobs = await Promise.all([...urls].map(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Unable to preserve flyer image");
    return [url, await response.blob()];
  }));
  return { draft, blobs };
}

export async function writeFlyerTopUp(path, draftId, prepared) {
  const db = await database();
  try {
    const previous = sessionStorage.getItem(pendingKey(path));
    if (previous && previous !== draftId) throw new Error("A different flyer draft already exists");
    await db.put(STORE, { path, ...prepared }, draftId);
    const current = sessionStorage.getItem(pendingKey(path));
    if (current && current !== draftId) throw new Error("A different flyer draft already exists");
    sessionStorage.setItem(pendingKey(path), draftId);
  } finally {
    db.close();
  }
}

export async function saveFlyerTopUp(path, draftId, draft) {
  await writeFlyerTopUp(path, draftId, await prepareFlyerTopUp(draft));
}

export function getTopUpReturnId(search) {
  const params = new URLSearchParams(search);
  return params.get("kpayPurpose") === TOP_UP_PURPOSE ? params.get("kpayPaymentId") : null;
}

export function getFlyerTopUpId({ pathname, search }) {
  const id = getTopUpReturnId(search);
  const draftId = sessionStorage.getItem(pendingKey(pathname));
  const attempt = readTopUpAttempt();
  return id && draftId && (draftId === id ||
    (attempt?.path === pathname && attempt.paymentId === id)) ? id : null;
}

export function getSavedFlyerDraftId(path) {
  return sessionStorage.getItem(pendingKey(path));
}

export async function readFlyerTopUp(path, id) {
  const db = await database();
  try {
    const record = await db.get(STORE, id);
    if (record?.path !== path) throw new Error("Flyer draft not found");
    const urls = new Map();
    try {
      record.blobs.forEach(([url, blob]) => urls.set(url, URL.createObjectURL(blob)));
      return {
        draft: mapUrls(record.draft, (url) => {
          if (!urls.has(url)) throw new Error("Flyer image not found");
          return urls.get(url);
        }),
        release: () => urls.forEach((url) => URL.revokeObjectURL(url)),
      };
    } catch (error) {
      urls.forEach((url) => URL.revokeObjectURL(url));
      throw error;
    }
  } finally {
    db.close();
  }
}

export async function clearFlyerTopUp(path, id) {
  const db = await database();
  try {
    await db.delete(STORE, id);
    if (sessionStorage.getItem(pendingKey(path)) === id) sessionStorage.removeItem(pendingKey(path));
  } finally {
    db.close();
  }
}
