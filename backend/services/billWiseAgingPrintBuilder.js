const { formatBusinessDate } = require("../utils/businessDate");


const buildBillWiseAgingPrintData = ({ agingData, header, lang = "en" }) => ({
  ...agingData,
  header,
  lang,
  asOfDate: formatBusinessDate(agingData.asOfDate),
  rows: agingData.rows.map(row => ({
    ...row,
    invoiceDate: formatBusinessDate(row.invoiceDateKey),
    dueDate: row.dueDateKey ? formatBusinessDate(row.dueDateKey) : "",
  })),
});

const { formatReferencesForDisplay } = require("../utils/referenceDisplay");
module.exports = (...args) => formatReferencesForDisplay(buildBillWiseAgingPrintData(...args));
