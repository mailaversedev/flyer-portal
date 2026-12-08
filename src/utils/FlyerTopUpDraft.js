import { openDB } from "idb";
import { readTopUpAttempt } from "./KpayTopUpAttempt";

export const TOP_UP_PURPOSE = "wallet_topup";
const STORE = "drafts";
const pendingKey = (path) => `flyerTopUp:${path}`;
// History state can outlive the document that created its object URLs.
const creationDocumentId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const restoredBlobs = new Map();
export const DRAFT_IMAGE_UNAVAILABLE = "DRAFT_IMAGE_UNAVAILABLE";
const database = () => openDB("flyer-top-ups", 1, {
  upgrade: (db) => db.createObjectStore(STORE),
});

export function markNewFlyerCreation(state) {
  return { ...state, creationDocumentId };
}

export function isNewFlyerCreation(state) {
  return state?.creationDocumentId === creationDocumentId &&
    Boolean(state.startNewCreation || state.isDirectUpload || state.uploadedFile);
}

// IndexedDB preserves File objects, but object URLs belong to the old document.
function mapUrls(value, visit) {
  if (typeof value === "string" && value.startsWith("blob:")) return visit(value);
  if (Array.isArray(value)) return value.map((item) => mapUrls(item, visit));
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapUrls(item, visit)]));
  }
  return value;
}

async function readSavedBlobs(path, draftId) {
  const db = await database();
  try {
    const record = await db.get(STORE, draftId);
    return record?.path === path && Array.isArray(record.blobs) ? new Map(record.blobs) : new Map();
  } finally {
    db.close();
  }
}

export async function prepareFlyerTopUp(draft, { path, draftId } = {}) {
  const urls = new Set();
  mapUrls(draft, (url) => urls.add(url));
  let savedBlobs;
  const blobs = await Promise.all([...urls].map(async (url) => {
    const restored = restoredBlobs.get(url);
    if (restored) return [url, restored];
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Unable to read flyer image");
      return [url, await response.blob()];
    } catch (error) {
      if (path && draftId) {
        savedBlobs ||= readSavedBlobs(path, draftId);
        const saved = (await savedBlobs).get(url);
        if (saved instanceof Blob) {
          console.warn("Flyer image URL is unavailable; using the saved image.", error);
          return [url, saved];
        }
      }
      const imageError = new Error("Flyer image could not be recovered", { cause: error });
      imageError.code = DRAFT_IMAGE_UNAVAILABLE;
      throw imageError;
    }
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
  await writeFlyerTopUp(path, draftId, await prepareFlyerTopUp(draft, { path, draftId }));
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
    const release = () => urls.forEach((url) => {
      restoredBlobs.delete(url);
      URL.revokeObjectURL(url);
    });
    try {
      record.blobs.forEach(([url, blob]) => {
        const restoredUrl = URL.createObjectURL(blob);
        urls.set(url, restoredUrl);
        restoredBlobs.set(restoredUrl, blob);
      });
      return {
        draft: mapUrls(record.draft, (url) => {
          if (!urls.has(url)) throw new Error("Flyer image not found");
          return urls.get(url);
        }),
        release,
      };
    } catch (error) {
      release();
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
