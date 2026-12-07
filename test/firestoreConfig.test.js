const test = require("node:test");
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
const { DATABASE_ID, getDb } = require("../config/firestore");

test("Firestore selects the named database", async () => {
  const app = initializeApp({ projectId: "local-test-project" });
  try {
    assert.equal(DATABASE_ID, "mailaverse-enterprise");
    assert.equal(getDb()._settings.databaseId, "mailaverse-enterprise");
  } finally {
    await app.delete();
  }
});
