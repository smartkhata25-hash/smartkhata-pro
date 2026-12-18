const { createHash, randomUUID } = require("node:crypto");
const path = require("node:path");
const Stage = require("../models/PurchaseAttachmentStage");
const PurchaseInvoice = require("../models/PurchaseInvoice");
const PurchaseReturn = require("../models/PurchaseReturn");
const { uploadFile, deleteFile } = require("./r2FileService");

const majority = { writeConcern: { w: "majority" } };
const hash = (data) => createHash("sha256").update(data).digest("hex");

const describePurchaseFiles = (files) => files.map((file) => ({
  name: file.originalname,
  type: file.mimetype,
  hash: hash(file.buffer),
}));

async function stagePurchaseFiles(files, descriptors, userId, moduleName = "purchase-invoices") {
  if (!files.length) return { stageId: null, attachments: [] };

  // Content identity remains stable. Each HTTP attempt owns separate objects so
  // cleaning up a failed attempt cannot remove a concurrent winner's files.
  const attempt = randomUUID();
  const keys = descriptors.map(({ name, type, hash: digest }, index) => {
    const extension = type?.startsWith("image/") ? ".webp" : path.extname(name || "");
    return `users/${userId}/${moduleName}/${attempt}-${index}-${digest}${extension}`;
  });
  const stage = new Stage({
    userId,
    keys,
    cleanupAfter: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  await stage.save({ w: "majority" });

  const attachments = [];
  for (const [index, file] of files.entries()) {
    const uploaded = await uploadFile({
      buffer: file.buffer,
      userId,
      moduleName,
      originalName: file.originalname,
      mimeType: file.mimetype,
      key: keys[index],
    });
    attachments.push({
      key: uploaded.key,
      type: uploaded.mimeType,
      size: uploaded.size,
      originalName: uploaded.originalName,
    });
  }
  return { stageId: stage._id, attachments };
}

async function consumePurchaseFileStage(stageId, userId, session) {
  if (!stageId) return;
  const result = await Stage.deleteOne({ _id: stageId, userId, cleaning: false }, { session });
  if (result.deletedCount !== 1) {
    throw new Error("Purchase attachments are no longer staged. Retry the same save.");
  }
}

async function cleanExpiredPurchaseFiles() {
  const stages = await Stage.find({ cleanupAfter: { $lte: new Date() } })
    .sort("cleanupAfter").limit(50).lean();
  for (const stage of stages) {
    // This write and the transaction's stage removal conflict. If the invoice
    // commits first, there is no stage left to claim.
    const claimed = await Stage.updateOne({ _id: stage._id }, { $set: { cleaning: true } }, majority);
    if (claimed.matchedCount !== 1) continue;
    try {
      for (const key of stage.keys) {
        const invoice = await PurchaseInvoice.exists({
          userId: stage.userId,
          $or: [{ "attachments.key": key }, { attachment: key }],
        }).read("primary").readConcern("majority");
        const returned = !invoice && await PurchaseReturn.exists({
          createdBy: stage.userId,
          $or: [{ "attachments.key": key }, { attachmentUrl: key }],
        }).read("primary").readConcern("majority");
        if (!invoice && !returned) await deleteFile(key);
      }
      await Stage.deleteOne({ _id: stage._id, cleaning: true }, majority);
    } catch (error) {
      console.error("Purchase attachment cleanup failed:", error.name);
      await Stage.updateOne({ _id: stage._id }, {
        $set: { cleanupAfter: new Date(Date.now() + 60 * 60 * 1000) },
      }, majority);
    }
  }
}

function startPurchaseAttachmentCleanup() {
  let cleanup;
  const timer = setInterval(() => {
    if (cleanup) return;
    cleanup = cleanExpiredPurchaseFiles().catch((error) => {
      console.error("Purchase attachment sweep failed:", error.name);
    }).finally(() => { cleanup = undefined; });
  }, 60 * 60 * 1000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await cleanup;
  };
}

module.exports = {
  describePurchaseFiles,
  stagePurchaseFiles,
  consumePurchaseFileStage,
  cleanExpiredPurchaseFiles,
  startPurchaseAttachmentCleanup,
};
