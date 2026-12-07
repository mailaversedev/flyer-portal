const test = require("node:test");
const assert = require("node:assert/strict");
const createRouter = require("../routes/admin/summary");

test("admin summary returns the user and CRM counts alongside their combined total", async () => {
  const counts = { users: 12, crm_contacts: 34, companies: 3, flyers: 4, transactions: 5 };
  const db = {
    collection(name) {
      if (name === "creditRequests") {
        return { get: async () => ({ size: 2, docs: [{ data: () => ({ amount: 10.25 }) }, { data: () => ({ amount: 20 }) }] }) };
      }
      const query = {
        where: () => query,
        count: () => query,
        get: async () => ({ data: () => ({ count: counts[name] }) }),
      };
      return query;
    },
  };
  const router = createRouter({ db });
  const handler = router.stack.find((layer) => layer.route?.path === "/summary").route.stack[0].handle;
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  await handler({}, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, {
    users: 46,
    registeredUsers: 12,
    crmContacts: 34,
    companies: 3,
    flyers: 4,
    creditRequests: 2,
    creditRequestAmountHkd: 30.25,
    flyerGenerations: 5,
  });
});
