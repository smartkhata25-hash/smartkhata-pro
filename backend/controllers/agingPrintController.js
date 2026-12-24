const buildAgingPrintData = require("../services/agingPrintBuilder");
const generateAgingReportHTML = require("../templates/agingReportTemplate");
const { generatePdfFromHtml } = require("../services/pdfService");

// 🔹 existing aging report logic
const { getAgingReportData } = require("../services/agingService");
const { getLedgerPrintHeader } = require("../services/ledgerPrintHeaderService");
const { getAgingAsOfDate } = require("../services/tradingAgingAllocation");

async function buildReport(req, output) {
  const userId = req.user?.id || req.userId;
  const { searchName, onlyWithDue, lang, size } = req.query;
  const asOfDate = getAgingAsOfDate(req.query.asOfDate);
  const [aging, header] = await Promise.all([
    getAgingReportData({ userId, asOfDate, searchName, onlyWithDue }),
    getLedgerPrintHeader(userId, "trading", output),
  ]);
  const built = buildAgingPrintData({ asOfDate, aging, header, lang });
  return generateAgingReportHTML(built, size || "A5");
}

const getAgingReportHtml = async (req, res) => {
  try {
    const html = await buildReport(req, "print");

    res.set({
      "Content-Type": "text/html",
    });

    return res.send(html);
  } catch (error) {
    return res.status(500).send("Failed to generate aging HTML");
  }
};

/* =========================================================
   GENERATE AGING REPORT PDF
========================================================= */

const generateAgingReportPdf = async (req, res) => {
  try {
    const html = await buildReport(req, "pdf");

    // 🔹 Convert to PDF
    const pdfBuffer = await generatePdfFromHtml(html);

    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename=Customer-Aging-Report.pdf`,
      "Content-Length": pdfBuffer.length,
    });

    return res.send(pdfBuffer);
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Aging report PDF generation failed" });
  }
};

module.exports = {
  getAgingReportHtml,
  generateAgingReportPdf,
};
