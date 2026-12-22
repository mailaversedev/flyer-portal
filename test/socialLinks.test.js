const test = require("node:test");
const assert = require("node:assert/strict");
const createCompanyRouter = require("../routes/staffAuth/company");
const { normalizeSocialLinks } = require("../services/socialLinks");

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

test("social link validation normalizes valid platform URLs and rejects untrusted or mismatched URLs", () => {
  const valid = normalizeSocialLinks({
    instagramUrl: "instagram.com/harbourcoffee",
    facebookUrl: "https://www.facebook.com/harbourcoffee",
    youtubeUrl: "https://youtu.be/harbourcoffee",
    threadsUrl: "https://www.threads.com/@harbourcoffee",
    whatsappUrl: "https://wa.me/85212345678",
  });

  assert.deepEqual(valid, {
    normalized: {
      instagramUrl: "https://instagram.com/harbourcoffee",
      facebookUrl: "https://www.facebook.com/harbourcoffee",
      youtubeUrl: "https://youtu.be/harbourcoffee",
      threadsUrl: "https://www.threads.com/@harbourcoffee",
      whatsappUrl: "https://wa.me/85212345678",
    },
    invalidLabels: [],
  });

  assert.deepEqual(normalizeSocialLinks({ instagramUrl: "   " }), {
    normalized: { instagramUrl: "" },
    invalidLabels: [],
  });

  const invalid = normalizeSocialLinks({
    instagramUrl: "https://example.com/not-instagram",
    whatsappUrl: "javascript:alert(1)",
  });
  assert.deepEqual(invalid.invalidLabels, ["Instagram", "WhatsApp"]);
});

test("merchant company update saves valid social links and rejects invalid ones", async () => {
  let company = { name: "Shop" };
  let updateCalls = 0;
  const companyRef = {
    async get() {
      return { exists: true, data: () => company };
    },
    async update(patch) {
      updateCalls += 1;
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

  const ok = await invoke(handler, {
    user: { userId: "staff" },
    body: {
      instagramUrl: "https://www.instagram.com/shop/",
      facebookUrl: "https://www.facebook.com/shop",
      youtubeUrl: "https://www.youtube.com/@shop",
      threadsUrl: "https://www.threads.net/@shop",
      whatsappUrl: "https://wa.me/85298765432",
    },
  });

  assert.equal(ok.statusCode, 200);
  assert.equal(updateCalls, 1);
  assert.equal(company.instagramUrl, "https://www.instagram.com/shop/");
  assert.equal(company.facebookUrl, "https://www.facebook.com/shop");
  assert.equal(company.youtubeUrl, "https://www.youtube.com/@shop");
  assert.equal(company.threadsUrl, "https://www.threads.net/@shop");
  assert.equal(company.whatsappUrl, "https://wa.me/85298765432");

  const bad = await invoke(handler, {
    user: { userId: "staff" },
    body: { youtubeUrl: "https://evil.example/channel" },
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(updateCalls, 1);
});
