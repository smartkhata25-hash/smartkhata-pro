const { createHash } = require("node:crypto");
const { hasCapability } = require("./offlineCapabilities");

const versions = Object.freeze({ protocolVersion: 1, schemaVersion: 1 });
const trustedContexts = new WeakSet();
const clientFields = new Set([
  "commandId", "documentId", "idempotencyKey", "module", "type", "localSequence",
  "expectedVersions", "dependencies", "businessDate", "ruleVersion",
  "schemaVersion", "protocolVersion", "payload", "payloadHash", "numberAllocation",
]);
const errorCodes = Object.freeze([
  "INVALID_COMMAND", "INVALID_CONTEXT", "UNSUPPORTED_OPERATION", "UNSUPPORTED_VERSION",
  "PAYLOAD_HASH_MISMATCH", "OFFLINE_DISABLED", "OFFLINE_NOT_READY", "FORBIDDEN",
  "AUTHORITY_CONFLICT", "VERSION_CONFLICT", "MISSING_DEPENDENCY", "DUPLICATE_IDENTITY",
  "RULE_VIOLATION", "RETRYABLE", "COMMIT_UNRESOLVED",
]);

class CommandError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CommandError";
    this.code = code;
  }
}

const isIdentity = (value) => typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
const isSequence = (value) => Number.isSafeInteger(value) && value >= 1;
const invalid = (message) => new CommandError("INVALID_COMMAND", message);
const plainObject = (value) => value !== null && typeof value === "object" &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

// Trusted callers construct this only after authenticating and resolving scope.
// A serialized copy has no authority and cannot be bound as a trusted context.
function createExecutionContext({
  tenantId, actorId, clientDeviceId = null, authorityHolderId = null, authorityEpoch = null,
  accountingDomainId, environment, mode = "online",
} = {}) {
  if (![tenantId, actorId, accountingDomainId].every(isIdentity) ||
      ![clientDeviceId, authorityHolderId].every((value) => value === null || isIdentity(value)) ||
      !["cloud", "desktop", "lan"].includes(environment) || !["online", "offline"].includes(mode) ||
      (authorityEpoch !== null && !isSequence(authorityEpoch)) ||
      ((authorityEpoch === null) !== (authorityHolderId === null)) ||
      (mode === "offline" && (!clientDeviceId || !authorityHolderId))) {
    throw new CommandError("INVALID_CONTEXT", "Authenticated execution context is invalid.");
  }
  const context = Object.freeze({
    tenantId, actorId, clientDeviceId, authorityHolderId, authorityEpoch,
    accountingDomainId, environment, mode,
  });
  trustedContexts.add(context);
  return context;
}

function canonicalJson(value, depth = 0) {
  if (depth > 64) throw invalid("Canonical JSON is too deeply nested.");
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))) return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (Reflect.ownKeys(value).length !== value.length + 1) {
      throw invalid("Canonical JSON requires dense arrays.");
    }
    const parts = [];
    for (let i = 0; i < value.length; i++) {
      const item = Object.getOwnPropertyDescriptor(value, i);
      if (!item?.enumerable || !Object.hasOwn(item, "value")) throw invalid("Invalid array entry.");
      parts.push(canonicalJson(item.value, depth + 1));
    }
    return "[" + parts.join(",") + "]";
  }
  if (!plainObject(value) || Object.getOwnPropertySymbols(value).length) {
    throw invalid("Canonical payload must be plain JSON.");
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return "{" + Object.keys(descriptors).sort().map((key) => {
    const property = descriptors[key];
    if (!property.enumerable || !Object.hasOwn(property, "value")) throw invalid("Invalid JSON property.");
    return JSON.stringify(key) + ":" + canonicalJson(property.value, depth + 1);
  }).join(",") + "}";
}

const hashPayload = (payload) =>
  "sha256:" + createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");

function freezeJson(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeJson);
    Object.freeze(value);
  }
  return value;
}

function bindCommand(draft, context) {
  if (!trustedContexts.has(context)) {
    throw new CommandError("INVALID_CONTEXT", "An authenticated execution context is required.");
  }
  if (!plainObject(draft)) throw invalid("Command draft must be a JSON object.");
  const command = JSON.parse(canonicalJson(draft));
  if (Object.keys(command).some((key) => !clientFields.has(key))) {
    throw invalid("Unknown or server-owned command field.");
  }
  if (Object.entries(versions).some(([key, version]) => command[key] !== version)) {
    throw new CommandError("UNSUPPORTED_VERSION", "Command protocol or schema version is unsupported.");
  }
  if (!hasCapability(command.module, command.type)) {
    throw new CommandError("UNSUPPORTED_OPERATION", "Command operation is not registered.");
  }
  const { commandId, documentId, idempotencyKey, businessDate, localSequence,
    ruleVersion, payload, payloadHash, numberAllocation, expectedVersions = [], dependencies = [] } = command;
  if (![commandId, documentId, idempotencyKey, ruleVersion].every(isIdentity) || !plainObject(payload)) {
    throw invalid("Command identity, rule version and object payload are required.");
  }
  const date = typeof businessDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)
    ? new Date(businessDate + "T00:00:00Z") : null;
  if (!date || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== businessDate) {
    throw invalid("Business date must be a valid YYYY-MM-DD date.");
  }
  if ((localSequence !== undefined && !isSequence(localSequence)) ||
      (context.mode === "offline" && !isSequence(localSequence))) throw invalid("Invalid local sequence.");
  if (!Array.isArray(dependencies) || dependencies.some((id) => !isIdentity(id) || id === commandId) ||
      new Set(dependencies).size !== dependencies.length) throw invalid("Invalid command dependencies.");
  if (!Array.isArray(expectedVersions) || expectedVersions.some((entry) => !plainObject(entry) ||
      Object.keys(entry).length !== 2 || !isIdentity(entry.recordId) ||
      !Number.isSafeInteger(entry.version) || entry.version < 0) ||
      new Set(expectedVersions.map(({ recordId }) => recordId)).size !== expectedVersions.length) {
    throw invalid("Invalid expected record versions.");
  }
  if (numberAllocation !== undefined && (!plainObject(numberAllocation) ||
      Object.keys(numberAllocation).length !== 3 ||
      ![numberAllocation.seriesId, numberAllocation.allocationId, numberAllocation.number].every(isIdentity))) {
    throw invalid("Invalid number allocation reference.");
  }
  const hash = hashPayload(payload);
  if (payloadHash !== undefined && payloadHash !== hash) {
    throw new CommandError("PAYLOAD_HASH_MISMATCH", "The supplied hash does not match the payload.");
  }
  return freezeJson({ ...command, ...context, expectedVersions, dependencies, payloadHash: hash });
}

function committedResult(command, value, { replayed = false } = {}) {
  return {
    status: replayed ? "replayed" : "committed",
    commandId: command.commandId,
    documentId: command.documentId,
    value,
  };
}

function requireRuleVersion(command, supportedVersions) {
  if (!(supportedVersions instanceof Set) || !supportedVersions.has(command.ruleVersion)) {
    throw new CommandError("UNSUPPORTED_VERSION", "Accounting rule version is unsupported for this operation.");
  }
}

function failedResult(error) {
  if (!(error instanceof CommandError) || !errorCodes.includes(error.code)) throw error;
  const unresolved = error.code === "COMMIT_UNRESOLVED";
  const retryable = unresolved || error.code === "RETRYABLE";
  return {
    status: unresolved ? "unresolved" : retryable ? "retryable" : "rejected",
    code: error.code, retryable, message: error.message,
  };
}

module.exports = {
  versions, errorCodes, CommandError, canonicalJson, hashPayload, createExecutionContext,
  bindCommand, requireRuleVersion, committedResult, failedResult,
};
