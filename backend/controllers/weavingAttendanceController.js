const mongoose = require("mongoose");

const Employee = require("../models/Employee");
const EmployeePayroll = require("../models/EmployeePayroll");
const WeavingAttendance = require("../models/WeavingAttendance");
const WeavingAttendanceCorrection = require("../models/WeavingAttendanceCorrection");
const WeavingDepartment = require("../models/WeavingDepartment");
const WeavingShift = require("../models/WeavingShift");
const WeavingUnit = require("../models/WeavingUnit");
const WeavingWorkPeriod = require("../models/WeavingWorkPeriod");
const { logActivity } = require("../utils/activityLogger");
const { PERMISSIONS } = require("../utils/permissionList");
const { recalculateTouchedAccounts } = require("../services/employee/employeeAccountingService");
const { reconcileEmployeeDateDutyState } = require("../services/weaving/weavingDutyStateService");
const { reviseFinalizedPayrollsForAttendance } = require("../services/weaving/weavingPayrollService");

const WEAVING_SCOPE = "weaving";
const BUSINESS_TIME_ZONE = "Asia/Karachi";
const BUSINESS_UTC_OFFSET = "+05:00";
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUS_VALUES = new Set(["present", "absent", "leave"]);

const getUserId = (req) => req.user?.id || req.userId;
const getActorId = (req) => req.actorId || req.user?.actorId || getUserId(req);

const createHttpError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const sendError = (res, error, fallback = "Attendance request failed") => {
  console.error(fallback, error);
  return res.status(error.statusCode || 500).json({
    message: error.message || fallback,
  });
};

const normalizeText = (value = "") => String(value || "").trim();

const previousDateKey = (dateKey) => {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

const nextDateKey = (dateKey) => {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const toPlain = (value) =>
  value && typeof value.toObject === "function" ? value.toObject() : value;

const idOf = (value) => {
  if (!value) return "";
  if (value._id) return String(value._id);
  return String(value);
};

const sameId = (left, right) => idOf(left) === idOf(right);

const normalizeObjectId = (value, label, required = false) => {
  const text = normalizeText(value);

  if (!text) {
    if (required) {
      throw createHttpError(`${label} is required`, 400);
    }

    return "";
  }

  if (!mongoose.Types.ObjectId.isValid(text)) {
    throw createHttpError(`${label} is invalid`, 400);
  }

  return text;
};

const getBusinessDateKey = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw createHttpError("Attendance date is invalid", 400);
  }

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const lookup = parts.reduce((acc, part) => {
    if (part.type !== "literal") {
      acc[part.type] = part.value;
    }
    return acc;
  }, {});

  return `${lookup.year}-${lookup.month}-${lookup.day}`;
};

const normalizeDateKey = (value = new Date()) => {
  const text = normalizeText(value);

  if (!text) {
    return getBusinessDateKey();
  }

  const match = text.match(DATE_KEY_PATTERN);
  if (!match) {
    throw createHttpError("Attendance date is required", 400);
  }

  const dateKey = match[0];
  const parsed = new Date(`${dateKey}T00:00:00${BUSINESS_UTC_OFFSET}`);

  if (Number.isNaN(parsed.getTime()) || getBusinessDateKey(parsed) !== dateKey) {
    throw createHttpError("Attendance date is invalid", 400);
  }

  return dateKey;
};

const businessDateTime = (dateKey, timeValue) => {
  const time = TIME_PATTERN.test(normalizeText(timeValue))
    ? normalizeText(timeValue)
    : "23:59";

  return new Date(`${dateKey}T${time}:00${BUSINESS_UTC_OFFSET}`);
};

const addDays = (date, days) => {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
};

const buildLockState = (dateKey, shift = {}) => {
  const todayKey = getBusinessDateKey();
  const startTime = normalizeText(shift.startTime);
  const endTime = normalizeText(shift.endTime);

  if (dateKey > todayKey) {
    return {
      locked: true,
      reason: "future_date",
    };
  }

  if (!startTime || !endTime) {
    return {
      locked: dateKey !== todayKey,
      reason: dateKey === todayKey ? "open" : "historical_date",
    };
  }

  const now = new Date();
  const startAt = businessDateTime(dateKey, startTime);
  let endAt = businessDateTime(dateKey, endTime);

  if (endAt <= startAt) {
    endAt = addDays(endAt, 1);
  }

  return {
    locked: now > endAt || dateKey > todayKey,
    reason: now > endAt ? "shift_closed" : "open",
    startAt,
    endAt,
  };
};

const canOverrideAttendance = (req) => {
  return req.user?.accountRole === "owner";
};

const canManageAttendance = (req) => {
  if (req.user?.accountRole === "owner") return true;

  const permissions = Array.isArray(req.user?.permissions)
    ? req.user.permissions
    : [];

  return (
    permissions.includes(PERMISSIONS.WEAVING_ATTENDANCE.MANAGE) ||
    permissions.includes(PERMISSIONS.WEAVING_ATTENDANCE.OVERRIDE)
  );
};

const assertEditable = ({ req, lockState }) => {
  if (!canManageAttendance(req)) {
    throw createHttpError("You do not have permission to manage attendance", 403);
  }

  if (lockState.locked && !canOverrideAttendance(req)) {
    throw createHttpError("Attendance is locked for this shift", 423);
  }
};

const assertPostedPayrollCorrectionAllowed = ({ req, affectsPostedPayroll }) => {
  if (affectsPostedPayroll && !canOverrideAttendance(req)) {
    throw createHttpError("Only Owner / Main Account may correct attendance included in finalized payroll", 403);
  }
};

const assertNoUnauthorizedPostedPayrollEdit = async ({ req, context, preparedRows, session }) => {
  if (canOverrideAttendance(req)) return;
  const originalIds = preparedRows.map((row) => row.employee._id);
  const requestedReplacementIds = preparedRows.map((row) => row.replacement?._id).filter(Boolean);
  const existingReplacementRows = await WeavingAttendance.find({
    userId: context.userId,
    moduleScope: WEAVING_SCOPE,
    attendanceDate: context.dateKey,
    shiftId: context.shift._id,
    replacementForEmployeeId: { $in: originalIds },
    generatedByReplacement: true,
  }).select("employeeId").session(session);
  const employeeIds = [...new Set([
    ...originalIds.map(idOf),
    ...requestedReplacementIds.map(idOf),
    ...existingReplacementRows.map((row) => idOf(row.employeeId)),
  ].filter(Boolean))];
  const affectsPostedPayroll = employeeIds.length > 0 && Boolean(await EmployeePayroll.exists({
    userId: context.userId,
    moduleScope: WEAVING_SCOPE,
    employeeId: { $in: employeeIds },
    isDeleted: false,
    status: { $in: ["posted", "finalized", "partially_paid", "paid"] },
    $and: [
      { $or: [{ segmentStart: { $lte: context.dateKey } }, { periodStart: { $lte: context.dateKey } }] },
      { $or: [
        { calculationThroughDate: { $gte: context.dateKey } },
        { segmentEnd: { $gte: context.dateKey } },
        { periodEnd: { $gte: context.dateKey } },
      ] },
    ],
  }).session(session));
  assertPostedPayrollCorrectionAllowed({ req, affectsPostedPayroll });
};

const buildAttendanceCorrectionDocument = ({ context, actorId, candidate, current, revision }) => {
  if (!revision) return null;
  const next = current || {};
  const document = {
    userId: context.userId,
    employeeId: candidate.employeeId,
    attendanceId: candidate.attendanceId,
    attendanceDate: context.dateKey,
    shiftId: context.shift._id,
    previousStatus: candidate.previousStatus || "",
    newStatus: next.status || "",
    previousOtHours: Number(candidate.previousOtHours || 0),
    newOtHours: Number(next.otHours || 0),
    previousIsDoubleDuty: Boolean(candidate.previousIsDoubleDuty),
    newIsDoubleDuty: Boolean(next.isDoubleDuty),
    previousReplacementEmployeeId: candidate.previousReplacementEmployeeId || null,
    newReplacementEmployeeId: next.replacementEmployeeId || null,
    previousReplacementForEmployeeId: candidate.previousReplacementForEmployeeId || null,
    newReplacementForEmployeeId: next.replacementForEmployeeId || null,
    actorId,
    payrollId: revision.payrollId,
    payrollIds: [revision.payrollId],
    oldPayrollNetAmount: revision.oldNetSalary,
    revisedPayrollNetAmount: revision.newNetSalary,
    oldJournalEntryId: revision.oldJournalEntryId || null,
    reversalJournalEntryIds: revision.reversalJournalEntryIds,
    newJournalEntryId: revision.newJournalEntryId || null,
  };
  const changed = document.previousStatus !== document.newStatus
    || document.previousOtHours !== document.newOtHours
    || document.previousIsDoubleDuty !== document.newIsDoubleDuty
    || idOf(document.previousReplacementEmployeeId) !== idOf(document.newReplacementEmployeeId)
    || idOf(document.previousReplacementForEmployeeId) !== idOf(document.newReplacementForEmployeeId);
  return changed ? document : null;
};

const resolveUnit = async (userId, unitId) => {
  const id = normalizeObjectId(unitId, "Unit", true);
  const unit = await WeavingUnit.findOne({
    _id: id,
    userId,
    moduleScope: WEAVING_SCOPE,
    isDeleted: false,
    isActive: { $ne: false },
  }).lean();

  if (!unit) {
    throw createHttpError("Unit not found", 404);
  }

  return unit;
};

const resolveShift = async (userId, shiftId) => {
  const id = normalizeObjectId(shiftId, "Shift", true);
  const shift = await WeavingShift.findOne({
    _id: id,
    userId,
    moduleScope: WEAVING_SCOPE,
    isDeleted: false,
    isActive: { $ne: false },
  }).lean();

  if (!shift) {
    throw createHttpError("Shift not found", 404);
  }

  return shift;
};

const getAttendanceContext = async ({ req, source }) => {
  const userId = getUserId(req);
  const dateKey = normalizeDateKey(source.date || source.attendanceDate);
  const [unit, shift] = await Promise.all([
    resolveUnit(userId, source.unitId),
    resolveShift(userId, source.shiftId),
  ]);
  const lockState = buildLockState(dateKey, shift);

  return {
    userId,
    actorId: getActorId(req),
    dateKey,
    unit,
    shift,
    lockState,
  };
};

const buildUnitLabel = (unit = {}) =>
  unit.name ? `Unit ${unit.unitNo} - ${unit.name}` : `Unit ${unit.unitNo}`;

const buildEmployeeSnapshot = ({ employee, unit, shift }) => ({
  unitId: unit._id,
  unitNo: unit.unitNo || 0,
  unitName: buildUnitLabel(unit),
  shiftId: shift._id,
  shiftName: shift.name || "",
  employeeId: employee._id,
  employeeNo: employee.employeeNo || "",
  employeeName: employee.name || "",
  departmentId: employee.departmentId || null,
  departmentName: employee.departmentName || "",
  designationId: employee.designationId || null,
  designationName: employee.designationName || "",
  employeeShiftId: employee.shiftId || null,
  employeeShiftName: employee.shiftName || "",
});

const normalizeStatus = (value = "") => {
  const status = normalizeText(value).toLowerCase();
  return STATUS_VALUES.has(status) ? status : "";
};

const normalizeOtHours = (value) => {
  if (value === "" || value === null || value === undefined) return 0;

  const number = Number(value);

  if (!Number.isFinite(number) || number < 0 || number > 24) {
    throw createHttpError("OT Hours must be between 0 and 24", 400);
  }

  return Math.round(number * 100) / 100;
};

const normalizeNote = (value) => normalizeText(value).slice(0, 200);

const getAttendanceListOrder = (employee = {}) =>
  Number.isFinite(employee.attendanceListOrder)
    ? employee.attendanceListOrder
    : Number(employee.listOrder || 0);

const compareAttendanceEmployees = (left = {}, right = {}) =>
  getAttendanceListOrder(left) - getAttendanceListOrder(right) ||
  Number(left.listOrder || 0) - Number(right.listOrder || 0) ||
  String(left.name || "").localeCompare(String(right.name || "")) ||
  idOf(left).localeCompare(idOf(right));

const joinedByDateQuery = (dateKey) => ({
  $or: [
    { joiningDate: null },
    { joiningDate: { $exists: false } },
    { joiningDate: { $lte: new Date(`${dateKey}T23:59:59${BUSINESS_UTC_OFFSET}`) } },
  ],
});

const serializeRow = ({ record = null, employee = null, locked = false }) => {
  const source = toPlain(record) || {};
  const employeeRow = toPlain(employee) || {};

  return {
    attendanceId: source._id ? String(source._id) : "",
    employeeId: String(source.employeeId || employeeRow._id || ""),
    employeeName: source.employeeName || employeeRow.name || "",
    employeeNo: source.employeeNo || employeeRow.employeeNo || "",
    listOrder: employeeRow.listOrder || 0,
    attendanceListOrder: getAttendanceListOrder(employeeRow),
    departmentId: idOf(source.departmentId || employeeRow.departmentId),
    departmentName: source.departmentName || employeeRow.departmentName || "",
    designationName: source.designationName || employeeRow.designationName || "",
    employeeShiftId: idOf(source.employeeShiftId || employeeRow.shiftId),
    employeeShiftName: source.employeeShiftName || employeeRow.shiftName || "",
    status: source.status || "",
    note: source.note || "",
    otHours: source.otHours || "",
    dutyType: source.dutyType || "normal",
    isDoubleDuty: Boolean(source.isDoubleDuty),
    replacementEmployeeId: idOf(source.replacementEmployeeId),
    replacementEmployeeName: source.replacementEmployeeName || "",
    replacementEmployeeNo: source.replacementEmployeeNo || "",
    replacementForEmployeeId: idOf(source.replacementForEmployeeId),
    replacementForEmployeeName: source.replacementForEmployeeName || "",
    replacementForEmployeeNo: source.replacementForEmployeeNo || "",
    generatedByReplacement: Boolean(source.generatedByReplacement),
    locked,
  };
};

const buildSummary = (rows = []) =>
  rows.reduce(
    (summary, row) => {
      summary.total += 1;

      if (row.status === "present") summary.present += 1;
      if (row.status === "absent") summary.absent += 1;
      if (row.status === "leave") summary.leave += 1;
      if (Number(row.otHours || 0) > 0) {
        summary.ot += 1;
        summary.otHours += Number(row.otHours || 0);
      }
      if (row.isDoubleDuty || String(row.dutyType || "").includes("double")) {
        summary.double += 1;
      }

      return summary;
    },
    {
      total: 0,
      present: 0,
      absent: 0,
      leave: 0,
      ot: 0,
      otHours: 0,
      double: 0,
    },
  );

const getSessionRows = async ({ userId, dateKey, unit, shift, lockState }) => {
  const baseEmployees = await Employee.find({
    userId,
    moduleScope: WEAVING_SCOPE,
    unitId: unit._id,
    shiftId: shift._id,
    status: "active",
    isDeleted: false,
    ...joinedByDateQuery(dateKey),
  }).lean();

  baseEmployees.sort(compareAttendanceEmployees);

  const records = await WeavingAttendance.find({
    userId,
    moduleScope: WEAVING_SCOPE,
    attendanceDate: dateKey,
    unitId: unit._id,
    shiftId: shift._id,
  })
    .sort({ createdAt: 1 })
    .lean();

  const baseMap = new Map(baseEmployees.map((employee) => [idOf(employee), employee]));
  const recordMap = new Map(records.map((record) => [idOf(record.employeeId), record]));
  const extraEmployeeIds = records
    .map((record) => idOf(record.employeeId))
    .filter((employeeId) => employeeId && !baseMap.has(employeeId));
  const extraEmployees = extraEmployeeIds.length
    ? await Employee.find({
        _id: { $in: extraEmployeeIds },
        userId,
        moduleScope: WEAVING_SCOPE,
      }).lean()
    : [];
  const employeeMap = new Map([
    ...baseEmployees.map((employee) => [idOf(employee), employee]),
    ...extraEmployees.map((employee) => [idOf(employee), employee]),
  ]);
  const rows = baseEmployees.map((employee) =>
    serializeRow({
      record: recordMap.get(idOf(employee)),
      employee,
      locked: lockState.locked,
    }),
  );

  records.forEach((record) => {
    const employeeId = idOf(record.employeeId);
    if (baseMap.has(employeeId)) return;

    const employee = employeeMap.get(employeeId);
    if (!employee) return;

    rows.push(
      serializeRow({
        record,
        employee,
        locked: lockState.locked,
      }),
    );
  });

  rows.sort((left, right) => {
    if (left.generatedByReplacement !== right.generatedByReplacement) {
      return left.generatedByReplacement ? 1 : -1;
    }

    return (
      Number(left.attendanceListOrder || 0) - Number(right.attendanceListOrder || 0) ||
      Number(left.listOrder || 0) - Number(right.listOrder || 0) ||
      left.employeeName.localeCompare(right.employeeName)
    );
  });

  return rows;
};

const getReplacementOptions = async ({ userId, unit, dateKey }) => {
  const employees = await Employee.find({
    userId,
    moduleScope: WEAVING_SCOPE,
    unitId: unit._id,
    status: "active",
    isDeleted: false,
    ...joinedByDateQuery(dateKey),
  })
    .sort({ shiftName: 1, listOrder: 1, name: 1 })
    .lean();

  return employees.map((employee) => ({
    _id: String(employee._id),
    name: employee.name || "",
    employeeNo: employee.employeeNo || "",
    shiftId: idOf(employee.shiftId),
    shiftName: employee.shiftName || "",
    departmentId: idOf(employee.departmentId),
    departmentName: employee.departmentName || "",
    designationName: employee.designationName || "",
  }));
};

const buildSessionPayload = async ({ req, context }) => {
  const rows = await getSessionRows(context);
  const replacementOptions = await getReplacementOptions(context);
  const canOverride = canOverrideAttendance(req);
  const canManage = canManageAttendance(req);
  const employeeIds = rows.map((row) => row.employeeId).filter(Boolean);
  const affectsFinalizedPayroll = employeeIds.length > 0
    ? Boolean(await EmployeePayroll.exists({
        userId: context.userId,
        moduleScope: WEAVING_SCOPE,
        employeeId: { $in: employeeIds },
        isDeleted: false,
        status: { $in: ["posted", "finalized", "partially_paid", "paid"] },
        $and: [
          { $or: [{ segmentStart: { $lte: context.dateKey } }, { periodStart: { $lte: context.dateKey } }] },
          { $or: [{ calculationThroughDate: { $gte: context.dateKey } }, { segmentEnd: { $gte: context.dateKey } }, { periodEnd: { $gte: context.dateKey } }] },
        ],
      }))
    : false;

  return {
    date: context.dateKey,
    unit: {
      _id: String(context.unit._id),
      unitNo: context.unit.unitNo,
      name: context.unit.name || "",
      label: buildUnitLabel(context.unit),
    },
    shift: {
      _id: String(context.shift._id),
      name: context.shift.name || "",
      startTime: context.shift.startTime || "",
      endTime: context.shift.endTime || "",
    },
    rows,
    replacementOptions,
    summary: buildSummary(rows),
    lock: {
      locked: context.lockState.locked,
      reason: context.lockState.reason,
      canOverride,
      canManage,
      canEdit: canManage
        && (!context.lockState.locked || canOverride)
        && (!affectsFinalizedPayroll || canOverride),
      affectsFinalizedPayroll,
    },
  };
};

const assertSelfBenefitAllowed = ({ req, employee, replacement, otHours }) => {
  if (req.user?.accountRole !== "staff" || canOverrideAttendance(req)) return;

  const actorId = idOf(getActorId(req));
  if (!actorId) return;

  if (sameId(employee.linkedUserId, actorId) && Number(otHours || 0) > 0) {
    throw createHttpError("You cannot assign OT to yourself", 403);
  }

  if (replacement && sameId(replacement.linkedUserId, actorId)) {
    throw createHttpError("You cannot assign yourself as replacement", 403);
  }
};

const prepareRowsForSave = async ({ req, context, rows }) => {
  if (!Array.isArray(rows)) {
    throw createHttpError("Attendance rows are required", 400);
  }

  const normalizedRows = [];
  const seenEmployees = new Set();
  const requestedEmployeeIds = new Set();

  rows.forEach((row) => {
    if (row?.generatedByReplacement || row?.replacementForEmployeeId) {
      return;
    }

    const employeeId = normalizeObjectId(row?.employeeId, "Employee", false);
    if (!employeeId) return;

    if (seenEmployees.has(employeeId)) {
      throw createHttpError("Duplicate employee attendance row found", 400);
    }

    seenEmployees.add(employeeId);

    const replacementEmployeeId = normalizeObjectId(
      row?.replacementEmployeeId,
      "Replacement Employee",
      false,
    );

    requestedEmployeeIds.add(employeeId);
    if (replacementEmployeeId) {
      requestedEmployeeIds.add(replacementEmployeeId);
    }

    normalizedRows.push({
      raw: row,
      employeeId,
      replacementEmployeeId,
    });
  });

  const employeeRows = requestedEmployeeIds.size
    ? await Employee.find({
        _id: { $in: [...requestedEmployeeIds] },
        userId: context.userId,
        moduleScope: WEAVING_SCOPE,
        unitId: context.unit._id,
        status: "active",
        isDeleted: false,
      }).lean()
    : [];
  const employeeMap = new Map(employeeRows.map((employee) => [idOf(employee), employee]));
  const replacementAssignments = new Set();
  const prepared = [];

  for (const row of normalizedRows) {
    const employee = employeeMap.get(row.employeeId);
    if (!employee) {
      throw createHttpError("Employee not found or hidden", 404);
    }

    if (!sameId(employee.shiftId, context.shift._id)) {
      throw createHttpError("Employee does not belong to the selected shift", 400);
    }

    const replacement = row.replacementEmployeeId
      ? employeeMap.get(row.replacementEmployeeId)
      : null;

    if (row.replacementEmployeeId && !replacement) {
      throw createHttpError("Replacement Employee not found or hidden", 404);
    }

    if (replacement && sameId(replacement._id, employee._id)) {
      throw createHttpError("Employee cannot replace themselves", 400);
    }

    if (replacement && sameId(replacement.shiftId, context.shift._id)) {
      throw createHttpError(
        "Replacement Employee already belongs to the selected shift",
        409,
      );
    }

    if (replacement && replacementAssignments.has(idOf(replacement._id))) {
      throw createHttpError("Replacement Employee is already assigned", 409);
    }

    if (replacement) {
      replacementAssignments.add(idOf(replacement._id));

      const existingTarget = await WeavingAttendance.findOne({
        userId: context.userId,
        moduleScope: WEAVING_SCOPE,
        attendanceDate: context.dateKey,
        shiftId: context.shift._id,
        employeeId: replacement._id,
      }).lean();

      if (
        existingTarget &&
        (!existingTarget.generatedByReplacement ||
          !sameId(existingTarget.replacementForEmployeeId, employee._id))
      ) {
        throw createHttpError(
          "Replacement Employee already has attendance in this shift",
          409,
        );
      }
    }

    const requestedOtHours = normalizeOtHours(row.raw?.otHours);
    let status = normalizeStatus(row.raw?.status);

    if (replacement) {
      status = "absent";
    } else if (!status && requestedOtHours > 0) {
      status = "present";
    }

    if (!status) {
      continue;
    }

    const otHours = status === "present" ? requestedOtHours : 0;

    assertSelfBenefitAllowed({
      req,
      employee,
      replacement,
      otHours,
    });

    prepared.push({
      employee,
      status,
      otHours,
      replacement,
      note: normalizeNote(row.raw?.note),
      isFactoryHoliday: !replacement && status === "leave" && Boolean(row.raw?.isFactoryHoliday),
    });
  }

  return prepared;
};

const savePreparedRows = async ({ req, context, preparedRows, session }) => {
  const actorId = context.actorId;
  let replacementChangeCount = 0;
  let savedCount = 0;
  const affectedEmployeeIds = new Set();
  const correctionCandidates = [];

  for (const row of preparedRows) {
    const staleGeneratedQuery = {
      userId: context.userId,
      moduleScope: WEAVING_SCOPE,
      attendanceDate: context.dateKey,
      unitId: context.unit._id,
      shiftId: context.shift._id,
      replacementForEmployeeId: row.employee._id,
      generatedByReplacement: true,
      isManuallyEdited: { $ne: true },
    };

    if (row.replacement) {
      staleGeneratedQuery.employeeId = { $ne: row.replacement._id };
    }

    const staleGeneratedRows = await WeavingAttendance.find(staleGeneratedQuery)
      .select("employeeId status otHours isDoubleDuty replacementEmployeeId replacementForEmployeeId")
      .session(session);
    staleGeneratedRows.forEach((record) => {
      affectedEmployeeIds.add(idOf(record.employeeId));
      correctionCandidates.push({
        attendanceId: record._id,
        employeeId: record.employeeId,
        previousStatus: record.status,
        previousOtHours: Number(record.otHours || 0),
        previousIsDoubleDuty: Boolean(record.isDoubleDuty),
        previousReplacementEmployeeId: record.replacementEmployeeId || null,
        previousReplacementForEmployeeId: record.replacementForEmployeeId || null,
      });
    });
    const deleted = await WeavingAttendance.deleteMany(staleGeneratedQuery).session(session);
    if (deleted.deletedCount > 0) {
      replacementChangeCount += deleted.deletedCount;
    }
    affectedEmployeeIds.add(idOf(row.employee._id));
    const snapshot = buildEmployeeSnapshot({
      employee: row.employee,
      unit: context.unit,
      shift: context.shift,
    });
    const existingOriginal = await WeavingAttendance.findOne({
      userId: context.userId,
      moduleScope: WEAVING_SCOPE,
      attendanceDate: context.dateKey,
      shiftId: context.shift._id,
      employeeId: row.employee._id,
    }).session(session);
    const originalRecord = await WeavingAttendance.findOneAndUpdate(
      {
        userId: context.userId,
        moduleScope: WEAVING_SCOPE,
        attendanceDate: context.dateKey,
        shiftId: context.shift._id,
        employeeId: row.employee._id,
      },
      {
        $set: {
          ...snapshot,
          status: row.status,
          note: row.note,
          isFactoryHoliday: row.isFactoryHoliday,
          otHours: row.otHours,
          dutyType: "normal",
          isDoubleDuty: false,
          replacementEmployeeId: row.replacement?._id || null,
          replacementEmployeeNo: row.replacement?.employeeNo || "",
          replacementEmployeeName: row.replacement?.name || "",
          replacementForEmployeeId: null,
          replacementForEmployeeNo: "",
          replacementForEmployeeName: "",
          replacementAttendanceId: null,
          sourceAttendanceId: null,
          generatedByReplacement: false,
          isManuallyEdited: false,
          updatedBy: actorId,
          lastEditedAfterLock: context.lockState.locked,
          lastEditedAfterLockAt: context.lockState.locked ? new Date() : null,
          lastEditedAfterLockBy: context.lockState.locked ? actorId : null,
        },
        $setOnInsert: {
          createdBy: actorId,
          moduleScope: WEAVING_SCOPE,
          attendanceDate: context.dateKey,
          userId: context.userId,
        },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
        session,
      },
    );
    correctionCandidates.push({
      attendanceId: originalRecord._id,
      employeeId: row.employee._id,
      previousStatus: existingOriginal?.status || "",
      previousOtHours: Number(existingOriginal?.otHours || 0),
      previousIsDoubleDuty: Boolean(existingOriginal?.isDoubleDuty),
      previousReplacementEmployeeId: existingOriginal?.replacementEmployeeId || null,
      previousReplacementForEmployeeId: existingOriginal?.replacementForEmployeeId || null,
    });
    savedCount += 1;

    if (!row.replacement) {
      continue;
    }

    replacementChangeCount += 1;

    affectedEmployeeIds.add(idOf(row.replacement._id));
    const existingGenerated = await WeavingAttendance.findOne({
      userId: context.userId,
      moduleScope: WEAVING_SCOPE,
      attendanceDate: context.dateKey,
      shiftId: context.shift._id,
      employeeId: row.replacement._id,
    }).session(session);
    const generatedRecord = await WeavingAttendance.findOneAndUpdate(
      {
        userId: context.userId,
        moduleScope: WEAVING_SCOPE,
        attendanceDate: context.dateKey,
        shiftId: context.shift._id,
        employeeId: row.replacement._id,
      },
      {
        $set: {
          ...buildEmployeeSnapshot({
            employee: row.replacement,
            unit: context.unit,
            shift: context.shift,
          }),
          status: "present",
          note: "",
          isFactoryHoliday: false,
          otHours: 0,
          dutyType: "replacement",
          isDoubleDuty: false,
          replacementEmployeeId: null,
          replacementEmployeeNo: "",
          replacementEmployeeName: "",
          replacementForEmployeeId: row.employee._id,
          replacementForEmployeeNo: row.employee.employeeNo || "",
          replacementForEmployeeName: row.employee.name || "",
          replacementAttendanceId: null,
          sourceAttendanceId: originalRecord._id,
          generatedByReplacement: true,
          isManuallyEdited: false,
          updatedBy: actorId,
          lastEditedAfterLock: context.lockState.locked,
          lastEditedAfterLockAt: context.lockState.locked ? new Date() : null,
          lastEditedAfterLockBy: context.lockState.locked ? actorId : null,
        },
        $setOnInsert: {
          createdBy: actorId,
          moduleScope: WEAVING_SCOPE,
          attendanceDate: context.dateKey,
          userId: context.userId,
        },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
        session,
      },
    );
    correctionCandidates.push({
      attendanceId: generatedRecord._id,
      employeeId: row.replacement._id,
      previousStatus: existingGenerated?.status || "",
      previousOtHours: Number(existingGenerated?.otHours || 0),
      previousIsDoubleDuty: Boolean(existingGenerated?.isDoubleDuty),
      previousReplacementEmployeeId: existingGenerated?.replacementEmployeeId || null,
      previousReplacementForEmployeeId: existingGenerated?.replacementForEmployeeId || null,
    });

    await WeavingAttendance.updateOne(
      { _id: originalRecord._id },
      { $set: { replacementAttendanceId: generatedRecord._id } },
    ).session(session);
    savedCount += 1;
  }

  for (const employeeId of affectedEmployeeIds) {
    await reconcileEmployeeDateDutyState({
      userId: context.userId,
      attendanceDate: context.dateKey,
      employeeId,
      session,
    });
  }

  const payrollRevisionResult = await reviseFinalizedPayrollsForAttendance({
    userId: context.userId,
    attendanceDate: context.dateKey,
    employeeIds: [...affectedEmployeeIds],
    actorId,
    session,
  });
  if (payrollRevisionResult.revisions.length && correctionCandidates.length) {
    const revisedByEmployee = new Map(
      payrollRevisionResult.revisions.map((revision) => [revision.employeeId, revision]),
    );
    const finalRows = await WeavingAttendance.find({
      _id: { $in: correctionCandidates.map((candidate) => candidate.attendanceId) },
    }).session(session);
    const finalById = new Map(finalRows.map((record) => [idOf(record._id), record]));
    const correctionDocuments = correctionCandidates.flatMap((candidate) => {
      const current = finalById.get(idOf(candidate.attendanceId));
      const revision = revisedByEmployee.get(idOf(candidate.employeeId));
      const document = buildAttendanceCorrectionDocument({ context, actorId, candidate, current, revision });
      return document ? [document] : [];
    });
    if (correctionDocuments.length) {
      await WeavingAttendanceCorrection.insertMany(correctionDocuments, { session });
    }
  }

  if (context.lockState.locked || replacementChangeCount > 0) {
    await logActivity({
      req,
      action: "update",
      module: "weaving.attendance",
      moduleScope: WEAVING_SCOPE,
      entityType: "WeavingAttendance",
      title: `Attendance ${context.dateKey}`,
      description: context.lockState.locked
        ? "Locked attendance was updated with override permission"
        : "Attendance replacement records were updated",
      metadata: {
        date: context.dateKey,
        unitId: idOf(context.unit._id),
        shiftId: idOf(context.shift._id),
        replacementChangeCount,
      },
    });
  }

  return {
    savedCount,
    replacementChangeCount,
    payrollRevisions: payrollRevisionResult.revisions,
    touchedAccountIds: payrollRevisionResult.touchedAccountIds,
  };
};

exports.getAttendanceMeta = async (req, res) => {
  try {
    const userId = getUserId(req);
    const [units, departments, shifts, employees] = await Promise.all([
      WeavingUnit.find({
        userId,
        moduleScope: WEAVING_SCOPE,
        isDeleted: false,
        isActive: { $ne: false },
      })
        .sort({ unitNo: 1, name: 1 })
        .lean(),
      WeavingDepartment.find({
        userId,
        moduleScope: WEAVING_SCOPE,
        isDeleted: false,
        isActive: { $ne: false },
      })
        .sort({ name: 1 })
        .lean(),
      WeavingShift.find({
        userId,
        moduleScope: WEAVING_SCOPE,
        isDeleted: false,
        isActive: { $ne: false },
      })
        .sort({ name: 1 })
        .lean(),
      Employee.find({
        userId,
        moduleScope: WEAVING_SCOPE,
        isDeleted: false,
      })
        .select("name employeeNo departmentId shiftId")
        .sort({ name: 1 })
        .lean(),
    ]);

    return res.json({
      data: {
        date: getBusinessDateKey(),
        units,
        departments,
        shifts,
        employees,
      },
    });
  } catch (error) {
    return sendError(res, error, "Failed to load attendance setup");
  }
};

exports.getAttendanceSession = async (req, res) => {
  try {
    const context = await getAttendanceContext({
      req,
      source: req.query,
    });
    const data = await buildSessionPayload({ req, context });

    return res.json({ data });
  } catch (error) {
    return sendError(res, error, "Failed to load attendance");
  }
};

exports.swapAttendanceOrder = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const userId = getUserId(req);
    const employeeAId = normalizeObjectId(req.body.employeeAId, "First employee", true);
    const employeeBId = normalizeObjectId(req.body.employeeBId, "Second employee", true);

    if (employeeAId === employeeBId) {
      throw createHttpError("Select two different employees", 400);
    }

    let result;
    await session.withTransaction(async () => {
      const employees = await Employee.find({
        _id: { $in: [employeeAId, employeeBId] },
        userId,
        moduleScope: WEAVING_SCOPE,
        status: "active",
        isDeleted: false,
      }).session(session);

      if (employees.length !== 2) {
        throw createHttpError("Attendance employee not found", 404);
      }

      const employeeA = employees.find((employee) => idOf(employee) === employeeAId);
      const employeeB = employees.find((employee) => idOf(employee) === employeeBId);

      if (!sameId(employeeA.unitId, employeeB.unitId) || !sameId(employeeA.shiftId, employeeB.shiftId)) {
        throw createHttpError("Employees must belong to the same Unit and Shift", 400);
      }

      const employeeAOrder = getAttendanceListOrder(employeeA);
      const employeeBOrder = getAttendanceListOrder(employeeB);

      employeeA.attendanceListOrder = employeeBOrder;
      employeeB.attendanceListOrder = employeeAOrder;

      await employeeA.save({ session });
      await employeeB.save({ session });

      result = {
        employeeAId,
        employeeBId,
        employeeAOrder: employeeA.attendanceListOrder,
        employeeBOrder: employeeB.attendanceListOrder,
      };
    });

    return res.json({ message: "Attendance order updated", data: result });
  } catch (error) {
    return sendError(res, error, "Failed to update attendance order");
  } finally {
    await session.endSession();
  }
};

const buildWorkPeriodState = async ({ userId, source = {} }) => {
  const requestedDate = normalizeText(source.date);
  const fromDate = normalizeText(source.fromDate) || requestedDate;
  const toDate = normalizeText(source.toDate) || requestedDate;
  const validRange = DATE_KEY_PATTERN.test(fromDate) && DATE_KEY_PATTERN.test(toDate) && fromDate <= toDate;
  const coverageQuery = validRange
    ? { startDate: { $lte: toDate }, $or: [{ endDate: "" }, { endDate: { $gte: fromDate } }] }
    : {};
  const activePeriod = await WeavingWorkPeriod.findOne({
    userId,
    moduleScope: WEAVING_SCOPE,
    status: "active",
    ...coverageQuery,
  }).sort({ startDate: -1 }).lean();
  const covered = activePeriod || await WeavingWorkPeriod.findOne({ userId, moduleScope: WEAVING_SCOPE, ...coverageQuery }).sort({ startDate: -1 }).lean();
  const latest = covered || await WeavingWorkPeriod.findOne({ userId, moduleScope: WEAVING_SCOPE }).sort({ startDate: -1 }).lean();
  const attendanceQuery = { userId, moduleScope: WEAVING_SCOPE };
  let latestAttendance = null;
  let latestFinalizedDate = "";
  let hasFinalizedCoverage = false;
  if (validRange) {
    const finalizedRows = await EmployeePayroll.find({
        userId,
        moduleScope: WEAVING_SCOPE,
        isDeleted: { $ne: true },
        status: { $in: ["posted", "finalized", "partially_paid", "paid"] },
        $and: [
          { $or: [{ segmentStart: { $lte: toDate } }, { periodStart: { $lte: toDate } }] },
          { $or: [{ calculationThroughDate: { $gte: fromDate } }, { segmentEnd: { $gte: fromDate } }, { periodEnd: { $gte: fromDate } }] },
        ],
    }).select("calculationThroughDate segmentEnd periodEnd").lean();
    const finalizedThroughDates = finalizedRows
      .map((row) => row.calculationThroughDate || row.segmentEnd || row.periodEnd || "");
    hasFinalizedCoverage = finalizedThroughDates.some((dateKey) => dateKey >= fromDate);
    latestFinalizedDate = finalizedThroughDates
      .filter((dateKey) => dateKey >= fromDate && dateKey <= toDate)
      .sort()
      .pop() || "";
  }
  const suggestedFromDate = activePeriod?.startDate
    ? (validRange && activePeriod.startDate < fromDate ? fromDate : activePeriod.startDate)
    : (latestFinalizedDate ? nextDateKey(latestFinalizedDate) : fromDate);
  if (activePeriod) {
    const attendanceFrom = validRange && suggestedFromDate < fromDate ? fromDate : suggestedFromDate;
    const attendanceTo = validRange ? toDate : (activePeriod.endDate || "9999-12-31");
    attendanceQuery.attendanceDate = { $gte: attendanceFrom, $lte: attendanceTo };
    latestAttendance = await WeavingAttendance.findOne(attendanceQuery).sort({ attendanceDate: -1 }).select("attendanceDate").lean();
  }
  const canStart = validRange && !activePeriod && !covered && !hasFinalizedCoverage;
  return {
    active: Boolean(activePeriod),
    period: activePeriod || latest,
    latestAttendanceDate: latestAttendance?.attendanceDate || "",
    suggestedFromDate: validRange && suggestedFromDate <= toDate ? suggestedFromDate : "",
    suggestedToDate: latestAttendance?.attendanceDate || "",
    latestFinalizedDate,
    canStart,
    needsStart: canStart,
  };
};

exports.getWorkPeriodState = async (req, res) => {
  try {
    const data = await buildWorkPeriodState({
      userId: getUserId(req),
      source: req.query,
    });
    return res.json({ data });
  } catch (error) {
    return sendError(res, error, "Failed to load attendance work period");
  }
};

exports.startWorkPeriod = async (req, res) => {
  try {
    const userId = getUserId(req);
    const actorId = getActorId(req);
    const startDate = normalizeText(req.body.startDate);
    if (!DATE_KEY_PATTERN.test(startDate)) throw createHttpError("Start Date is invalid", 400);
    const currentState = await buildWorkPeriodState({ userId, source: { date: startDate } });
    if (currentState.active) return res.json({ data: currentState });
    if (!currentState.canStart) {
      throw createHttpError("Attendance cannot be started for this closed or finalized date.", 409);
    }
    await WeavingWorkPeriod.updateMany(
      { userId, moduleScope: WEAVING_SCOPE, status: "active", startDate: { $lt: startDate } },
      { $set: { status: "closed", endDate: previousDateKey(startDate), closedAt: new Date(), closedBy: actorId } },
    );
    await WeavingWorkPeriod.findOneAndUpdate(
      { userId, moduleScope: WEAVING_SCOPE, startDate },
      { $setOnInsert: { userId, moduleScope: WEAVING_SCOPE, startDate, createdBy: actorId }, $set: { status: "active", endDate: "", note: normalizeText(req.body.note) } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    const data = await buildWorkPeriodState({ userId, source: { date: startDate } });
    return res.status(201).json({ data });
  } catch (error) {
    return sendError(res, error, "Failed to start attendance work period");
  }
};

exports.saveAttendanceSession = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const context = await getAttendanceContext({
      req,
      source: req.body,
    });

    const workPeriod = await WeavingWorkPeriod.findOne({
      userId: context.userId,
      moduleScope: WEAVING_SCOPE,
      startDate: { $lte: context.dateKey },
      $or: [{ endDate: "" }, { endDate: { $gte: context.dateKey } }],
    }).lean();
    if (!workPeriod) throw createHttpError("Start Attendance for this date before saving.", 409);

    assertEditable({ req, lockState: context.lockState });

    const preparedRows = await prepareRowsForSave({
      req,
      context,
      rows: req.body.rows,
    });
    let result;
    await session.withTransaction(async () => {
      await assertNoUnauthorizedPostedPayrollEdit({ req, context, preparedRows, session });
      result = await savePreparedRows({ req, context, preparedRows, session });
    });
    await recalculateTouchedAccounts(result.touchedAccountIds || []);
    const data = await buildSessionPayload({ req, context });

    return res.json({
      message: "Attendance saved",
      data: {
        ...data,
        savedCount: result.savedCount,
        replacementChangeCount: result.replacementChangeCount,
        payrollRevisions: result.payrollRevisions,
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "Duplicate Employee attendance for this Date and Shift is not allowed",
      });
    }

    return sendError(res, error, "Failed to save attendance");
  } finally {
    await session.endSession();
  }
};

exports.getAttendanceHistory = async (req, res) => {
  try {
    const userId = getUserId(req);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const query = { userId, moduleScope: WEAVING_SCOPE };

    if (req.query.dateFrom || req.query.dateTo) {
      query.attendanceDate = {};
      if (req.query.dateFrom) query.attendanceDate.$gte = normalizeDateKey(req.query.dateFrom);
      if (req.query.dateTo) query.attendanceDate.$lte = normalizeDateKey(req.query.dateTo);
      if (query.attendanceDate.$gte && query.attendanceDate.$lte && query.attendanceDate.$gte > query.attendanceDate.$lte) {
        throw createHttpError("From Date cannot be after To Date", 400);
      }
    }

    const objectFilters = [
      ["employeeId", "Employee"],
      ["departmentId", "Department"],
      ["shiftId", "Shift"],
    ];
    objectFilters.forEach(([field, label]) => {
      if (req.query[field]) query[field] = normalizeObjectId(req.query[field], label, true);
    });
    if (req.query.status) {
      const status = normalizeStatus(req.query.status);
      if (!status) throw createHttpError("Attendance Status is invalid", 400);
      query.status = status;
    }

    const [rows, total] = await Promise.all([
      WeavingAttendance.find(query)
        .select("attendanceDate employeeId employeeName employeeNo departmentId departmentName shiftId shiftName status otHours dutyType isDoubleDuty generatedByReplacement replacementEmployeeName replacementForEmployeeName note")
        .sort({ attendanceDate: -1, employeeName: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      WeavingAttendance.countDocuments(query),
    ]);

    return res.json({
      data: {
        rows,
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      },
    });
  } catch (error) {
    return sendError(res, error, "Failed to load attendance history");
  }
};

exports.getAttendanceDashboardSummary = async (req, res) => {
  try {
    const userId = getUserId(req);
    const dateKey = normalizeDateKey(req.query.date);
    const [total, rows] = await Promise.all([
      Employee.countDocuments({
        userId,
        moduleScope: WEAVING_SCOPE,
        status: "active",
        isDeleted: false,
      }),
      WeavingAttendance.find({
        userId,
        moduleScope: WEAVING_SCOPE,
        attendanceDate: dateKey,
      })
        .select("status otHours dutyType isDoubleDuty")
        .lean(),
    ]);
    const summary = buildSummary(rows);

    return res.json({
      data: {
        date: dateKey,
        ...summary,
        total,
      },
    });
  } catch (error) {
    return sendError(res, error, "Failed to load attendance summary");
  }
};

const { withLegacyFinancialFence } = require("../services/financialFence");
for (const operation of ["startWorkPeriod", "saveAttendanceSession"]) {
  exports[operation] = withLegacyFinancialFence(exports[operation]);
}
