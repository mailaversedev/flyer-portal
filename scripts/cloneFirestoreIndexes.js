const { parseArgs } = require("node:util");

const SOURCE_DATABASE = "(default)";
const TARGET_DATABASE = "mailaverse-enterprise";
const INDEX_OPTIONS = [
  "queryScope", "apiScope", "fields", "density", "multikey", "shardCount", "unique",
  "searchIndexOptions",
];

function indexDefinition(index, edition) {
  const definition = Object.fromEntries(
    INDEX_OPTIONS.filter((key) => index[key] !== undefined).map((key) => [key, index[key]]),
  );
  if (edition === "STANDARD" && (!definition.density || definition.density === "SPARSE_ALL")) {
    definition.density = "DENSE";
  } else if (!definition.density || definition.density === "DENSITY_UNSPECIFIED") {
    definition.density = "DENSE";
  }
  return definition;
}

function definitionKey(definition) {
  const { apiScope = "ANY_API", multikey = false, unique = false, shardCount = 0 } = definition;
  return JSON.stringify({ ...definition, apiScope, multikey, unique, shardCount }, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
}

function resourceParts(name, database, kind) {
  const prefix = `${database}/collectionGroups/`;
  const match = name.startsWith(prefix) &&
    name.slice(prefix.length).match(new RegExp(`^([^/]+)/${kind}/(.+)$`));
  if (!match) throw new Error(`Unexpected Firestore ${kind} resource: ${name}`);
  return match.slice(1);
}

async function listAll(request, path, key, filter) {
  const items = [];
  let pageToken;
  do {
    const query = new URLSearchParams();
    if (filter) query.set("filter", filter);
    if (pageToken) query.set("pageToken", pageToken);
    const page = await request("GET", `${path}?${query}`);
    items.push(...(page[key] ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}

async function readDatabase(request, database, includeOverrides = false) {
  const { databaseEdition = "STANDARD" } = await request("GET", database);
  const groups = `${database}/collectionGroups/-`;
  const [indexes, fields] = await Promise.all([
    listAll(request, `${groups}/indexes`, "indexes"),
    includeOverrides
      ? listAll(request, `${groups}/fields`, "fields", "indexConfig.usesAncestorConfig:false")
      : Promise.resolve([]),
  ]);
  return {
    indexes: indexes.map((index) => ({
      group: resourceParts(index.name, database, "indexes")[0],
      definition: indexDefinition(index, databaseEdition),
      state: index.state,
    })),
    overrides: new Map(fields
      .filter(({ indexConfig }) => indexConfig && !indexConfig.usesAncestorConfig)
      .map(({ name, indexConfig }) => {
        const [group, field] = resourceParts(name, database, "fields");
        const indexes = indexConfig.indexes ?? [];
        return [JSON.stringify([group, field]), {
          group, field,
          definitions: indexes.map((index) => indexDefinition(index, databaseEdition)),
          states: indexes.map(({ state }) => state),
          reverting: indexConfig.reverting,
        }];
      })
      .filter(([, { group }]) => group !== "__default__")),
  };
}

function indexKey({ group, definition }) {
  return JSON.stringify([group, definitionKey(definition)]);
}

async function cloneFirestoreIndexes(request, { projectId, apply = false, log = console.log }) {
  const project = `projects/${projectId}/databases`;
  const targetPath = `${project}/${TARGET_DATABASE}`;
  const [source, target] = await Promise.all([
    readDatabase(request, `${project}/${SOURCE_DATABASE}`, true),
    readDatabase(request, targetPath),
  ]);
  const targetIndexes = new Map(target.indexes.map((index) => [indexKey(index), index]));
  const counts = { ready: 0, pending: 0, planned: 0, submitted: 0, conflicts: 0, failed: 0 };

  function report(status, label, detail = "") {
    counts[status]++;
    log(`${status}: ${label}${detail ? ` - ${detail}` : ""}`);
  }

  function reportExisting(label, states) {
    if (states.includes("NEEDS_REPAIR")) report("failed", label, "destination index needs repair");
    else if (states.some((state) => state !== "READY")) report("pending", label);
    else report("ready", label);
  }

  async function submit(label, method, path, body) {
    if (!apply) {
      report("planned", label, JSON.stringify(body));
      return;
    }
    try {
      const operation = await request(method, path, body);
      if (operation.error) throw new Error(operation.error.message);
      report("submitted", label, operation.name);
    } catch (error) {
      report("failed", label, error.message);
    }
  }

  for (const index of source.indexes) {
    const { group, definition } = index;
    const label = `${group} (${definition.queryScope}: ${definition.fields.map((field) => field.fieldPath).join(", ")})`;
    const existing = targetIndexes.get(indexKey(index));
    if (existing) reportExisting(label, [existing.state]);
    else await submit(label, "POST", `${targetPath}/collectionGroups/${encodeURIComponent(group)}/indexes`, definition);
  }

  for (const override of source.overrides.values()) {
    const { group, field, definitions, reverting } = override;
    const label = `${group}.${field} (single-field override)`;
    if (reverting) {
      report("conflicts", label, "index configuration is reverting; rerun after it settles");
    } else if (definitions.length === 0) {
      report("ready", label, "no Enterprise field override needed");
    } else {
      for (const definition of definitions) {
        const index = { group, definition };
        const fieldPaths = definition.fields.map(({ fieldPath }) => fieldPath);
        if (fieldPaths.length !== 1 || fieldPaths[0] !== field) {
          report("failed", label, "source field override is not a single-field index");
          continue;
        }
        const existing = targetIndexes.get(indexKey(index));
        if (existing) reportExisting(label, [existing.state]);
        else {
          await submit(
            label,
            "POST",
            `${targetPath}/collectionGroups/${encodeURIComponent(group)}/indexes`,
            definition,
          );
        }
      }
    }
  }

  return counts;
}

function firestoreRequest(credential) {
  return async (method, path, body) => {
    const { access_token: token } = await credential.getAccessToken();
    const response = await fetch(`https://firestore.googleapis.com/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(`${method} ${path}: HTTP ${response.status}: ${result.error?.message ?? response.statusText}`);
    }
    return result;
  };
}

async function main() {
  const { values } = parseArgs({
    options: { project: { type: "string" }, apply: { type: "boolean" }, help: { type: "boolean" } },
  });
  const usage = "Usage: node scripts/cloneFirestoreIndexes.js --project=PROJECT_ID [--apply]";
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!/^[a-z][a-z0-9-]*[a-z0-9]$/.test(values.project ?? "")) throw new Error(usage);
  const { applicationDefault } = require("firebase-admin/app");
  console.log(`${values.project}: ${SOURCE_DATABASE} -> ${TARGET_DATABASE} (${values.apply ? "APPLY" : "DRY RUN"})`);
  const counts = await cloneFirestoreIndexes(firestoreRequest(applicationDefault()), {
    projectId: values.project, apply: values.apply,
  });
  console.log(JSON.stringify(counts));
  if (counts.conflicts || counts.failed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Firestore index clone failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { cloneFirestoreIndexes };
