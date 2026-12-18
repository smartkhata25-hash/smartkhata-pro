const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const Account = require("../models/Account");
const { hashPayload } = require("./accountingCommand");
const { nextOnlinePaymentNumber } = require("./onlinePaymentNumbers");
const { fenceCloudFinancialWrite, authorityError } = require("./financialFence");
const { recalculateAccountBalances } = require("../utils/accountHelper");
const { recordTradingReplicaChange } = require("./tradingReplicaJournal");
const { isPeriodLocked } = require("../utils/periodLockHelper");

function requestIdentity(req, tenantId, kind) {
  const key = req.get("Idempotency-Key");
  if (!key) return { _id: new mongoose.Types.ObjectId() };
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw authorityError("INVALID_PAYMENT_KEY", "The payment request key is invalid.", 400);
  const _id = new mongoose.Types.ObjectId(createHash("sha256").update(JSON.stringify([tenantId, req.actorId || tenantId, kind, key])).digest("hex").slice(0, 24));
  const files = (req.files || []).map(({ originalname, mimetype, buffer }) => [originalname, mimetype, createHash("sha256").update(buffer).digest("hex")]);
  return { _id, createRequestHash: hashPayload([req.body, files]) };
}

async function ownedPaymentAccounts(userId, ids, session) {
  const accounts = [...new Set(ids.map(String))];
  if (!accounts.every(mongoose.isObjectIdOrHexString) || await Account.countDocuments({ _id: { $in: accounts }, userId,
    isDeleted: { $ne: true } }).session(session) !== accounts.length) {
    throw authorityError("PAYMENT_ACCOUNT_INVALID", "A payment account is unavailable for this business.", 400);
  }
}

async function postOnlinePayment(req, { userId, kind, model, date, upload, remove }, post) {
  const identity = requestIdentity(req, String(userId), kind);
  const findExisting = (session = null) => identity.createRequestHash ? model.findOne({ _id: identity._id, userId }).select("+createRequestHash").session(session) : null;
  const replay = (record) => {
    if (record.createRequestHash !== identity.createRequestHash) {
      throw authorityError("PAYMENT_IDENTITY_CONFLICT", "This payment request already has a different payload.");
    }
    return { record, replayed: true };
  };
  const prior = await findExisting();
  if (prior) return replay(prior);
  const attachments = [];
  const cleanup = () => Promise.allSettled(attachments.map(remove));
  try { await upload(attachments); }
  catch (error) { await cleanup(); throw error; }

  let session;
  let transactionAttempted = false;
  try {
    // Initializing the historic floor consumes no document number.
    await nextOnlinePaymentNumber(kind, userId, { initializeOnly: true });
    session = await mongoose.startSession();
    transactionAttempted = true;
    const result = await session.withTransaction(async () => {
      const existing = await findExisting(session);
      if (existing) return replay(existing);
      await fenceCloudFinancialWrite(userId, `trading.${kind}.create`, session);
      if (await isPeriodLocked(userId, date, session)) {
        throw authorityError("ACCOUNTING_PERIOD_LOCKED", "The accounting period is locked.", 423);
      }
      const billNo = await nextOnlinePaymentNumber(kind, userId, { session });
      const { record, journals, partyName } = await post({ identity, attachments, billNo, session });
      const accounts = journals.flatMap(({ lines }) => lines.map(({ account }) => account));
      await recalculateAccountBalances(accounts, session);
      await recordTradingReplicaChange(userId, { accounts,
        receipts: kind === "receipt" ? [record._id] : [], payments: kind === "payment" ? [record._id] : [] }, session);
      return { record, partyName, replayed: false };
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    if (result.replayed) await cleanup();
    return result;
  } catch (error) {
    const existing = await findExisting()?.catch(() => null);
    if (existing) {
      if (!existing.attachments?.some(({ key }) => attachments.some((item) => item.key === key))) await cleanup();
      return replay(existing);
    }
    if (!transactionAttempted || error.statusCode || error.name === "ValidationError") await cleanup();
    throw error;
  } finally { await session?.endSession(); }
}

module.exports = { postOnlinePayment, ownedPaymentAccounts };
