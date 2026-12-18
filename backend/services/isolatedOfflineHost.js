const { assertSyntheticFinancialDatabase, bindHostedFinancialEvidence } = require("./financialFence");
const { inspectOfflineIndexes } = require("./offlineFinancialIndexes");

const tenantId = /^[a-f0-9]{24}$/;
const databaseName = "smartkhata_authority_test";
const replicaName = "smartkhataOfflineUat";
const PRODUCTION = "production";
const deny = (detail) => { throw Object.assign(new Error(
  "The isolated offline host requires its dedicated authenticated loopback replica, exact test cohort and HTTPS test frontend."
), { code: "ISOLATED_OFFLINE_HOST_INVALID", ...(detail && { detail }) }); };

const list = (value) => (value || "").split(",");

// Explicit tenant authorization: every Trading tenant is an offline reader, every provisional writer is a Trading tenant.
function checkCohort(env) {
  const readers = list(env.SMARTKHATA_OFFLINE_READ_TENANTS);
  const trading = list(env.SMARTKHATA_TRADING_OFFLINE_TENANTS);
  const writers = env.SMARTKHATA_TRADING_PROVISIONAL_TENANTS?.split(",") ?? [];
  if (![readers, trading].every((ids) => ids.every((id) => tenantId.test(id)) && new Set(ids).size === ids.length) ||
      readers.length !== trading.length || trading.some((id) => !readers.includes(id)) || new Set(writers).size !== writers.length ||
      writers.some((id) => !trading.includes(id)) ||
      !env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY || !env.JWT_SECRET) deny("cohort");
  return readers;
}

function checkIsolatedOfflineHost(env) {
  if (!env.SMARTKHATA_OFFLINE_HOST_MODE) {
    if (env.SMARTKHATA_TRADING_PROVISIONAL_TENANTS) deny();
    return false;
  }
  // Production is verified after the database connects. A failure there keeps offline financial operations closed
  // and never stops the online service.
  if (env.SMARTKHATA_OFFLINE_HOST_MODE === PRODUCTION) return true;
  if (env.SMARTKHATA_OFFLINE_HOST_MODE !== "isolated-loopback" || env.HOST !== "127.0.0.1") deny();

  let database;
  let web;
  try {
    database = new URL(env.MONGO_URI);
    web = new URL(env.SMARTKHATA_OFFLINE_TEST_WEB_ORIGIN);
  } catch { deny(); }

  const settings = database.searchParams;
  const expected = { directConnection: "true", replicaSet: replicaName, authSource: databaseName };
  if (database.protocol !== "mongodb:" || database.hostname !== "127.0.0.1" || !database.port ||
      !database.username || !database.password || database.pathname !== "/" + databaseName || database.hash ||
      [...settings].length !== Object.keys(expected).length || Object.entries(expected).some(([key, value]) =>
        settings.getAll(key).length !== 1 || settings.get(key) !== value)) deny();

  const browserOrigins = (env.SMARTKHATA_CORS_ORIGINS || "").split(",").map((value) => value.trim());
  if (web.protocol !== "https:" || web.origin !== env.SMARTKHATA_OFFLINE_TEST_WEB_ORIGIN ||
      web.hostname === "localhost" || web.username || web.password || browserOrigins.length !== 2 ||
      !browserOrigins.includes(web.origin) || !browserOrigins.includes("app://smart-khata")) deny();
  checkCohort(env);
  return true;
}

const productionKeys = ["SMARTKHATA_OFFLINE_HOST_MODE", "MONGO_URI", "SMARTKHATA_OFFLINE_PRODUCTION_DATABASE", "SMARTKHATA_OFFLINE_READ_PRIVATE_KEY"];
const fingerprint = (env) => JSON.stringify(productionKeys.map((key) => env[key] ?? null));

// Configuration-only checks. The database name is pinned explicitly so that the mode cannot open on another database.
// Which businesses may use Offline is not configuration: the Super Admin entitlement stored in the database decides.
function checkProductionOfflineHost(env) {
  if (env.SMARTKHATA_OFFLINE_HOST_MODE !== PRODUCTION) deny("mode");
  const name = /^mongodb(?:\+srv)?:\/\/[^/?#]+\/([^?#]*)/.exec(env.MONGO_URI || "")?.[1];
  if (!name || name !== env.SMARTKHATA_OFFLINE_PRODUCTION_DATABASE || name === databaseName) deny("database");
  if (!env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY || !env.JWT_SECRET) deny("signing");
  return name;
}

// One verified production host, set up once: the server itself confirms the replica set, a least-privilege login and the
// 13 provisioned indexes. Per business, connected financial writes then take the offline fence only where the Super Admin
// has enabled Offline (the lease is kept afterwards, so turning Offline off never strands or bypasses an offline writer).
async function bindProductionOfflineDatabase(connection, env) {
  const name = checkProductionOfflineHost(env);
  const pinned = fingerprint(env);
  const client = connection.getClient?.();
  if (connection.readyState !== 1 || connection.name !== name || !client) deny("connection");
  const { db } = connection;
  const replica = await db.admin().command({ hello: 1 });
  if (typeof replica.setName !== "string" || !replica.setName || replica.isWritablePrimary !== true) deny("replica set");
  const status = await db.command({ connectionStatus: 1 });
  const roles = status.authInfo?.authenticatedUserRoles ?? [];
  if (status.authInfo?.authenticatedUsers?.length !== 1 || !roles.length ||
      roles.some(({ role, db: scope }) => scope !== name || !["read", "readWrite"].includes(role))) deny("least privilege");
  const indexes = await inspectOfflineIndexes(db);
  if (indexes.missing.length || indexes.conflicts.length) deny("indexes");
  if (fingerprint(env) !== pinned) deny("environment changed");
  const { Package } = require("./offlinePackage");
  // A business that the Super Admin has switched on at least once. Records of businesses that never had Offline do not exist.
  const entitled = async (tenantId, session) => tenantId.length === 24 && Boolean(await Package.exists({ _id: tenantId, "settings.enabled": true }).session(session ?? null));
  bindHostedFinancialEvidence(connection, { client, name, tenants: entitled,
    valid: () => env.SMARTKHATA_OFFLINE_HOST_MODE === PRODUCTION && fingerprint(env) === pinned });
}

async function verifyProductionOfflineDatabase(connection, env) {
  try {
    await bindProductionOfflineDatabase(connection, env);
    console.log("Offline financial mode verified for this production host.");
    return true;
  } catch (error) {
    console.error("Offline financial mode stays closed:", error.detail || error.code || error.name);
    return false;
  }
}

async function verifyIsolatedOfflineReplica(connection, env = process.env) {
  if (env.SMARTKHATA_OFFLINE_HOST_MODE === PRODUCTION) return verifyProductionOfflineDatabase(connection, env);
  assertSyntheticFinancialDatabase();
  const replica = await connection.db.admin().command({ hello: 1 });
  if (replica.setName !== replicaName || replica.isWritablePrimary !== true ||
      replica.hosts?.length !== 1 || !/^127\.0\.0\.1:\d+$/.test(replica.hosts[0])) deny();
}

module.exports = { checkIsolatedOfflineHost, verifyIsolatedOfflineReplica, checkProductionOfflineHost };
