module.exports = {
  ...require("./bookings/bookingQueryController"),
  ...require("./bookings/bookingWriteController"),
  ...require("./bookings/bookingStatusController"),
  ...require("./bookings/bookingDashboardController"),
};

const { withLegacyFinancialFence } = require("../../services/financialFence");
for (const operation of [
  "createTravelBooking", "updateTravelBooking", "removeTravelBookingPayment", "archiveTravelBooking", "voidTravelBooking", "updateTravelBookingStatus",
  "cancelTravelBooking",
]) {
  module.exports[operation] = withLegacyFinancialFence(module.exports[operation]);
}
