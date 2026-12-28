const User = require("../models/User");
const Account = require("../models/Account");
const WeavingSalesInvoice = require("../models/WeavingSalesInvoice");
const WeavingFabricMovement = require("../models/WeavingFabricMovement");
const WeavingMoneyTransaction = require("../models/WeavingMoneyTransaction");
const WeavingKacchiParchi = require("../models/WeavingKacchiParchi");
const WeavingPakkiSettlement = require("../models/WeavingPakkiSettlement");
const { generatePdfFromHtml } = require("../services/pdfService");
const service = require("../services/weaving/weavingSalesService");
const { logActivity } = require("../utils/activityLogger");
const { formatMoney } = require("../utils/money");
const { formatReferenceText } = require("../utils/referenceDisplay");
const uid = (req) => req.user?.id || req.userId;
const fail = (res, error, message) => {
  if (error.code === 11000) {
    console.error("WEAVING SALES DUPLICATE KEY:", {
      keyPattern: error.keyPattern || error.errorResponse?.keyPattern || null,

      keyValue: error.keyValue || error.errorResponse?.keyValue || null,

      index: error.index || error.errorResponse?.index || null,

      mongoMessage: error.message,
    });

    return res.status(409).json({
      message:
        "A matching record already exists. Refresh the Sales list before retrying.",
    });
  }

  if (["CastError", "ValidationError"].includes(error.name)) {
    return res.status(400).json({
      message:
        "Review the selected Party, Source Location, quantities and payment details.",
    });
  }

  return res.status(error.statusCode || 500).json({
    message: error.statusCode ? error.message : message,
  });
};
const failKacchi = (res, error, message) => {
  if (error.name === "CastError" || error.name === "ValidationError") {
    const sourceError =
      error.path === "godownId" ||
      Object.keys(error.errors || {}).some(
        (path) => path === "godownId" || path.endsWith(".godownId"),
      );
    return res
      .status(400)
      .json({
        message: sourceError
          ? "Select a valid Source Location for the selected Thans."
          : "Please select valid Contract, Party, Quality and Thans, and review the Kacchi details.",
      });
  }
  return fail(res, error, message);
};
const action = async (req, name, work) => {
  try {
    const data = await work();
    await logActivity({
      req,
      action: name,
      module: "weaving.sales",
      moduleScope: "weaving",
      entityType: data?.constructor?.modelName || "WeavingSales",
      entityId: data?._id,
      title: data?.invoiceNo || data?.pakkiNo || data?.receiptNo || name,
    });
    return data;
  } catch (error) {
    throw error;
  }
};
exports.workspace = async (req, res) => {
  try {
    return res.json({ data: await service.getWorkspace(uid(req), req.query) });
  } catch (error) {
    return fail(res, error, "Failed to load Sales workspace");
  }
};
exports.getInvoice = async (req, res) => {
  try {
    const row = await WeavingSalesInvoice.findOne({
      _id: req.params.id,
      userId: uid(req),
    }).lean();
    if (!row) return res.status(404).json({ message: "Invoice not found" });
    const receipt = await WeavingMoneyTransaction.findOne({
      userId: uid(req),
      salesInvoiceId: row._id,
      requestKey: row.receiptRequestKey,
      status: "posted",
    })
      .select("chequeNo chequeBank chequeDate chequeDueDate")
      .lean();
    const paymentAccount = row.paymentAccountId
      ? await Account.findOne({ _id: row.paymentAccountId, userId: uid(req) })
          .select("name")
          .lean()
      : null;
    const selectedThans =
      row.entryMode === "than"
        ? await WeavingFabricMovement.find({
            userId: uid(req),
            salesInvoiceId: row._id,
            movementType: "sale_out",
            isVoided: false,
          })
            .populate("sourceFoldingEntryId", "thanNo")
            .lean()
        : [];
    const pakki =
      row.sourcePakkiId || row.pakkiId
        ? await WeavingPakkiSettlement.findOne({
            _id: row.sourcePakkiId || row.pakkiId,
            userId: uid(req),
          })
            .populate("partyId", "name")
            .populate("contractId", "contractNo")
            .lean()
        : null;
    return res.json({
      data: {
        ...row,
        paymentAccountName: paymentAccount?.name || "",
        paymentDetails: receipt || {},
        pakki,
        selectedThans: selectedThans.map((m) => ({
          _id: m.sourceFoldingEntryId?._id,
          thanNo: m.sourceFoldingEntryId?.thanNo,
          meter: m.meter,
          weightKg: m.weightKg,
          godownId: m.godownId,
          fabricQualityId: m.fabricQualityId,
          category: m.category,
          ownershipType: m.ownershipType,
        })),
      },
    });
  } catch (error) {
    return fail(res, error, "Failed to load Invoice");
  }
};
exports.createKacchi = async (req, res) => {
  try {
    return res
      .status(201)
      .json({
        data: await action(req, "create_kacchi", () =>
          service.createKacchi(uid(req), req.body),
        ),
      });
  } catch (error) {
    return failKacchi(res, error, "Failed to confirm Kacchi");
  }
};
exports.updateKacchi = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "update_kacchi", () =>
        service.updateKacchi(uid(req), req.params.id, req.body),
      ),
    });
  } catch (error) {
    return failKacchi(res, error, "Failed to update Kacchi");
  }
};
exports.voidKacchi = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "void_kacchi", () =>
        service.voidKacchi(
          uid(req),
          req.params.id,
          req.actorId || uid(req),
          req.body.reason,
        ),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to void Kacchi");
  }
};
exports.confirmPakkiInvoice = async (req, res) => {
  try {
    return res
      .status(201)
      .json({
        data: await action(req, "confirm_pakki_invoice", () =>
          service.confirmPakkiInvoice(
            uid(req),
            req.body,
            req.actorId || uid(req),
          ),
        ),
      });
  } catch (error) {
    return fail(res, error, "Failed to confirm Pakki & Invoice");
  }
};
exports.createPakki = async (req, res) => {
  try {
    return res
      .status(201)
      .json({
        data: await action(req, "finalize_pakki", () =>
          service.createPakki(uid(req), req.body),
        ),
      });
  } catch (error) {
    return fail(res, error, "Failed to finalize Pakki");
  }
};
exports.updatePakki = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "edit_pakki", () =>
        service.updatePakki(
          uid(req),
          req.params.id,
          req.body,
          req.actorId || uid(req),
        ),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to update Pakki");
  }
};
exports.voidPakki = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "void_pakki", () =>
        service.voidPakki(
          uid(req),
          req.params.id,
          req.actorId || uid(req),
          req.body.reason,
        ),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to void Pakki");
  }
};
exports.draftFromPakki = async (req, res) => {
  try {
    return res
      .status(201)
      .json({
        data: await action(req, "create", () =>
          service.createInvoiceFromPakki(
            uid(req),
            req.params.pakkiId,
            req.actorId || uid(req),
          ),
        ),
      });
  } catch (error) {
    return fail(res, error, "Failed to create and post Invoice");
  }
};
exports.createDirect = async (req, res) => {
  try {
    return res
      .status(201)
      .json({
        data: await action(req, "create", () =>
          service.createDirectInvoice(
            uid(req),
            req.body,
            req.actorId || uid(req),
          ),
        ),
      });
  } catch (error) {
    return fail(res, error, "Failed to create and post Direct Sale");
  }
};
exports.updateDraft = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "edit", () =>
        service.updateDraft(
          uid(req),
          req.params.id,
          req.body,
          req.actorId || uid(req),
        ),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to update Invoice");
  }
};
exports.post = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "post", () =>
        service.postInvoice(uid(req), req.params.id, req.actorId || uid(req)),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to post Invoice");
  }
};
exports.void = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "void", () =>
        service.voidInvoice(
          uid(req),
          req.params.id,
          req.actorId || uid(req),
          req.body.reason,
        ),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to void Invoice");
  }
};
exports.receiveRejection = async (req, res) => {
  try {
    return res
      .status(201)
      .json({
        data: await action(req, "receive_rejection", () =>
          service.receiveRejection(uid(req), req.params.dueId, req.body),
        ),
      });
  } catch (error) {
    return fail(res, error, "Failed to receive Rejection");
  }
};
exports.reverseRejection = async (req, res) => {
  try {
    return res.json({
      data: await action(req, "reverse_rejection", () =>
        service.reverseRejection(
          uid(req),
          req.params.id,
          req.actorId || uid(req),
          req.body.reason,
        ),
      ),
    });
  } catch (error) {
    return fail(res, error, "Failed to reverse Rejection Receipt");
  }
};
const esc = (value) =>
  formatReferenceText(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const money = formatMoney;
const parchiHtml = ({
  title,
  number,
  primaryDateLabel,
  primaryDate,
  secondaryDateLabel = "",
  secondaryDate = "",
  contractNo = null,
  showLbs = true,
  partyName,
  quality,
  lines = [],
  totals,
  settlement = null,
  business,
}) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:14mm}body{font-family:Arial;color:#172033}h1{margin:0;color:#0f766e}.head{display:flex;justify-content:space-between;border-bottom:2px solid #0f766e;padding-bottom:12px}.meta{margin:18px 0;display:grid;grid-template-columns:repeat(2,1fr);gap:8px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left}th{background:#ccfbf1}.totals{margin:16px 0 0 auto;width:340px}.totals div{display:flex;justify-content:space-between;padding:5px}.settlement{margin-top:18px;padding:12px;background:#f8fafc}.no-print{margin-bottom:12px}@media print{.no-print{display:none}}</style></head><body><div class="head"><div><h1>${esc(business?.businessName || "Smart Khata")}</h1><div>${esc(business?.address || "")}</div></div><div><b>${esc(title)}</b><br>${esc(number)}</div></div><div class="meta"><div><b>${esc(primaryDateLabel)}:</b> ${esc(primaryDate)}</div>${secondaryDateLabel ? `<div><b>${esc(secondaryDateLabel)}:</b> ${esc(secondaryDate || "-")}</div>` : ""}${contractNo !== null ? `<div><b>Contract No.:</b> ${esc(contractNo || "-")}</div>` : ""}<div><b>Party:</b> ${esc(partyName)}</div><div><b>Quality:</b> ${esc(quality?.name || "-")}${quality?.width ? ` | ${esc(quality.width)}` : ""}</div></div>${lines.length ? `<table><thead><tr><th>Than No.</th><th>Meter</th><th>KG</th></tr></thead><tbody>${lines.map((line) => `<tr><td>${esc(line.thanNo)}</td><td>${money(line.meter)}</td><td>${money(line.weightKg)}</td></tr>`).join("")}</tbody></table>` : ""}<div class="totals"><div><span>Total Than</span><b>${money(totals.than)}</b></div><div><span>Total Meter</span><b>${money(totals.meter)}</b></div><div><span>Total KG</span><b>${money(totals.kg)}</b></div>${showLbs ? `<div><span>Total LBS</span><b>${money(totals.lbs)}</b></div>` : ""}</div>${settlement ? `<div class="settlement"><b>Final Settlement</b><div>Oil Kami: ${money(settlement.oilKamiMeter)} M | Shortage: ${money(settlement.shortageMeter)} M | Rejection: ${money(settlement.rejectionMeter)} M | Other: ${money(settlement.otherMeterDeduction)} M</div><div><b>Saafi / Billable: ${money(settlement.billableMeter)} M</b> | Rate: Rs. ${money(settlement.rate)} | Amount Deduction: Rs. ${money(settlement.amountDeduction)}</div><div>Kacchi: ${esc(settlement.kacchiReference)} | Subtotal: Rs. ${money(settlement.subtotal)}</div><div><b>Final Amount: Rs. ${money(settlement.settlementAmount)}</b></div><div>Credit Days: ${money(settlement.creditDays)} | Due Date: ${esc(settlement.dueDate)}</div><div>Received: Rs. ${money(settlement.invoiceId?.paidAmount)} | Balance: Rs. ${money(settlement.invoiceId?.balanceDue ?? settlement.settlementAmount)} | ${esc(settlement.invoiceId?.paymentStatus || "unpaid")}</div></div>` : ""}<script>if(new URLSearchParams(location.search).get("print")==="1")window.addEventListener("load",()=>window.print())</script></body></html>`;
exports.parchiOutput = async (req, res) => {
  try {
    const userId = uid(req);
    const business = await User.findById(userId)
      .select("businessName address")
      .lean();
    let html;
    let filename;
    if (req.params.kind === "kacchi") {
      const row = await WeavingKacchiParchi.findOne({
        _id: req.params.id,
        userId,
      })
        .populate("partyId", "name")
        .populate("contractId", "contractNo")
        .lean();
      if (!row) return res.status(404).json({ message: "Kacchi not found" });
      html = parchiHtml({
        title:
          row.entryMode === "manual"
            ? "KACCHI - METER DISPATCH"
            : req.query.mode === "quick"
              ? "QUICK KACCHI"
              : "KACCHI - WITH THAN DETAIL",
        number: row.kacchiNo,
        primaryDateLabel: "Dispatch Date",
        primaryDate: row.dispatchDate,
        partyName: row.partyId?.name,
        quality: row.qualitySnapshot,
        contractNo: row.contractId?.contractNo || "-",
        showLbs: false,
        lines:
          row.entryMode === "manual" || req.query.mode === "quick"
            ? []
            : row.lines,
        totals: {
          than: row.totalThan,
          meter: row.totalMeter,
          kg: row.totalKg,
          lbs: row.totalLbs,
        },
        business,
      });
      filename = row.kacchiNo;
    } else {
      const row = await WeavingPakkiSettlement.findOne({
        _id: req.params.id,
        userId,
      })
        .populate("partyId", "name")
        .populate("contractId", "contractNo")
        .populate(
          "invoiceId",
          "paidAmount balanceDue paymentStatus quantity finalRate subtotal grandTotal discountAmount creditDays dueDate",
        )
        .populate("kacchiId", "totalLbs")
        .populate("sourceKacchiId", "totalLbs")
        .lean();
      if (!row) return res.status(404).json({ message: "Pakki not found" });
      const sourceKacchi = row.kacchiId || row.sourceKacchiId;
      html = parchiHtml({
        title: "PAKKI PARCHI / SALES INVOICE",
        number: row.pakkiNo,
        primaryDateLabel: "Pakki Date",
        primaryDate: row.pakkiDate,
        secondaryDateLabel: "Dispatch Date",
        secondaryDate: row.dispatchDate,
        partyName: row.partyId?.name,
        quality: row.qualitySnapshot,
        contractNo: row.contractId?.contractNo || "-",
        showLbs: false,
        lines: [],
        totals: {
          than: row.thanCount,
          meter: row.grossMeter,
          kg: row.grossKg,
          lbs:
            sourceKacchi?.totalLbs || Number(row.grossKg || 0) * 2.2046226218,
        },
        settlement: {
          ...row,
          ...(row.invoiceId
            ? {
                billableMeter: row.invoiceId.quantity,
                rate: row.invoiceId.finalRate,
                subtotal: row.invoiceId.subtotal,
                amountDeduction: row.invoiceId.discountAmount,
                settlementAmount: row.invoiceId.grandTotal,
                creditDays: row.invoiceId.creditDays,
                dueDate: row.invoiceId.dueDate,
              }
            : {}),
        },
        business,
      });
      filename = row.pakkiNo;
    }
    if (req.params.format === "pdf") {
      const pdf = await generatePdfFromHtml(html);
      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename=${filename}.pdf`,
      });
      return res.send(pdf);
    }
    return res.type("html").send(html);
  } catch (error) {
    return fail(res, error, "Failed to prepare Parchi");
  }
};
const invoiceHtml = (invoice, business) => {
  const lines = invoice.lines?.length ? invoice.lines : [{
    description: invoice.description,
    quantity: invoice.quantity,
    uom: invoice.uom,
    rate: invoice.finalRate,
    amount: invoice.subtotal,
  }];
  const amountOnly = invoice.accountingOnly && lines.every((line) => line.uom === "Job");
  const byWeight = !amountOnly && lines.every((line) => String(line.uom || "").toUpperCase() === "KG");
  const quantityHeadings = byWeight ? "<th>KG</th><th>Rate / KG</th>" : "<th>Quantity</th><th>UOM</th><th>Rate</th>";
  const rows = lines.map((line) => `<tr><td>${esc(line.description)}</td><td>${esc(invoice.qualitySnapshot?.name || "-")}</td>
    ${amountOnly ? "" : `<td>${esc(line.quantity)}</td>${byWeight ? "" : `<td>${esc(line.uom)}</td>`}<td>${money(line.rate)}</td>`}
    <td>${money(line.amount)}</td></tr>`).join("");
  const excess = Math.max(0, Number(invoice.receivedNowRequested || 0) - invoice.grandTotal);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page{size:A4;margin:14mm}body{font-family:Arial;color:#172033}h1{margin:0;color:#0f766e}
    .head{display:flex;justify-content:space-between;border-bottom:2px solid #0f766e;padding-bottom:12px}
    .meta{margin:18px 0;display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:9px;text-align:left}
    th{background:#ccfbf1}.totals{margin:16px 0 0 auto;width:320px;break-inside:avoid;page-break-inside:avoid}
    .totals div{display:flex;justify-content:space-between;padding:6px}
    .grand{font-size:17px;font-weight:bold;border-top:2px solid #0f766e}
    @media print{.no-print{display:none}}
    </style></head><body>
    <div class="head"><div><h1>${esc(business?.businessName || "Smart Khata")}</h1><div>${esc(business?.address || "")}</div></div><div><b>SALES INVOICE</b><br>${esc(invoice.invoiceNo)}</div></div>
    <div class="meta"><div><b>Date:</b> ${esc(invoice.invoiceDate)}</div><div><b>Due Date:</b> ${esc(invoice.dueDate || "-")}</div>
    <div><b>Party:</b> ${esc(invoice.partyName)}</div><div><b>Sale Type:</b> ${esc(invoice.saleNature)}</div></div>
    <table><thead><tr><th>Item / Description</th><th>Quality</th>${amountOnly ? "" : quantityHeadings}<th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="totals">
    <div><span>Subtotal</span><b>Rs. ${money(invoice.subtotal)}</b></div>
    <div><span>Discount / Deduction</span><b>Rs. ${money(invoice.discountAmount)}</b></div>
    <div><span>Tax / Charges</span><b>Rs. ${money(invoice.taxAmount)}</b></div>
    <div class="grand"><span>Final Amount</span><b>Rs. ${money(invoice.grandTotal)}</b></div>
    <div><span>Received Amount (Applied)</span><b>Rs. ${money(invoice.paidAmount)}</b></div>
    <div><span>Total Receipt</span><b>Rs. ${money(invoice.receivedNowRequested)}</b></div>
    ${excess > 0 ? `<div><span>Excess / Advance</span><b>Rs. ${money(excess)}</b></div>` : ""}
    <div><span>Balance Due</span><b>Rs. ${money(invoice.balanceDue)}</b></div></div>
    <p><b>Terms / Notes:</b> ${esc(invoice.notes || "-")}</p>
    ${invoice.status !== "posted" ? "<p><b>DRAFT - NOT POSTED</b></p>" : ""}
    <script>if(new URLSearchParams(location.search).get("print")==="1")window.addEventListener("load",()=>window.print())</script></body></html>`;
};
exports.output = async (req, res) => {
  try {
    const invoice = await WeavingSalesInvoice.findOne({
      _id: req.params.id,
      userId: uid(req),
    }).lean();
    if (!invoice) return res.status(404).json({ message: "Invoice not found" });
    if (
      invoice.status === "posted" &&
      (invoice.sourcePakkiId || invoice.pakkiId)
    ) {
      req.params.kind = "pakki";
      req.params.id = String(invoice.sourcePakkiId || invoice.pakkiId);
      return exports.parchiOutput(req, res);
    }
    const business = await User.findById(uid(req))
      .select("businessName address")
      .lean();
    const html = invoiceHtml(invoice, business);
    if (req.params.format === "pdf") {
      const pdf = await generatePdfFromHtml(html);
      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename=${invoice.invoiceNo}.pdf`,
      });
      return res.send(pdf);
    }
    return res.type("html").send(html);
  } catch (error) {
    return fail(res, error, "Failed to prepare Invoice");
  }
};

const { withLegacyFinancialFence } = require("../services/financialFence");
for (const operation of [
  "createKacchi", "updateKacchi", "voidKacchi", "confirmPakkiInvoice", "createPakki", "updatePakki",
  "voidPakki", "draftFromPakki", "createDirect", "updateDraft", "post", "void",
  "receiveRejection", "reverseRejection",
]) {
  exports[operation] = withLegacyFinancialFence(exports[operation]);
}
