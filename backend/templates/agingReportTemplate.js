const { agingLayout, escape, reconciliation, formatMoney } = require("./agingPrintLayout");

module.exports = (data, size = "A5") => agingLayout(data, size, label => {
  const { rows, summary } = data;
  const amounts = values => values.map(value => '<td class="num">' + formatMoney(value) + '</td>').join("");
  return {
    title: label("Customer Aging Report"),
    content: '<p><strong>' + label("Receivable") + ': ' + formatMoney(summary.grandTotal) + '</strong></p>' +
      '<table><thead><tr><th style="width:30%">' + label("Customer") + '</th>' +
      ["0-30", "31-60", "61-90", "91+", label("Total")].map(text => '<th>' + text + '</th>').join("") +
      '</tr></thead><tbody>' + rows.map(row => '<tr><td>' + escape(row.customer) + '<small>' +
        reconciliation(row, label) + '</small></td>' + amounts([row.recent, row.mid1, row.mid2, row.oldest, row.total]) + '</tr>').join("") +
      '<tr class="total"><td>' + label("Total") + '</td>' +
      amounts([summary.totalRecent, summary.totalMid1, summary.totalMid2, summary.totalOldest, summary.grandTotal]) +
      '</tr></tbody></table>',
  };
});
