const test = require("node:test");
const assert = require("node:assert/strict");

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub("../routes/auth", { authenticateToken() {} });
stub("../services/flyerJobService", { scheduleFlyerJob: async () => {} });
stub("../services/companyCouponLibrary", { syncCompanyCouponLibraryEntry: async () => {} });
stub("../services/companyWalletService", {
  ensureCompanyWalletInTransaction: async () => ({ data: { creditBalanceHkd: 0 } }),
});
const createCreationRouter = require("../routes/flyer/creation");

async function postFlyer(targetBudget, companyDistrict = "Wan Chai") {
  const writes = [];
  const flyerRef = { id: "flyer", name: "flyers" };
  const companyRef = {
    get: async () => ({ exists: true, data: () => ({ district: companyDistrict }) }),
    collection: () => ({ doc: () => ({ name: "statistics" }) }),
  };
  const db = {
    collection(name) {
      if (name === "companies") return { doc: () => companyRef };
      if (name === "flyers") return { doc: () => flyerRef };
      if (name === "lottery") return { doc: () => ({ name: "lottery" }) };
      if (name === "users") {
        return { where: () => ({ count: () => ({ get: async () => ({ data: () => ({ count: 100 }) }) }) }) };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
    async runTransaction(fn) {
      await fn({
        get: async () => ({ exists: false }),
        set: (ref, data) => writes.push({ ref, data }),
      });
    },
  };
  const router = createCreationRouter({ db, roundMoneyAmount: (value) => value });
  const handler = router.stack.find((layer) => layer.route?.path === "/flyer" && layer.route.methods.post).route.stack.at(-1).handle;
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({
    user: { role: "staff", companyId: "company" },
    body: { type: "leaflet", data: { ...(targetBudget === undefined ? {} : { targetBudget }) } },
  }, res);
  return { res, writes, flyerRef };
}

async function create(targetBudget, companyDistrict) {
  const { res, writes, flyerRef } = await postFlyer(targetBudget, companyDistrict);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  return writes.find(({ ref }) => ref === flyerRef).data;
}

test("company district is used only when flyer district is missing or empty", async () => {
  for (const target of [undefined, {}, { district: "" }, { district: "  " }, { district: null }]) {
    const flyer = await create(target);
    assert.equal(flyer.targetBudget.district, "Wan Chai");
  }
  assert.equal((await create({ district: "Kwun Tong" })).targetBudget.district, "Kwun Tong");
  const all = await create({ district: "ALL_DISTRICTS", propertyEstate: "Old building" });
  assert.equal(all.targetBudget.district, "ALL_DISTRICTS");
  assert.equal(all.targetBudget.propertyEstate, "");
  assert.equal((await create({ district: "" }, "")).targetBudget.district, "");
});

test("posting with insufficient HKD credit returns a stable 402 code without writing the flyer", async () => {
  const { res, writes } = await postFlyer({ district: "ALL_DISTRICTS", budget: 100 });
  assert.equal(res.statusCode, 402);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "INSUFFICIENT_CREDIT");
  assert.deepEqual(writes, []);
});
