const { randomUUID } = require("node:crypto");
const User = require("../models/User");
const Installation = require("../models/Installation");

class AccountUnavailable extends Error {
  constructor() {
    super("Account is blocked, unavailable, or undergoing deletion.");
  }
}

async function isDeviceBlocked(userId) {
  return Boolean(await Installation.exists({ userId })) &&
    !(await Installation.exists({ userId, isActive: true }));
}

async function beginActivity(userId, { allowBlocked = false } = {}) {
  const token = randomUUID();
  const filter = { _id: userId, isDeleted: { $ne: true }, deletionPending: { $ne: true } };
  if (!allowBlocked) filter.adminBlocked = { $ne: true };
  const result = await User.updateOne(filter, { $push: { activeOperations: token } }, { timestamps: false });
  if (!result.matchedCount) throw new AccountUnavailable();
  return () => User.updateOne({ _id: userId }, { $pull: { activeOperations: token } }, { timestamps: false });
}

async function trackRequest(res, ids, options) {
  const releases = [];
  const release = () => Promise.all(releases.map((end) => end()));
  try {
    for (const id of new Set(ids.map(String))) {
      releases.push(await beginActivity(id, options));
    }
  } catch (error) {
    await release();
    throw error;
  }
  // A dropped connection may never emit finish. Wait for the controller to
  // end the response before releasing its guard even if the client went away.
  let released = false;
  const complete = () => {
    if (released) return;
    released = true;
    release().catch((error) => console.error("Account activity release failed:", error.name));
  };
  res.once("finish", complete);
  if (typeof res.end === "function") {
    const end = res.end;
    res.end = function guardedEnd(...args) {
      try {
        return end.apply(this, args);
      } finally {
        complete();
      }
    };
  }
}

module.exports = { AccountUnavailable, beginActivity, isDeviceBlocked, trackRequest };
