const paymentIdentityError = (message) =>
  Object.assign(new Error(message), { statusCode: 409 });

const removeTravelBookingPaymentComponent = (booking, journal) => {
  if (journal.sourceType === "receive_payment") {
    if (Array.isArray(booking.customerPayments)) {
      const componentId = String(journal.paymentComponentId || "");
      const index = booking.customerPayments.findIndex(
        (payment) =>
          componentId &&
          String(payment.componentId || "") === componentId &&
          String(payment.journalEntryId || "") === String(journal._id),
      );
      if (index < 0) {
        throw paymentIdentityError("Exact customer payment component cannot be resolved safely");
      }
      booking.customerPayments.splice(index, 1);
      booking.receivedAmount = booking.customerPayments.reduce(
        (sum, payment) => sum + Number(payment.receivedAmount || 0),
        0,
      );
    } else {
      if (String(booking.paymentJournalEntryId || "") !== String(journal._id)) {
        throw paymentIdentityError("Customer payment identity does not match this invoice");
      }
      booking.receivedAmount = 0;
      booking.paymentType = "credit";
      booking.accountId = null;
    }

    return "customer payment";
  }

  if (
    journal.sourceType !== "pay_bill" ||
    !Array.isArray(booking.vendorPayments) ||
    !(booking.vendorPaymentJournalEntryIds || []).some(
      (id) => String(id) === String(journal._id),
    )
  ) {
    throw paymentIdentityError("Exact vendor payment component cannot be resolved safely");
  }

  const componentId = String(journal.paymentComponentId || "");
  const index = booking.vendorPayments.findIndex(
    (payment) =>
      componentId &&
      String(payment.componentId || "") === componentId &&
      String(payment.journalEntryId || "") === String(journal._id),
  );
  if (index < 0) {
    throw paymentIdentityError("Exact vendor payment component cannot be resolved safely");
  }
  booking.vendorPayments.splice(index, 1);
  booking.vendorPaidTotal = booking.vendorPayments.reduce(
    (sum, payment) => sum + Number(payment.paidAmount || 0),
    0,
  );

  return "vendor payment";
};

module.exports = { removeTravelBookingPaymentComponent };
