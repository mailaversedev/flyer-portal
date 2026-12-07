const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { FieldPath, Timestamp } = require("firebase-admin/firestore");
const { DATABASE_ID, getDb } = require("../config/firestore");

function sessionTtlUpdate(session) {
  if (typeof session.expiresAt !== "string" || !session.expiresAt.trim()) {
    return { status: "invalid", message: "Missing or invalid expiresAt" };
  }
  const expiresAt = new Date(session.expiresAt);
  if (!Number.isFinite(expiresAt.getTime())) {
    return { status: "invalid", message: "Missing or invalid expiresAt" };
  }
  if (session.deleteAt !== undefined) {
    if (!(session.deleteAt instanceof Timestamp)) {
      return { status: "invalid", message: "deleteAt is not a Firestore timestamp" };
    }
    if (session.deleteAt.toMillis() !== expiresAt.getTime()) {
      return { status: "invalid", message: "deleteAt does not match expiresAt" };
    }
    return { status: "unchanged" };
  }
  return { status: "changed", deleteAt: expiresAt };
}

async function backfillAuthSessionTtl(db, { apply = false, log = console.log } = {}) {
  const counts = { scanned: 0, changed: 0, unchanged: 0, invalid: 0, deleted: 0 };
  let cursor;
  while (true) {
    let query = db.collection("authSessions").orderBy(FieldPath.documentId()).limit(200);
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.get();
    for (const doc of snapshot.docs) {
      counts.scanned++;
      let result;
      if (apply) {
        result = await db.runTransaction(async (transaction) => {
          const current = await transaction.get(doc.ref);
          if (!current.exists) return { status: "deleted" };
          const outcome = sessionTtlUpdate(current.data());
          if (outcome.status === "changed") {
            transaction.update(doc.ref, { deleteAt: outcome.deleteAt });
          }
          return outcome;
        });
      } else {
        result = sessionTtlUpdate(doc.data());
      }
      counts[result.status]++;
      if (result.status === "changed") {
        log(`${doc.id}: ${apply ? "updated" : "would update"} deleteAt`);
      } else if (result.status === "invalid") {
        log(`${doc.id}: ${result.message}`);
      }
    }
    if (snapshot.docs.length < 200) break;
    cursor = snapshot.docs.at(-1);
  }
  return counts;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const projectArg = args.find((arg) => arg.startsWith("--project="));
  if (!projectArg || !projectArg.slice("--project=".length) ||
      args.some((arg) => arg !== projectArg && arg !== "--apply")) {
    console.error("Usage: node scripts/backfillAuthSessionTtl.js --project=PROJECT_ID [--apply]");
    process.exitCode = 1;
  } else {
    const projectId = projectArg.slice("--project=".length);
    const apply = args.includes("--apply");
    initializeApp({ projectId, credential: applicationDefault() });
    console.log(`Project: ${projectId}; database: ${DATABASE_ID}; mode: ${apply ? "APPLY" : "DRY RUN"}`);
    backfillAuthSessionTtl(getDb(), { apply })
      .then((counts) => {
        console.log(JSON.stringify(counts));
        if (counts.invalid) process.exitCode = 1;
      })
      .catch((error) => {
        console.error("Auth session TTL backfill failed:", error);
        process.exitCode = 1;
      });
  }
}

module.exports = { backfillAuthSessionTtl, sessionTtlUpdate };
