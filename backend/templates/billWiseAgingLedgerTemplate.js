const { agingLayout, escape, reconciliation, formatMoney } = require("./agingPrintLayout");

module.exports = (data, size = "A4") => agingLayout(data, size, label => {
  const { rows, entity, summary, issues } = data;
  const amounts = values => values.map(value => '<td class="num">' + formatMoney(value) + '</td>').join("");
  const reasons = { unmatchedReversal: "Unmatched reversal", unmatchedRefundPayment: "Unmatched refund payout",
    unavailableInvoiceAllocation: "Linked bill missing or ambiguous" };
  const body = rows.map(row => {
    const reference = row.isOpening ? label("Opening Balance") + " " + row.billNo :
      row.billNo || row.description || row.sourceType;
    return '<tr><td>' + escape(reference) + '</td><td dir="ltr">' + escape(row.invoiceDate) +
      (row.dueDate ? '<small>' + label("Due") + ': ' + escape(row.dueDate) + '</small>' : '') +
      '</td><td>' + row.days + '</td>' + amounts([row.originalAmount, row.paidAdjusted, row.outstanding]) + '</tr>';
  }).join("");
  const columns = ["Bill No", "Date", "Days", "Original amount", "Paid / Adjusted", "Outstanding"];
  return {
    title: label(data.entityType === "party" ? "Party Aging Ledger" : "Customer Aging Ledger"),
    subtitle: '<h2>' + escape(entity.name) + '</h2>' + escape(entity.phone),
    content: '<p><strong>' + label("Outstanding") + ': ' + formatMoney(summary.totalOutstanding) + '</strong></p>' +
      '<p>' + ["0-30", "31-60", "61-90", "91+"].map((name, i) =>
        name + ': ' + formatMoney(Object.values(summary.buckets)[i])).join(" | ") + '</p>' +
      '<table><thead><tr>' + columns.map((name, i) => '<th style="width:' + [18,19,8,18,18,19][i] + '%">' + label(name) + '</th>').join("") +
      '</tr></thead><tbody>' + body + '<tr class="total"><td colspan="3">' + label("Total") + '</td>' +
      amounts([summary.originalTotal, summary.paidAdjustedTotal, summary.totalOutstanding]) + '</tr></tbody></table>' +
      '<p>' + reconciliation(summary, label) + '</p>' + issues.map(issue => '<p>' + label(reasons[issue.reason]) +
        ' | ' + escape(issue.billNo || issue.journalId) + ' | ' + escape(issue.date) + ' | ' + formatMoney(issue.amount) + '</p>').join(""),
  };
});
