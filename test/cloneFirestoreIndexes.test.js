const assert = require("node:assert/strict");
const test = require("node:test");
const { cloneFirestoreIndexes } = require("../scripts/cloneFirestoreIndexes");

const projectId = "test-project";
const source = `projects/${projectId}/databases/(default)`;
const target = `projects/${projectId}/databases/mailaverse-enterprise`;
const scope = "/collectionGroups/";
const header = { fieldPath: "header", searchConfig: { textSpec: { indexSpecs: [
  { indexType: "TOKENIZED", matchType: "MATCH_GLOBALLY" },
] } } };
const textIndex = {
  queryScope: "COLLECTION",
  density: "DENSE",
  fields: [header],
  searchIndexOptions: { textLanguage: "en" },
};
const legacyIndex = {
  queryScope: "COLLECTION_GROUP",
  fields: [
    { fieldPath: "tags", arrayConfig: "CONTAINS" },
    { fieldPath: "createdAt", order: "DESCENDING" },
    { fieldPath: "__name__", order: "DESCENDING" },
  ],
};
const ascendingIndex = {
  queryScope: "COLLECTION",
  fields: [{ fieldPath: "header", order: "ASCENDING" }],
};

function index(database, group, id, definition, state = "READY") {
  return { name: `${database}${scope}${group}/indexes/${id}`, state, ...definition };
}

function field(database, suffix, indexes) {
  return {
    name: `${database}${scope}${suffix}`,
    ttlConfig: { state: "ACTIVE" },
    indexConfig: { indexes },
  };
}

function mockFirestore(responses, onWrite = () => ({ name: `${target}/operations/copy` })) {
  const writes = [];
  const readPaths = [];
  const request = async (method, path, body) => {
    if (method !== "GET") {
      writes.push({ method, path, body });
      return onWrite(method, path, body);
    }
    readPaths.push(path);
    const [resource, query] = path.split("?");
    const params = new URLSearchParams(query);
    if (resource.endsWith("/-/fields")) {
      assert.equal(params.get("filter"), "indexConfig.usesAncestorConfig:false");
    }
    if (resource === source) return {};
    if (resource === target) return { databaseEdition: "ENTERPRISE" };
    assert.match(resource, /\/collectionGroups\/-\/(fields|indexes)$/);
    return responses[`${resource}${params.has("pageToken") ? `:${params.get("pageToken")}` : ""}`] ?? {};
  };
  return { request, writes, readPaths };
}

test("dry-run follows all index and field pages without modifying Firestore", async () => {
  const { request, writes, readPaths } = mockFirestore({
    [`${source}${scope}-/indexes`]: {
      indexes: [index(source, "flyers", "legacy", legacyIndex)], nextPageToken: "next+indexes",
    },
    [`${source}${scope}-/indexes:next+indexes`]: {
      indexes: [index(source, "flyers", "search", textIndex)],
    },
    [`${source}${scope}-/fields`]: {
      fields: [field(source, "__default__/fields/*", [ascendingIndex])], nextPageToken: "next fields",
    },
    [`${source}${scope}-/fields:next fields`]: {
      fields: [field(source, "flyers/fields/header", [ascendingIndex])],
    },
    [`${target}${scope}-/indexes`]: { nextPageToken: "target" },
    [`${target}${scope}-/indexes:target`]: {
      indexes: [index(target, "flyers", "different-id", { ...textIndex, apiScope: "ANY_API" }, "CREATING")],
    },
  });

  const counts = await cloneFirestoreIndexes(request, { projectId, log() {} });
  assert.deepEqual(counts, { ready: 0, pending: 1, planned: 2, submitted: 0, conflicts: 0, failed: 0 });
  assert.equal(writes.length, 0);
  assert.equal(readPaths.length, 8);
});

test("apply writes only missing definitions and does not copy TTL or server metadata", async () => {
  const { request, writes } = mockFirestore({
    [`${source}${scope}-/indexes`]: { indexes: [
      index(source, "flyers", "legacy", legacyIndex),
      index(source, "flyers", "search", textIndex),
    ] },
    [`${source}${scope}-/fields`]: { fields: [
      field(source, "flyers/fields/`skip#this`", []),
      field(source, "flyers/fields/header", [{ ...ascendingIndex, state: "READY" }]),
      field(source, "jetsoPosts/fields/header", [{ ...ascendingIndex, name: "", state: "READY" }]),
    ] },
  });

  const counts = await cloneFirestoreIndexes(request, { projectId, apply: true, log() {} });
  assert.deepEqual(counts, { ready: 1, pending: 0, planned: 0, submitted: 4, conflicts: 0, failed: 0 });
  assert.deepEqual(writes, [
    { method: "POST", path: `${target}${scope}flyers/indexes`, body: { ...legacyIndex, density: "DENSE" } },
    { method: "POST", path: `${target}${scope}flyers/indexes`, body: textIndex },
    {
      method: "POST",
      path: `${target}${scope}flyers/indexes`,
      body: { ...ascendingIndex, density: "DENSE" },
    },
    {
      method: "POST",
      path: `${target}${scope}jetsoPosts/indexes`,
      body: { ...ascendingIndex, density: "DENSE" },
    },
  ]);
});

test("apply reports API failures and skips empty single-field exemptions", async () => {
  const { request, writes } = mockFirestore({
    [`${source}${scope}-/indexes`]: { indexes: [
      index(source, "flyers", "legacy", legacyIndex), index(source, "flyers", "search", textIndex),
    ] },
    [`${source}${scope}-/fields`]: { fields: [field(source, "flyers/fields/header", [])] },
  }, (method, path, body) => {
    if (body.fields[0].fieldPath === "tags") throw new Error("Rejected index");
    return { name: `${target}/operations/next` };
  });
  const messages = [];

  const counts = await cloneFirestoreIndexes(request, { projectId, apply: true, log: (message) => messages.push(message) });
  assert.deepEqual(counts, { ready: 1, pending: 0, planned: 0, submitted: 1, conflicts: 0, failed: 1 });
  assert.deepEqual(writes.map(({ method }) => method), ["POST", "POST"]);
  assert.match(messages.join("\n"), /Rejected index/);
  assert.match(messages.join("\n"), /no Enterprise field override needed/);
});
