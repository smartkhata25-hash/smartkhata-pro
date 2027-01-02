// Each entry names the tenant boundary used by the corresponding controllers.
const ownership = {
  userId: [
    "Account", "AuditLog", "BusinessAsset", "BusinessAssetCategory",
    "BusinessAssetTransaction", "BusinessLiability", "BusinessLiabilityPayment",
    "BusinessReceivableLoan", "BusinessReceivableLoanPayment", "Category", "Counter",
    "Employee", "EmployeeAdvanceLoan", "EmployeeDesignation", "EmployeePayroll",
    "Expense", "ExpenseTitle", "InventoryTransaction", "Party", "PayBill",
    "PeriodLock", "PrintSetting", "Product", "PurchaseAttachmentStage", "PurchaseInvoice", "ReceivePayment",
    "Supplier", "TravelAirline", "TravelAirport", "TravelBooking", "TravelCity",
    "TravelCurrencySetting", "Traveler", "TravelHotel", "TravelRefund",
    "TravelReminder", "TravelReminderSettings", "TravelService", "TravelServiceCategory",
    "TravelVendorReturn", "UmrahVoucher", "GeneralTravelVoucher", "WhatsAppTemplate",
    "WeavingAttendance", "WeavingAttendanceCorrection", "WeavingBeam", "WeavingBeamSet",
    "WeavingContract", "WeavingCostSnapshot", "WeavingDepartment", "WeavingFabricMovement",
    "WeavingFabricQuality", "WeavingFoldingEntry", "WeavingGodown", "WeavingItem",
    "WeavingKacchiParchi", "WeavingKnottingJob", "WeavingLoom", "WeavingMasterOption",
    "WeavingMoneyTransaction", "WeavingPakkiSettlement", "WeavingParty",
    "WeavingPayrollOperation", "WeavingProductionEntry", "WeavingPurchaseInvoice",
    "WeavingRejectionDue", "WeavingRejectionReceipt", "WeavingSalesInvoice",
    "WeavingSettings", "WeavingShift", "WeavingSizingBill", "WeavingSizingIssue",
    "WeavingSizingReceipt", "WeavingStockAdjustment", "WeavingStockLock",
    "WeavingStockTransaction", "WeavingUnit", "WeavingWorkPeriod", "WeavingYarn",
    "WeavingYarnMovement",
  ],
  createdBy: ["Customer", "Invoice", "JournalEntry", "PurchaseReturn", "Quotation", "RefundInvoice"],
  _id: ["UmrahVoucherProfile"],
  businessOwnerId: [
    "ActivityLog", "InstallmentsAccountEntry", "InstallmentsCommittee", "InstallmentsInvoice",
    "InstallmentsLedgerEntry", "InstallmentsMember", "InstallmentsPaymentAccount",
    "InstallmentsPaymentAllocation", "InstallmentsPaymentTransaction", "InstallmentsProduct",
    "InstallmentsSequence", "InstallmentsSupplier", "InstallmentsSupplierLedgerEntry",
  ],
};

const businessRecords = Object.entries(ownership).flatMap(([field, names]) =>
  names.map((name) => ({ model: require(`../models/${name}`), field })),
);

const accountRecords = ["Installation", "LocalSession", "UserDevice", "Notification", "PersonalNotebook"].map(
  (name) => require(`../models/${name}`),
);

// Financial authority, receipts and sequence evidence follow the separate financial recovery policy.
const retainedRecordFiles = Object.freeze(["FinancialAuthority", "FinancialSync"]);

module.exports = { businessRecords, accountRecords, retainedRecordFiles };
