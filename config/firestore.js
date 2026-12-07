const { getFirestore } = require("firebase-admin/firestore");

const DATABASE_ID = "mailaverse-enterprise";

function getDb() {
  return getFirestore(DATABASE_ID);
}

module.exports = { DATABASE_ID, getDb };
