const { formatBusinessDate } = require("../utils/businessDate");

const formatDate = (date) => formatBusinessDate(date) || "";
const printText = (value) => value === undefined ? undefined : String(value ?? "").replace(/[&<>"']/g,
  (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));

const safeNumber = (num) => {
  return Number(num || 0);
};

const formatStatus = (status) => {
  if (!status) return "";
  return status.toUpperCase();
};

const formatPaymentType = (type) => {
  if (!type) return "";
  return type.charAt(0).toUpperCase() + type.slice(1);
};

const buildInvoice = (data, docConfig, title) => {
  const setting = docConfig.settings;
  const headerSetting = docConfig.header;
  const layout = docConfig.layout;

  const total = safeNumber(data.totalAmount);
  const discount = safeNumber(data.discountAmount);
  const grandTotal =
    data.grandTotal !== undefined
      ? safeNumber(data.grandTotal)
      : total - discount;

  const paid = safeNumber(data.paidAmount);
  const balance =
    data.balance !== undefined && data.balance !== null
      ? safeNumber(data.balance)
      : grandTotal - paid;
  const invoiceType = (() => {
    if (grandTotal <= 0) return "PAID";
    if (paid > grandTotal) return "ADVANCE";
    if (paid === grandTotal) return "PAID";
    if (paid > 0 && paid < grandTotal) return "PARTIAL";
    return "CREDIT";
  })();

  return {
    documentTitle: title,

    /* ================= HEADER ================= */
    header: setting.showHeader
      ? {
          companyName: headerSetting.companyName || "",
          address: headerSetting.showCompanyAddress
            ? headerSetting.address || ""
            : "",
          phone: headerSetting.showCompanyPhone
            ? headerSetting.phone || ""
            : "",
          taxNumber: headerSetting.showTaxNumber
            ? headerSetting.taxNumber || ""
            : "",
          showLogo: headerSetting.showLogo || false,
          logoUrl:
            headerSetting.showLogo && (headerSetting.logoUrl || headerSetting.logoKey)
              ? headerSetting.logoUrl || require("./r2FileService").getFileUrl(headerSetting.logoKey)
              : "",
          headerSize: layout?.headerSize || "normal",
        }
      : null,

    /* ================= DOCUMENT INFO ================= */
    documentInfo: {
      billNo: data.billNo || "",
      date: formatDate(data.invoiceDate),
      time: data.invoiceTime || "",
      status: setting.showStatus ? formatStatus(data.status) : null,
      type: invoiceType,
    },

    /* ================= PARTY ================= */
    party: {
      label: data.partyLabel || "Customer",
      labelKey: data.partyLabelKey || "",
      balanceLabel: data.balanceLabel || "",
      balanceLabelKey: data.balanceLabelKey || "",
      name: data.customerName || "",
      phone: data.customerPhone || "",
      by: setting.showBy ? data.by || "" : "",
      customerTotalBalance:
        setting.showCustomerTotalBalance &&
        data.customerTotalBalance !== undefined
          ? safeNumber(data.customerTotalBalance)
          : null,
    },

    /* ================= TABLE STRUCTURE ================= */
    columns: {
      showDescription: setting.showDescription,
      showUOM: setting.showUOM,

      showNetTotal: setting.showNetTotal,

      showCustomerTotalBalance: setting.showCustomerTotalBalance,

      rowHeight: layout?.rowHeight || "medium",
      tableDensity: layout?.tableDensity || "standard",

      // ✅ NEW: COLUMN SIZE CONTROL
      columnSizes: layout?.columnSizes || {
        name: "medium",
        description: "medium",
        uom: "medium",
        quantity: "medium",
        price: "medium",
        total: "medium",
      },
    },

    /* ================= ITEMS ================= */
    items: (data.items || []).map((item) => ({
      // Print data holds scalar identifiers only: a populated product document (Mongoose internals) never enters it.
      productId: item.productId?._id != null ? String(item.productId._id) : item.productId == null ? item.productId : String(item.productId),
      name: printText(item.postedProduct?.name) ?? (item.name || item.productId?.name || ""),
      description: printText(item.postedProduct?.description) ?? (item.description || item.productId?.description || ""),
      uom: printText(item.postedProduct?.unit) ?? (item.uom || item.unit || item.productId?.uom || item.productId?.unit || ""),
      quantity: safeNumber(item.quantity),
      price: safeNumber(item.price),
      total: safeNumber(item.total),
    })),

    /* ================= TOTALS ================= */
    totals: {
      totalAmount: total,
      discountAmount: discount > 0 ? discount : null,
      grandTotal: grandTotal,
      paidAmount: setting.showPaid && paid !== null ? paid : null,
      balance: setting.showBalance && balance !== null ? balance : null,
    },
    /* ================= PAYMENT ================= */
    paymentInfo: setting.showPaymentType
      ? {
          paymentType: formatPaymentType(data.paymentType),
        }
      : null,

    /* ================= FOOTER ================= */
    footer: setting.showFooter
      ? {
          message: headerSetting.footerMessage || "",
          showStamp: setting.showStamp,
          footerSize: layout?.footerSize || "normal",
          footerBehavior:
            layout?.footerBehavior === "hideIfNoSpace"
              ? "hideIfNoSpace"
              : "auto",
        }
      : null,

    /* ================= PAGE SETTINGS ================= */
    page: {
      pageWidth: layout?.pageWidth || "standard",
    },
  };
};

const buildSaleInvoicePrint = (invoice, printSetting) => {
  if (!printSetting || !printSetting.sales) {
    throw new Error("Sales print settings missing");
  }

  const doc = printSetting.sales;

  return buildInvoice(invoice, doc, "Sale Invoice");
};

const buildSaleReturnPrint = (refund, printSetting) => {
  if (!printSetting || !printSetting.saleReturn) {
    throw new Error("Sale return print settings missing");
  }

  const doc = printSetting.saleReturn;

  return buildInvoice(refund, doc, "Sale Return");
};

const buildQuotationPrint = (quotation, printSetting) => {
  if (!printSetting || !printSetting.sales) {
    throw new Error("Sales print settings missing");
  }

  const built = buildInvoice(
    {
      ...quotation,
      billNo: quotation.quotationNo,
      invoiceDate: quotation.quotationDate,
      invoiceTime: quotation.quotationTime,
      totalAmount: quotation.subTotal,
      paidAmount: 0,
      paymentType: "",
      customerTotalBalance: undefined,
    },
    printSetting.sales,
    "Quotation",
  );

  built.documentInfo.status = null;
  built.documentInfo.type = null;
  built.totals.paidAmount = null;
  built.totals.balance = null;
  built.paymentInfo = null;
  built.party.customerTotalBalance = null;
  built.columns.showCustomerTotalBalance = false;
  built.page.isQuotation = true;

  return built;
};

const buildPurchaseInvoicePrint = (invoice, printSetting) => {
  if (!printSetting || !printSetting.purchase) {
    throw new Error("Purchase print settings missing");
  }

  const doc = printSetting.purchase;

  return buildInvoice(
    {
      ...invoice,
      partyLabelKey: "supplier",
      customerName: invoice.supplierName || invoice.customerName || "",
      customerPhone: invoice.supplierPhone || invoice.customerPhone || "",
    },
    doc,
    "Purchase Invoice",
  );
};

const { formatReferencesForDisplay } = require("../utils/referenceDisplay");

module.exports = {
  buildSaleInvoicePrint: (invoice, settings, enabled = false) => {
    const refs = require("./billBook").printReferences(invoice, settings.sales?.settings?.billNumberMode, enabled);
    const result = formatReferencesForDisplay(buildSaleInvoicePrint(invoice, settings));
    Object.assign(result.documentInfo, refs);
    if (invoice.offlineNumberAllocation) result.documentInfo.billNo = invoice.billNo;
    return result;
  },
  buildQuotationPrint: (...args) => formatReferencesForDisplay(buildQuotationPrint(...args)),
  buildSaleReturnPrint: (...args) => formatReferencesForDisplay(buildSaleReturnPrint(...args)),
  buildPurchaseInvoicePrint: (invoice, settings) => {
    const result = formatReferencesForDisplay(buildPurchaseInvoicePrint(invoice, settings));
    if (invoice.internalDocumentNumber) {
      result.documentInfo.supplierReference = invoice.billNo || "";
      result.documentInfo.billNo = invoice.internalDocumentNumber;
    }
    return result;
  },
};
