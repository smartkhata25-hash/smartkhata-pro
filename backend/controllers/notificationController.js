const Notification = require("../models/Notification");
const User = require("../models/User");
const { AccountUnavailable, trackRequest } = require("../services/tenantActivity");

/* ================= SEND NOTIFICATION (ADMIN) ================= */

const sendNotification = async (req, res) => {
  try {
    const { message, userId, type } = req.body;

    if (!message || message.trim() === "") {
      return res.status(400).json({ msg: "Message is required" });
    }

    if (req.user.role !== "admin" || req.user.accountRole !== "owner") {
      return res.status(403).json({ msg: "Access denied" });
    }
    if (userId) {
      const target = await User.findById(userId).select("_id businessOwnerId").lean();
      if (!target) return res.status(404).json({ msg: "User not found" });
      await trackRequest(res, [target._id, target.businessOwnerId || target._id], { allowBlocked: true });
    }
    const notification = await Notification.create({
      message,
      userId: userId || null,
      type: type || "info",
    });

    res.json({
      msg: "Notification sent successfully",
      notification,
    });
  } catch (err) {
    if (err instanceof AccountUnavailable) return res.status(409).json({ msg: err.message });
    console.error("Send Notification Error:", err);
    res.status(500).json({ msg: "Server error" });
  }
};

/* ================= GET MY NOTIFICATIONS ================= */

const getMyNotifications = async (req, res) => {
  try {
    const userId = req.userId;

    const notifications = await Notification.find({
      $or: [{ userId: null }, { userId: userId }],
    })
      .sort({ createdAt: -1 })
      .limit(10);

    res.json(notifications);
  } catch (err) {
    console.error("Fetch Notification Error:", err);
    res.status(500).json({ msg: "Server error" });
  }
};

/* ================= MARK AS SEEN ================= */

const markAsSeen = async (req, res) => {
  try {
    const userId = req.userId;

    await Notification.updateMany(
      {
        $or: [{ userId: null }, { userId: userId }],
        seenBy: { $ne: userId },
      },
      {
        $push: { seenBy: userId },
      },
    );

    res.json({ msg: "Marked as seen" });
  } catch (err) {
    console.error("Mark Seen Error:", err);
    res.status(500).json({ msg: "Server error" });
  }
};

module.exports = {
  sendNotification,
  getMyNotifications,
  markAsSeen,
};
