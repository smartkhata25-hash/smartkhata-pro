const asyncHandler = require("express-async-handler");
const { getAgingReportData } = require("../services/agingService");

const getAgingReport = asyncHandler(async (req, res) => {
  try {
    const data = await getAgingReportData({
      userId: req.user?.id || req.userId,
      asOfDate: req.query.asOfDate,
    });
    res.json(data);
  } catch (error) {
    if (!error.statusCode) throw error;
    res.status(error.statusCode).json({ message: error.message });
  }
});

module.exports = { getAgingReport };
