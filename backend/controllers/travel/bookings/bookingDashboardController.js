const mongoose = require("mongoose");

const TravelBooking = require("../../../models/TravelBooking");
const {
  getTravelDashboardAccountingTotals,
} = require("../../../services/travel/travelAccountingMetricsService");
const {
  DASHBOARD_BOOKING_STATUSES,
  DASHBOARD_UPCOMING_STATUSES,
  ONE_DAY_MS,
  getUserId,
  sendError,
} = require("../../../services/travel/travelBookingService");
const { startOfBusinessDay } = require("../../../utils/businessDate");
const { hasPermission } = require("../../../utils/permissionList");

const canAccess = (req, ...permissions) =>
  req.user?.accountRole === "owner" ||
  permissions.some((permission) =>
    hasPermission(req.user?.permissions || [], permission),
  );

const protectedValue = (allowed, value) => (allowed ? value : null);

const buildDashboardAggregation = ({ userId, now, next30Days }) => [
  {
    $match: {
      userId,
      isActive: true,
      isDeleted: false,
      isVoided: { $ne: true },
      status: { $in: DASHBOARD_BOOKING_STATUSES },
    },
  },
  {
    $facet: {
      total: [{ $count: "count" }],
      upcomingDepartures: [
        {
          $match: {
            status: { $in: DASHBOARD_UPCOMING_STATUSES },
            travelStartDate: { $gte: now, $lt: next30Days },
          },
        },
        { $count: "count" },
      ],
      pendingVisas: [
        { $match: { status: { $in: DASHBOARD_UPCOMING_STATUSES } } },
        { $unwind: "$bookingItems" },
        { $match: { "bookingItems.itemType": "visit_visa" } },
        { $count: "count" },
      ],
      itemCounts: [
        { $unwind: "$bookingItems" },
        {
          $group: {
            _id: "$bookingItems.itemType",
            count: { $sum: 1 },
          },
        },
      ],
    },
  },
];

const buildDashboardResponse = ({
  req,
  summary,
  accounting,
  upcomingBookings,
}) => {
  const itemCounts = new Map(
    (summary?.itemCounts || []).map((row) => [
      row._id,
      Number(row.count || 0),
    ]),
  );
  const upcomingCount = Number(summary?.upcomingDepartures?.[0]?.count || 0);
  const canViewBookings = canAccess(req, "travel.bookings.view");
  const canViewReports = canAccess(req, "travel.reports");
  const canViewReceipts = canAccess(
    req,
    "travel.bookings.view",
    "travel.bookings.edit",
    "travel.payments",
  );
  const canViewCustomers = canAccess(
    req,
    "travel.bookings.view",
    "travel.customers",
    "travel.payments",
  );
  const canViewVendors = canAccess(req, "travel.vendors.view");
  const canViewPayroll = canAccess(req, "payroll.view");

  return {
    totalBookings: protectedValue(
      canViewBookings,
      Number(summary?.total?.[0]?.count || 0),
    ),
    tickets: protectedValue(canViewBookings, Number(itemCounts.get("air_ticket") || 0)),
    visaCases: protectedValue(canViewBookings, Number(itemCounts.get("visit_visa") || 0)),
    umrahBookings: protectedValue(
      canViewBookings,
      Number(itemCounts.get("umrah_package") || 0),
    ),
    hotelBookings: protectedValue(canViewBookings, Number(itemCounts.get("hotel") || 0)),
    upcomingDepartures: protectedValue(canViewBookings, upcomingCount),
    totalSales: protectedValue(canViewReports, accounting.totalSales),
    netTravelRevenue: protectedValue(canViewReports, accounting.netTravelRevenue),
    netTravelCost: protectedValue(canViewReports, accounting.netTravelCost),
    received: protectedValue(canViewReceipts, accounting.received),
    refundPaid: protectedValue(canViewReports, accounting.refundPaid),
    vendorPayments: protectedValue(canViewVendors, accounting.vendorPayments),
    vendorReturnCashReceived: protectedValue(
      canViewVendors,
      accounting.vendorReturnCashReceived,
    ),
    travelExpensePaid: protectedValue(canViewReports, accounting.travelExpensePaid),
    travelCashIn: protectedValue(canViewReports, accounting.travelCashIn),
    travelCashOut: protectedValue(canViewReports, accounting.travelCashOut),
    netTravelCashMovement: protectedValue(
      canViewReports,
      accounting.netTravelCashMovement,
    ),
    customerDue: protectedValue(canViewCustomers, accounting.customerDue),
    customerCredit: protectedValue(canViewCustomers, accounting.customerCredit),
    totalReceivable: protectedValue(canViewReports, accounting.totalReceivable),
    receivableDetails: canViewCustomers ? accounting.receivableDetails || [] : [],
    vendorPayable: protectedValue(canViewVendors, accounting.vendorPayable),
    vendorCredit: protectedValue(canViewVendors, accounting.vendorCredit),
    totalPayable: protectedValue(canViewReports, accounting.totalPayable),
    payableDetails: canViewVendors ? accounting.payableDetails || [] : [],
    employeePayable: protectedValue(canViewPayroll, accounting.employeePayable),
    employeeRecoverable: protectedValue(
      canViewPayroll,
      accounting.employeeRecoverable,
    ),
    employeePayrollCashIn: protectedValue(
      canViewPayroll,
      accounting.employeePayrollCashIn,
    ),
    employeePayrollCashOut: protectedValue(
      canViewPayroll,
      accounting.employeePayrollCashOut,
    ),
    grossProfit: protectedValue(canViewReports, accounting.grossProfit),
    travelExpenses: protectedValue(canViewReports, accounting.travelExpenses),
    netProfit: protectedValue(canViewReports, accounting.netProfit),
    cashInHand: protectedValue(canViewReports, accounting.cashInHand),
    bankBalance: protectedValue(canViewReports, accounting.bankBalance),
    cashAccounts: canViewReports ? accounting.cashAccounts || [] : [],
    bankAccounts: canViewReports ? accounting.bankAccounts || [] : [],
    pendingVisas: protectedValue(
      canViewBookings,
      Number(summary?.pendingVisas?.[0]?.count || 0),
    ),
    missingDocuments: 0,
    upcomingTrips: protectedValue(canViewBookings, upcomingCount),
    upcomingBookings: canViewBookings ? upcomingBookings.map((booking) => ({
      _id: booking._id,
      bookingNumber: booking.bookingNumber || "",
      invoiceNumber: booking.invoiceNumber || "",
      status: booking.status || "",
      serviceType: booking.serviceType || "",
      travelStartDate: booking.travelStartDate || null,
      travelEndDate: booking.travelEndDate || null,
      customer: booking.customerId
        ? {
            _id: booking.customerId._id,
            name: booking.customerId.name || "",
            phone: booking.customerId.phone || "",
          }
        : null,
    })) : [],
  };
};

exports.getTravelDashboardSummary = async (req, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(String(getUserId(req)));
    const now = startOfBusinessDay(new Date());
    const next30Days = new Date(now.getTime() + 30 * ONE_DAY_MS);

    const [summary] = await TravelBooking.aggregate(
      buildDashboardAggregation({ userId, now, next30Days }),
    );

    const [accounting, upcomingBookings] = await Promise.all([
      getTravelDashboardAccountingTotals(userId),
      TravelBooking.find({
        userId,
        isActive: true,
        isDeleted: false,
        isVoided: { $ne: true },
        status: { $in: DASHBOARD_UPCOMING_STATUSES },
        travelStartDate: { $gte: now, $lt: next30Days },
      })
        .select(
          "_id bookingNumber invoiceNumber status serviceType customerId travelStartDate travelEndDate",
        )
        .populate("customerId", "name phone")
        .sort({ travelStartDate: 1, updatedAt: -1 })
        .limit(5)
        .lean(),
    ]);
    res.setHeader("Cache-Control", "private, no-cache");
    return res.json(
      buildDashboardResponse({ req, summary, accounting, upcomingBookings }),
    );
  } catch (error) {
    return sendError(res, error, "Travel dashboard summary failed");
  }
};

exports._test = { buildDashboardAggregation, buildDashboardResponse };
