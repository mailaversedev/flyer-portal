const test = require("node:test");
const assert = require("node:assert/strict");
const walletServicePath = require.resolve("../services/companyWalletService");
require.cache[walletServicePath] = {
  id: walletServicePath,
  filename: walletServicePath,
  loaded: true,
  exports: {
    createCompanyWalletTransaction() {},
    ensureCompanyWalletInTransaction() {},
  },
};
const createCompanyRouter = require("../routes/staffAuth/company");
const createAdminCompaniesRouter = require("../routes/admin/companies");
const {
  normalizeGoogleBusinessLinks,
} = require("../services/googleBusinessLinks");

const PLACE_ID = "ChIJVVWZa7cABDQRJognrpCdjeQ";
const REVIEW_URL = "https://g.page/r/CSaIJ66QnY3kEBM/review";

const routeHandler = (router, method, path) =>
  router.stack.find((layer) => layer.route?.path === path && layer.route.methods[method])
    .route.stack.at(-1).handle;

const invoke = async (handler, req) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await handler(req, res);
  return res;
};

test("Google link validation accepts supported links and rejects mismatched or untrusted URLs", () => {
  assert.deepEqual(normalizeGoogleBusinessLinks(PLACE_ID, REVIEW_URL), {
    googlePlaceId: PLACE_ID,
    googleReviewUrl: REVIEW_URL,
  });
  assert.equal(
    normalizeGoogleBusinessLinks(PLACE_ID, "https://search.google.com/local/writereview?placeid=ChIJZ8ATuHEHBDQRrgT5F6Tkd_k"),
    null,
  );
  assert.equal(
    normalizeGoogleBusinessLinks(PLACE_ID, "https://example.com/review"),
    null,
  );
  assert.equal(normalizeGoogleBusinessLinks("javascript:alert(1)", ""), null);
});

test("merchant updates save Google links and clear verification when location or links change", async () => {
  let company = {
    name: "Shop",
    address: "1 Main Street",
    googlePlaceId: "ChIJZ8ATuHEHBDQRrgT5F6Tkd_k",
    googleReviewUrl: "https://g.page/r/old-token/review",
    googleLinksVerified: true,
    googleLinksVerifiedAt: "2026-01-01T00:00:00.000Z",
    googleLinksVerifiedBy: "admin",
  };
  const companyRef = {
    async get() {
      return { exists: true, data: () => company };
    },
    async update(patch) {
      company = { ...company, ...patch };
    },
  };
  const db = {
    collection(name) {
      if (name === "staffs") {
        return {
          doc: () => ({
            get: async () => ({ exists: true, data: () => ({ companyId: "shop" }) }),
          }),
        };
      }
      assert.equal(name, "companies");
      return { doc: () => companyRef };
    },
  };
  const router = createCompanyRouter({ db, authenticateToken() {} });
  const handler = routeHandler(router, "put", "/company");
  const response = await invoke(handler, {
    user: { userId: "staff" },
    body: { googlePlaceId: PLACE_ID, googleReviewUrl: REVIEW_URL },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(company.googlePlaceId, PLACE_ID);
  assert.equal(company.googleReviewUrl, REVIEW_URL);
  assert.equal(company.googleLinksVerified, false);
  assert.equal(company.googleLinksVerifiedAt, "");
  assert.equal(company.googleLinksVerifiedBy, "");
});

test("merchant updates reject non-Google review URLs without changing the profile", async () => {
  const original = {
    googlePlaceId: PLACE_ID,
    googleReviewUrl: REVIEW_URL,
    googleLinksVerified: true,
  };
  let updateCalled = false;
  const router = createCompanyRouter({
    authenticateToken() {},
    db: {
      collection(name) {
        return {
          doc() {
            return name === "staffs"
              ? { get: async () => ({ exists: true, data: () => ({ companyId: "shop" }) }) }
              : {
                  get: async () => ({ exists: true, data: () => original }),
                  update: async () => { updateCalled = true; },
                };
          },
        };
      },
    },
  });
  const response = await invoke(routeHandler(router, "put", "/company"), {
    user: { userId: "staff" },
    body: { googleReviewUrl: "https://not-google.example/review" },
  });

  assert.equal(response.statusCode, 400);
  assert.equal(updateCalled, false);
  assert.equal(original.googleLinksVerified, true);
});

test("super-admin can verify only valid configured Google business links", async () => {
  let company = {
    googlePlaceId: PLACE_ID,
    googleReviewUrl: REVIEW_URL,
  };
  const companyRef = {
    get: async () => ({ exists: true, data: () => company }),
    update: async (patch) => { company = { ...company, ...patch }; },
  };
  const router = createAdminCompaniesRouter({
    db: { collection: () => ({ doc: () => companyRef }) },
    normalizeLimit: Number,
    normalizeMoneyAmount: Number,
    normalizeString: String,
  });
  const handler = routeHandler(
    router,
    "post",
    "/companies/:companyId/verify-google-links",
  );
  const response = await invoke(handler, {
    params: { companyId: "shop" },
    user: { role: "super-admin", username: "admin" },
    body: { verified: true },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(company.googleLinksVerified, true);
  assert.equal(company.googleLinksVerifiedBy, "admin");
  assert.ok(company.googleLinksVerifiedAt);

  company.googleReviewUrl = "https://not-google.example/review";
  const invalid = await invoke(handler, {
    params: { companyId: "shop" },
    user: { role: "super-admin" },
    body: { verified: true },
  });
  assert.equal(invalid.statusCode, 400);
});
