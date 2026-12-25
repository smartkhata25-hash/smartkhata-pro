const { getBillWiseReceivableAging } = require("./billWiseAgingService");

const isReceivable = row => row.isOpening || row.sourceType === "sale_invoice";

function outstandingDates(data) {
  return data.rows.filter(row => row.outstanding > 0 && row.journalId && row.invoiceDateKey &&
    isReceivable(row))
    .map(row => [row.journalId, row.invoiceDateKey]);
}

async function addLedgerDays(req, entityType, ledger, built) {
  if (req.user?.billBookEnabled && req.query.book === "1" && (!req.query.moduleScope || req.query.moduleScope === "trading")) {
    const refs = await require("./billBook").references(req.user.id, ledger);
    built.showBook = true;
    ledger.forEach((row, index) => {
      if (row.sourceType === "sale_invoice" && built.rows[index]) {
        built.rows[index].billBookNo = refs.get(String(row.invoiceId));
      }
    });
  }
  if (req.query.days !== "1" || (req.query.moduleScope && req.query.moduleScope !== "trading")) return;
  const data = await getBillWiseReceivableAging({
    userId: req.user.id, entityType, entityId: req.params[entityType + "Id"],
    asOfDate: req.query.endDate || undefined,
  });
  const days = new Map(data.rows.filter(isReceivable)
    .map(row => [row.journalId, row.days]));
  built.showDays = true;
  ledger.forEach((row, index) => {
    if (row.debit > 0 && days.has(String(row._id))) {
      built.rows[index].days = days.get(String(row._id));
      days.delete(String(row._id));
    }
  });
}

module.exports = { outstandingDates, addLedgerDays };
