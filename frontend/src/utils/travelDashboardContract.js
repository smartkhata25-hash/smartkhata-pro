export const TRAVEL_DASHBOARD_CARD_FIELDS = Object.freeze([
  'totalBookings',
  'tickets',
  'visaCases',
  'umrahBookings',
  'hotelBookings',
  'upcomingDepartures',
  'netTravelRevenue',
  'received',
  'customerDue',
  'vendorPayable',
  'employeeRecoverable',
  'employeePayable',
  'netProfit',
]);

export const isValidTravelDashboardSummary = (data) =>
  Boolean(data) &&
  TRAVEL_DASHBOARD_CARD_FIELDS.every(
    (field) =>
      Object.prototype.hasOwnProperty.call(data, field) &&
      (data[field] === null || Number.isFinite(Number(data[field])))
  );
