const mongoose = require("mongoose");

const JournalEntry = require("../models/JournalEntry");
const PayBill = require("../models/PayBill");
const ReceivePayment = require("../models/ReceivePayment");
const TravelBooking = require("../models/TravelBooking");
const TravelRefund = require("../models/TravelRefund");
const TravelVendorReturn = require("../models/TravelVendorReturn");
const { generatePdfFromHtml } = require("../services/pdfService");
const {
  buildTravelInvoicePrint,
  buildTravelPaymentReceiptPrint,
  buildTravelRefundPrint,
  buildTravelVendorReturnPrint,
} = require("../services/travel/travelPrintBuilder");
const {
  TRAVEL_INVOICE_ORIGIN,
  TRAVEL_RECEIVE_PAYMENT_ORIGIN,
  TRAVEL_VENDOR_PAYMENT_ORIGIN,
} = require("../services/travel/travelAccountingMetricsService");
const {
  getUserId,
  populateBooking,
  sendError,
  serializeBooking,
} = require("../services/travel/travelBookingService");
const {
  OUTPUT_TYPES,
  resolveTravelBranding,
  resolveTravelVoucherBranding,
} = require("../services/travel/travelBrandingService");
const { renderTravelInvoiceHtml } = require("../templates/travelInvoiceTemplate");
const {
  renderTravelPaymentReceiptHtml,
} = require("../templates/travelPaymentReceiptTemplate");
const { renderTravelRefundHtml } = require("../templates/travelRefundTemplate");
const {
  renderTravelVendorReturnHtml,
} = require("../templates/travelVendorReturnTemplate");

const safeFilename = (value = "travel-invoice") =>
  String(value || "travel-invoice").replace(/[^a-z0-9._-]+/gi, "-");

const sendHtml = (res, html) => {
  res.set("Content-Type", "text/html; charset=utf-8");

  return res.send(html);
};

// The A5 page comes from the document's own @page rule; an unreadable logo is dropped instead of failing the PDF.
const VOUCHER_PDF_OPTIONS = Object.freeze({
  mediaType: "print",
  waitForImages: true,
  allowBrokenImages: true,
});

const sendPdf = async ({
  res,
  html,
  filePrefix,
  documentNumber,
  pdfOptions = { waitForImages: true, requireImages: true },
}) => {
  const pdfBuffer = await generatePdfFromHtml(html, pdfOptions);

  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename=${filePrefix}-${safeFilename(
      documentNumber,
    )}.pdf`,
  });

  return res.send(pdfBuffer);
};

const assertValidDocumentId = (id, label) => {
  if (!mongoose.Types.ObjectId.isValid(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
};

exports.getTravelBranding = async (req, res) => {
  try {
    const outputType =
      req.query.output === OUTPUT_TYPES.PDF
        ? OUTPUT_TYPES.PDF
        : OUTPUT_TYPES.PRINT;
    const { branding } = await resolveTravelBranding({
      userId: getUserId(req),
      outputType,
    });

    return res.json(branding);
  } catch (error) {
    return sendError(res, error, "Travel branding load failed");
  }
};

const getPaymentLine = (journal, lineType) =>
  (journal.lines || []).find((line) => line.type === lineType) || {};

const AUTO_PAYMENT_DESCRIPTION = /^Travel (?:Receive|Vendor) Payment\b/i;

// Saved remarks only: descriptions generated at posting time are not remarks.
const getPaymentRemarks = (payment) => {
  const notes = String(payment?.notes || "").trim();
  const description = String(payment?.description || "").trim();

  return notes || (AUTO_PAYMENT_DESCRIPTION.test(description) ? "" : description);
};

// One query per document for the active entries of a saved source, with their accounts.
const findVoucherJournals = ({ userId, referenceId, originModule, match }) =>
  JournalEntry.find({
    createdBy: userId,
    referenceId,
    originModule,
    isDeleted: false,
    isReversed: { $ne: true },
    isReversal: { $ne: true },
    ...match,
  })
    .select("sourceType lines")
    .populate("lines.account", "name code category type")
    .sort({ date: 1, time: 1, _id: 1 })
    .lean();

const getTravelBookingDocument = async ({
  req,
  autoPrint = false,
  outputType = OUTPUT_TYPES.PREVIEW,
}) => {
  const userId = getUserId(req);
  const { id } = req.params;

  assertValidDocumentId(id, "booking ID");

  const booking = await populateBooking(
    TravelBooking.findOne({
      _id: id,
      userId,
      isActive: true,
      isDeleted: false,
      isVoided: { $ne: true },
    }),
  ).lean();

  if (!booking) {
    throw Object.assign(new Error("Travel booking not found"), {
      statusCode: 404,
    });
  }

  const [invoiceJournal, { printSetting }] = await Promise.all([
    JournalEntry.findOne({
      createdBy: userId,
      sourceType: "travel_booking",
      originModule: TRAVEL_INVOICE_ORIGIN,
      referenceId: booking._id,
      isDeleted: false,
      isReversed: { $ne: true },
    })
      .select("description")
      .sort({ createdAt: -1, date: -1, time: -1, _id: -1 })
      .lean(),
    resolveTravelBranding({ userId, outputType }),
  ]);
  const built = buildTravelInvoicePrint(
    {
      ...serializeBooking(booking),
      ledgerDescription: invoiceJournal?.description || "",
    },
    printSetting,
  );
  const documentNumber =
    booking.invoiceNumber || booking.bookingNumber || `travel-${id}`;

  return {
    html: renderTravelInvoiceHtml(built, { autoPrint }),
    documentNumber,
  };
};

const getPaymentReceiptDocument = async ({
  req,
  documentType,
  autoPrint = false,
  outputType = OUTPUT_TYPES.PREVIEW,
}) => {
  const userId = getUserId(req);
  const { id } = req.params;
  const isVendor = documentType === "vendor";

  assertValidDocumentId(id, "payment receipt ID");

  const journal = await JournalEntry.findOne({
    _id: id,
    createdBy: userId,
    isDeleted: false,
    isReversed: { $ne: true },
    sourceType: isVendor ? "pay_bill" : "receive_payment",
    originModule: {
      $in: isVendor
        ? [TRAVEL_INVOICE_ORIGIN, TRAVEL_VENDOR_PAYMENT_ORIGIN]
        : [TRAVEL_INVOICE_ORIGIN, TRAVEL_RECEIVE_PAYMENT_ORIGIN],
    },
  })
    .select(
      "date time description billNo sourceType originModule referenceId paymentComponentId customerId supplierId partyId lines",
    )
    .populate("customerId", "name phone email moduleScope")
    .populate("supplierId", "name phone email travelVendorType moduleScope")
    .populate("partyId", "name phone email role moduleScope")
    .populate("lines.account", "name code category type")
    .lean();

  if (!journal) {
    throw Object.assign(new Error("Travel payment receipt not found"), {
      statusCode: 404,
    });
  }

  const paymentLine = getPaymentLine(journal, isVendor ? "credit" : "debit");
  const isStandalone =
    journal.originModule ===
    (isVendor ? TRAVEL_VENDOR_PAYMENT_ORIGIN : TRAVEL_RECEIVE_PAYMENT_ORIGIN);
  const [standalonePayment, invoice, adjustmentJournals, { printSetting }] = await Promise.all([
    isStandalone
      ? (isVendor ? PayBill : ReceivePayment)
          .findOne({
            _id: journal.referenceId,
            userId,
            isDeleted: false,
            isReversed: { $ne: true },
            originModule: isVendor
              ? TRAVEL_VENDOR_PAYMENT_ORIGIN
              : TRAVEL_RECEIVE_PAYMENT_ORIGIN,
          })
          .select(
            "customer supplier partyId date time amount finalAmount actualCashAmount balanceAdjustmentAmount adjustmentType adjustmentAmount discountAmount paymentType billNo account description notes reference originModule",
          )
          .populate(
            isVendor ? "supplier" : "customer",
            isVendor
              ? "name phone email travelVendorType moduleScope"
              : "name phone email moduleScope",
          )
          .populate("partyId", "name phone email role moduleScope")
          .populate("account", "name code category type")
          .lean()
      : null,
    journal.originModule === TRAVEL_INVOICE_ORIGIN
      ? TravelBooking.findOne({
          _id: journal.referenceId,
          userId,
          isActive: true,
          isDeleted: false,
          isVoided: { $ne: true },
        })
          .select(
            "bookingNumber invoiceNumber customerType customerId customerPartyId accountId paymentType vendorPaymentAccountId vendorPaymentType customerPayments vendorPayments notes baseCurrency",
          )
          .populate("customerId", "name phone email moduleScope")
          .populate("customerPartyId", "name phone email role moduleScope")
          .populate("accountId", "name code category type")
          .populate("vendorPaymentAccountId", "name code category type")
          .populate("customerPayments.accountId", "name code category type")
          .populate("vendorPayments.accountId", "name code category type")
          .lean()
      : null,
    isStandalone
      ? findVoucherJournals({
          userId,
          referenceId: journal.referenceId,
          originModule: journal.originModule,
          match: {
            sourceType: {
              $in: isVendor
                ? ["travel_vendor_payment_adjustment"]
                : ["travel_receive_payment_adjustment", "receive_payment_discount"],
            },
          },
        })
      : [],
    resolveTravelVoucherBranding({ userId, outputType }),
  ]);

  const invoicePaymentComponent = invoice && journal.paymentComponentId
    ? (isVendor ? invoice.vendorPayments : invoice.customerPayments)?.find(
        (component) =>
          String(component?.componentId || "") === String(journal.paymentComponentId),
      ) || null
    : null;

  const party = isVendor
    ? standalonePayment?.partyId ||
      standalonePayment?.supplier ||
      journal.partyId ||
      journal.supplierId ||
      null
    : standalonePayment?.partyId ||
      standalonePayment?.customer ||
      journal.partyId ||
      journal.customerId ||
      invoice?.customerPartyId ||
      invoice?.customerId ||
      null;
  const paymentAccount =
    standalonePayment?.account ||
    invoicePaymentComponent?.accountId ||
    (isVendor ? invoice?.vendorPaymentAccountId : invoice?.accountId) ||
    paymentLine.account ||
    null;
  const paymentMethod =
    standalonePayment?.paymentType ||
    invoicePaymentComponent?.paymentType ||
    (isVendor ? invoice?.vendorPaymentType : invoice?.paymentType) ||
    paymentLine.paymentType ||
    "";
  const receiptNumber =
    standalonePayment?.billNo ||
    journal.billNo ||
    invoice?.invoiceNumber ||
    invoice?.bookingNumber ||
    "";
  const legacyDiscount =
    Number(standalonePayment?.adjustmentAmount || 0) > 0
      ? 0
      : Number(standalonePayment?.discountAmount || 0);
  const built = buildTravelPaymentReceiptPrint(
    {
      documentType,
      receiptNumber,
      referenceNo: standalonePayment?.reference || "",
      date: standalonePayment?.date || journal.date,
      journals: [journal, ...adjustmentJournals],
      party,
      invoiceNo: invoice?.invoiceNumber || invoice?.bookingNumber || "",
      paymentMethod,
      paymentAccount,
      amount:
        Number(paymentLine.amount || 0) ||
        Number(standalonePayment?.actualCashAmount || standalonePayment?.finalAmount || standalonePayment?.amount || 0),
      principalAmount: Number(standalonePayment?.amount ?? paymentLine.amount ?? 0),
      actualCashAmount: Number(
        standalonePayment?.actualCashAmount || paymentLine.amount || standalonePayment?.finalAmount || standalonePayment?.amount || 0,
      ),
      adjustmentType: legacyDiscount > 0 ? "discount" : standalonePayment?.adjustmentType || "none",
      adjustmentAmount: legacyDiscount || Number(standalonePayment?.adjustmentAmount || 0),
      balanceAdjustmentAmount: Number(
        standalonePayment?.balanceAdjustmentAmount ?? standalonePayment?.amount ?? paymentLine.amount ?? 0,
      ),
      notes: getPaymentRemarks(standalonePayment),
      currency: invoice?.baseCurrency || "PKR",
    },
    printSetting,
  );

  return {
    html: renderTravelPaymentReceiptHtml(built, { autoPrint }),
    documentNumber: receiptNumber || id,
  };
};

const getTravelRefundDocument = async ({
  req,
  autoPrint = false,
  outputType = OUTPUT_TYPES.PREVIEW,
}) => {
  const userId = getUserId(req);
  const { id } = req.params;

  assertValidDocumentId(id, "refund ID");

  const refund = await TravelRefund.findOne({
    _id: id,
    userId,
    isDeleted: false,
    isReversed: { $ne: true },
  })
    .populate("customerId", "name phone email moduleScope")
    .populate("customerPartyId", "name phone email role moduleScope")
    .populate(
      "originalInvoiceId",
      "bookingNumber invoiceNumber serviceType customerType customerId customerPartyId bookingItems baseCurrency",
    )
    .populate("refundItems.vendorId", "name phone travelVendorType moduleScope")
    .populate("refundItems.vendorPartyId", "name phone email role moduleScope")
    .populate("accountId", "name code category type")
    .lean();

  if (!refund) {
    throw Object.assign(new Error("Travel refund not found"), {
      statusCode: 404,
    });
  }

  // Vendor recovery entries are internal and stay out of this customer document.
  const [{ printSetting }, journals] = await Promise.all([
    resolveTravelVoucherBranding({ userId, outputType }),
    findVoucherJournals({
      userId,
      referenceId: refund._id,
      originModule: "travel_refund",
      match: {
        $or: [
          ...(refund.customerJournalEntryId ? [{ _id: refund.customerJournalEntryId }] : []),
          { sourceType: "refund_payment" },
        ],
      },
    }),
  ]);
  const built = buildTravelRefundPrint(refund, printSetting, journals);

  return {
    html: renderTravelRefundHtml(built, { autoPrint }),
    documentNumber: refund.refundNumber || id,
  };
};

const getTravelVendorReturnDocument = async ({
  req,
  autoPrint = false,
  outputType = OUTPUT_TYPES.PREVIEW,
}) => {
  const userId = getUserId(req);
  const { id } = req.params;

  assertValidDocumentId(id, "vendor return ID");

  const vendorReturn = await TravelVendorReturn.findOne({
    _id: id,
    userId,
    isDeleted: false,
    isReversed: { $ne: true },
  })
    .populate("vendorId", "name phone email travelVendorType moduleScope")
    .populate("vendorPartyId", "name phone email role moduleScope")
    .populate(
      "originalInvoiceId",
      "bookingNumber invoiceNumber serviceType bookingItems baseCurrency",
    )
    .populate("accountId", "name code category type")
    .lean();

  if (!vendorReturn) {
    throw Object.assign(new Error("Travel vendor return not found"), {
      statusCode: 404,
    });
  }

  const [{ printSetting }, journals] = await Promise.all([
    resolveTravelVoucherBranding({ userId, outputType }),
    findVoucherJournals({
      userId,
      referenceId: vendorReturn._id,
      originModule: "travel_vendor_return",
      match: { sourceType: { $in: ["travel_vendor_return", "purchase_return_payment"] } },
    }),
  ]);
  const built = buildTravelVendorReturnPrint(vendorReturn, printSetting, journals);

  return {
    html: renderTravelVendorReturnHtml(built, { autoPrint }),
    documentNumber: vendorReturn.returnNumber || id,
  };
};

exports.previewTravelBookingInvoice = async (req, res) => {
  try {
    const { html } = await getTravelBookingDocument({ req });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel invoice preview failed");
  }
};

exports.printTravelBookingInvoice = async (req, res) => {
  try {
    const { html } = await getTravelBookingDocument({
      req,
      autoPrint: true,
      outputType: OUTPUT_TYPES.PRINT,
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel invoice print failed");
  }
};

exports.generateTravelBookingPdf = async (req, res) => {
  try {
    const { html, documentNumber } = await getTravelBookingDocument({
      req,
      outputType: OUTPUT_TYPES.PDF,
    });

    return await sendPdf({
      res,
      html,
      filePrefix: "Travel-Invoice",
      documentNumber,
    });
  } catch (error) {
    return sendError(res, error, "Travel invoice PDF generation failed");
  }
};

exports.previewTravelReceivePaymentReceipt = async (req, res) => {
  try {
    const { html } = await getPaymentReceiptDocument({
      req,
      documentType: "customer",
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel receive payment receipt preview failed");
  }
};

exports.printTravelReceivePaymentReceipt = async (req, res) => {
  try {
    const { html } = await getPaymentReceiptDocument({
      req,
      documentType: "customer",
      autoPrint: true,
      outputType: OUTPUT_TYPES.PRINT,
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel receive payment receipt print failed");
  }
};

exports.generateTravelReceivePaymentReceiptPdf = async (req, res) => {
  try {
    const { html, documentNumber } = await getPaymentReceiptDocument({
      req,
      documentType: "customer",
      outputType: OUTPUT_TYPES.PDF,
    });

    return await sendPdf({
      res,
      html,
      filePrefix: "TravelReceivePaymentReceipt",
      documentNumber,
      pdfOptions: VOUCHER_PDF_OPTIONS,
    });
  } catch (error) {
    return sendError(res, error, "Travel receive payment receipt PDF failed");
  }
};

exports.previewTravelVendorPaymentReceipt = async (req, res) => {
  try {
    const { html } = await getPaymentReceiptDocument({
      req,
      documentType: "vendor",
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel vendor payment receipt preview failed");
  }
};

exports.printTravelVendorPaymentReceipt = async (req, res) => {
  try {
    const { html } = await getPaymentReceiptDocument({
      req,
      documentType: "vendor",
      autoPrint: true,
      outputType: OUTPUT_TYPES.PRINT,
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel vendor payment receipt print failed");
  }
};

exports.generateTravelVendorPaymentReceiptPdf = async (req, res) => {
  try {
    const { html, documentNumber } = await getPaymentReceiptDocument({
      req,
      documentType: "vendor",
      outputType: OUTPUT_TYPES.PDF,
    });

    return await sendPdf({
      res,
      html,
      filePrefix: "TravelVendorPaymentReceipt",
      documentNumber,
      pdfOptions: VOUCHER_PDF_OPTIONS,
    });
  } catch (error) {
    return sendError(res, error, "Travel vendor payment receipt PDF failed");
  }
};

exports.previewTravelRefund = async (req, res) => {
  try {
    const { html } = await getTravelRefundDocument({ req });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel refund preview failed");
  }
};

exports.printTravelRefund = async (req, res) => {
  try {
    const { html } = await getTravelRefundDocument({
      req,
      autoPrint: true,
      outputType: OUTPUT_TYPES.PRINT,
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel refund print failed");
  }
};

exports.generateTravelRefundPdf = async (req, res) => {
  try {
    const { html, documentNumber } = await getTravelRefundDocument({
      req,
      outputType: OUTPUT_TYPES.PDF,
    });

    return await sendPdf({
      res,
      html,
      filePrefix: "TravelRefund",
      documentNumber,
      pdfOptions: VOUCHER_PDF_OPTIONS,
    });
  } catch (error) {
    return sendError(res, error, "Travel refund PDF failed");
  }
};

exports.previewTravelVendorReturn = async (req, res) => {
  try {
    const { html } = await getTravelVendorReturnDocument({ req });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel vendor return preview failed");
  }
};

exports.printTravelVendorReturn = async (req, res) => {
  try {
    const { html } = await getTravelVendorReturnDocument({
      req,
      autoPrint: true,
      outputType: OUTPUT_TYPES.PRINT,
    });

    return sendHtml(res, html);
  } catch (error) {
    return sendError(res, error, "Travel vendor return print failed");
  }
};

exports.generateTravelVendorReturnPdf = async (req, res) => {
  try {
    const { html, documentNumber } = await getTravelVendorReturnDocument({
      req,
      outputType: OUTPUT_TYPES.PDF,
    });

    return await sendPdf({
      res,
      html,
      filePrefix: "TravelVendorReturn",
      documentNumber,
      pdfOptions: VOUCHER_PDF_OPTIONS,
    });
  } catch (error) {
    return sendError(res, error, "Travel vendor return PDF failed");
  }
};
