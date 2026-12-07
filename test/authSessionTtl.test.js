const test = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");
const {
  createRefreshSession,
  rotateRefreshSession,
  revokeRefreshSession,
  revokeAllRefreshSessions,
} = require("../routes/auth/session");
const { backfillAuthSessionTtl, sessionTtlUpdate } = require("../scripts/backfillAuthSessionTtl");

function fixture(initial = {}) {
  const records = new Map(Object.entries(initial));
  let nextId = 0;
  let beforeTransaction;
  function ref(id) {
    return {
      id,
      async update(update) {
        Object.assign(records.get(id), update);
      },
    };
  }
  function snapshot(id, data) {
    return { id, ref: ref(id), exists: data !== undefined, data: () => ({ ...data }) };
  }
  function query(filters = [], limit = Infinity, after = null) {
    return {
      where(field, op, value) {
        assert.equal(op, "==");
        return query([...filters, [field, value]], limit, after);
      },
      orderBy() { return query(filters, limit, after); },
      limit(value) { return query(filters, value, after); },
      startAfter(doc) { return query(filters, limit, doc.id); },
      async get() {
        const docs = [...records.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .filter(([id, data]) =>
            (after === null || id > after) &&
            filters.every(([field, value]) => data[field] === value))
          .slice(0, limit)
          .map(([id, data]) => snapshot(id, data));
        return { docs, empty: docs.length === 0 };
      },
    };
  }
  const db = {
    collection(name) {
      assert.equal(name, "authSessions");
      return {
        ...query(),
        doc() { return ref(`new-${++nextId}`); },
      };
    },
    async runTransaction(fn) {
      if (beforeTransaction) {
        const hook = beforeTransaction;
        beforeTransaction = undefined;
        hook();
      }
      return fn({
        async get(target) {
          return target.id ? snapshot(target.id, records.get(target.id)) : target.get();
        },
        update(target, update) { Object.assign(records.get(target.id), update); },
        set(target, data) { records.set(target.id, { ...data }); },
      });
    },
    batch() {
      const updates = [];
      return {
        update(target, data) { updates.push([target, data]); },
        async commit() {
          for (const [target, data] of updates) await target.update(data);
        },
      };
    },
  };
  return {
    db,
    records,
    beforeNextTransaction(hook) { beforeTransaction = hook; },
  };
}

test("creation and rotation write a timestamp matching rolling and absolute expiry", async () => {
  const { db, records } = fixture();
  const created = await createRefreshSession({
    db, userId: "user", subjectType: "user", rollingDays: 30, absoluteDays: 90,
  });
  const record = records.get(created.sessionId);
  assert.equal(record.deleteAt.toISOString(), record.expiresAt);
  const priorExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  record.expiresAt = priorExpiry;
  record.deleteAt = new Date(priorExpiry);
  const firstRotation = await rotateRefreshSession({
    db, refreshToken: created.refreshToken, subjectType: "user", rollingDays: 30,
  });
  assert.ok(Date.parse(firstRotation.expiresAt) > Date.parse(priorExpiry));
  assert.equal(record.deleteAt.toISOString(), firstRotation.expiresAt);
  const cap = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  record.absoluteExpiresAt = cap;
  const rotated = await rotateRefreshSession({
    db, refreshToken: firstRotation.refreshToken, subjectType: "user", rollingDays: 30,
  });
  assert.equal(rotated.expiresAt, cap);
  assert.equal(record.deleteAt.toISOString(), cap);
  assert.equal(record.expiresAt, cap);
});

test("expiry, logout, device limit, and reset still revoke without deleting other sessions", async () => {
  const { db, records } = fixture();
  const create = (subjectType = "user", metadata = {}) => createRefreshSession({
    db, userId: "same-id", subjectType, rollingDays: 30, absoluteDays: 90, metadata,
  });
  const app = await create();
  const biometric = await create("user", { authMethod: "biometric" });
  const staff = await create("staff");
  await revokeRefreshSession({ db, refreshToken: app.refreshToken, subjectType: "user", reason: "logout" });
  assert.equal(records.get(app.sessionId).revokeReason, "logout");
  assert.equal(records.get(biometric.sessionId).revokedAt, null);
  assert.equal(records.get(staff.sessionId).revokedAt, null);
  await assert.rejects(rotateRefreshSession({
    db, refreshToken: app.refreshToken, subjectType: "user", rollingDays: 30,
  }), /Refresh session expired/);
  records.get(biometric.sessionId).expiresAt = "2000-01-01T00:00:00.000Z";
  await assert.rejects(rotateRefreshSession({
    db, refreshToken: biometric.refreshToken, subjectType: "user", rollingDays: 30,
  }), /Refresh session expired/);
  const first = await create();
  await create();
  await create();
  await create();
  assert.equal(records.get(first.sessionId).revokeReason, "device_limit");
  await revokeAllRefreshSessions({ db, userId: "same-id", subjectType: "user", reason: "password_reset" });
  assert.equal(records.get(staff.sessionId).revokedAt, null);
  assert.equal(records.get(first.sessionId).revokeReason, "device_limit");
  assert.equal(records.size, 7);
});

test("reusing a rotated refresh token revokes the retained session", async () => {
  const { db, records } = fixture();
  const session = await createRefreshSession({
    db, userId: "user", subjectType: "user", rollingDays: 30, absoluteDays: 90,
  });
  await rotateRefreshSession({ db, refreshToken: session.refreshToken, subjectType: "user", rollingDays: 30 });
  await assert.rejects(rotateRefreshSession({
    db, refreshToken: session.refreshToken, subjectType: "user", rollingDays: 30,
  }), /Invalid refresh session/);
  assert.equal(records.get(session.sessionId).revokeReason, "refresh_token_reuse");
  assert.equal(records.get(session.sessionId).deleteAt.toISOString(), records.get(session.sessionId).expiresAt);
});

test("backfill previews, paginates, applies, and reports invalid data without overwriting timestamps", async () => {
  const initial = {};
  for (let i = 0; i < 201; i++) {
    initial[`doc-${String(i).padStart(3, "0")}`] = { expiresAt: "2030-01-01T00:00:00.000Z" };
  }
  initial.invalid = { expiresAt: "not-a-date" };
  initial.existing = { expiresAt: "2030-01-01T00:00:00.000Z", deleteAt: Timestamp.fromDate(new Date("2030-01-01")) };
  const { db, records } = fixture(initial);
  const logs = [];
  const options = { log: (message) => logs.push(message) };
  const expected = { scanned: 203, changed: 201, unchanged: 1, invalid: 1, deleted: 0 };
  assert.deepEqual(await backfillAuthSessionTtl(db, options), expected);
  assert.equal(records.get("doc-000").deleteAt, undefined);
  assert.ok(logs.some((message) => message.includes("invalid:")));
  assert.deepEqual(await backfillAuthSessionTtl(db, { ...options, apply: true }), expected);
  assert.equal(records.get("doc-000").deleteAt.toISOString(), "2030-01-01T00:00:00.000Z");
  assert.equal(records.get("existing").deleteAt.toDate().toISOString(), "2030-01-01T00:00:00.000Z");
  assert.equal(sessionTtlUpdate({
    expiresAt: "2030-01-01T00:00:00.000Z",
    deleteAt: Timestamp.fromDate(new Date("2029-01-01")),
  }).status, "invalid");
  assert.equal(sessionTtlUpdate({ expiresAt: "", deleteAt: null }).status, "invalid");
  assert.equal(sessionTtlUpdate({ expiresAt: null }).status, "invalid");
});

test("backfill uses the current session after a concurrent refresh or deletion", async () => {
  const { db, records, beforeNextTransaction } = fixture({
    a: { expiresAt: "2030-01-01T00:00:00.000Z" },
    b: { expiresAt: "2030-01-01T00:00:00.000Z" },
  });
  const refreshedExpiry = "2030-02-01T00:00:00.000Z";
  beforeNextTransaction(() => {
    records.get("a").expiresAt = refreshedExpiry;
    records.get("a").deleteAt = Timestamp.fromDate(new Date(refreshedExpiry));
    records.delete("b");
  });
  const counts = await backfillAuthSessionTtl(db, { apply: true, log() {} });
  assert.deepEqual(counts, { scanned: 2, changed: 0, unchanged: 1, invalid: 0, deleted: 1 });
  assert.equal(records.get("a").deleteAt.toDate().toISOString(), refreshedExpiry);
});
