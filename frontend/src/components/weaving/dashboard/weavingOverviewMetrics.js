import { LBS_TO_KG } from '../../../utils/weaving/yarnPackaging';
import { formatWeavingNumber } from '../../../utils/weaving/numberDisplay';

const BANK_CATEGORIES = new Set(['bank', 'online', 'cheque', 'wallet']);
const COMPACT_BANK_COUNT = 3;

export const measuredNumber = (value) => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const sumMeasured = (rows, field) => {
  if (!Array.isArray(rows)) return null;
  const values = rows.map((row) => measuredNumber(row?.[field]));
  return values.includes(null) ? null : values.reduce((total, value) => total + value, 0);
};

export const formatOverviewYarnWeight = (kg) => {
  const quantity = measuredNumber(kg);
  return quantity === null ? null : {
    primary: `${formatWeavingNumber(quantity / LBS_TO_KG)} LBS`,
    secondary: `${formatWeavingNumber(quantity)} KG`,
  };
};

export const getVisibleBanks = (accounts, expanded) =>
  expanded ? accounts : accounts.slice(0, COMPACT_BANK_COUNT);

export const getDashboardMetrics = ({ operations, employee, attendance, yarn, looms }) => ({
  productionMeters: measuredNumber(operations?.productionMeters),
  salesRevenue: measuredNumber(operations?.salesRevenue),
  purchaseTotal: measuredNumber(operations?.purchaseTotal),
  pendingRejectionMeter: measuredNumber(operations?.pendingRejectionMeter),
  netProfit: operations?.profitStatus ? {
    status: operations.profitStatus,
    amount: measuredNumber(operations.profitStatus === 'complete'
      ? operations.netProfit : operations.provisionalNetProfit),
  } : null,
  employeeFinanceOutstanding: measuredNumber(employee?.totalRecoverable),
  payrollDue: measuredNumber(employee?.salaryDue),
  attendance: measuredNumber(attendance?.present) !== null && measuredNumber(attendance?.total) !== null
    ? { present: measuredNumber(attendance.present), total: measuredNumber(attendance.total) }
    : null,
  stockSummary: measuredNumber(yarn?.totals?.totalKg),
  looms: Array.isArray(looms) ? {
    total: looms.length,
    active: looms.filter((loom) => loom.isActive !== false).length,
  } : null,
});

const normalizePartyRows = (rows) => {
  if (!Array.isArray(rows)) return null;
  const records = rows.map((party) => ({
    entityId: party?._id || party?.entityId,
    entityType: 'party',
    name: party?.name || '-',
    amount: measuredNumber(party?.amount ?? party?.balance),
  }));
  return records.every((party) => party.entityId && party.amount !== null)
    ? records.filter((party) => party.amount > 0)
    : null;
};

const buildPosition = ({ parties, employee, useParties, useEmployees, employeeRow }) => {
  const partyTotal = useParties ? sumMeasured(parties, 'amount') : 0;
  const employeeTotal = useEmployees ? measuredNumber(employee) : 0;
  if (partyTotal === null || employeeTotal === null) return { total: null, details: [] };
  const details = useParties ? [...parties] : [];
  if (employeeTotal > 0) details.push({ ...employeeRow, entityType: 'employee', amount: employeeTotal });
  return { total: partyTotal + employeeTotal, details };
};

const getCategoryAccounts = (accounts, match) => Array.isArray(accounts)
  ? accounts.filter((account) => match(String(account?.category || '').trim().toLowerCase()))
  : null;

export const getRightPanelMetrics = (data, { useParties, useEmployees, recoverableLabel, payableLabel }) => {
  const positionOptions = { useParties, useEmployees };
  const receivable = buildPosition({
    ...positionOptions,
    parties: normalizePartyRows(data.outstanding?.receivables),
    employee: data.employee?.totalRecoverable,
    employeeRow: { entityId: 'weaving-employee-recoverable', name: recoverableLabel },
  });
  const payable = buildPosition({
    ...positionOptions,
    parties: normalizePartyRows(data.outstanding?.payables),
    employee: data.employee?.totalPayable,
    employeeRow: { entityId: 'weaving-employee-payable', name: payableLabel },
  });
  const cash = getCategoryAccounts(data.accounts, (category) => category === 'cash');
  const bank = getCategoryAccounts(data.accounts, (category) => BANK_CATEGORIES.has(category));
  const stock = data.fabric?.totals;
  return {
    receivable: receivable.total,
    payable: payable.total,
    receivableDetails: receivable.details,
    payableDetails: payable.details,
    cashAccounts: cash,
    bankAccounts: bank,
    cashInHand: sumMeasured(cash, 'balance'),
    bankBalance: sumMeasured(bank, 'balance'),
    productionMeters: measuredNumber(data.operations?.productionMeters),
    salaryDue: measuredNumber(data.employee?.salaryDue),
    sizingStockKg: sumMeasured(data.sizing, 'balanceKg'),
    fabricStockMeter: measuredNumber(stock?.meter) === null ? null : {
      meter: measuredNumber(stock.meter),
      than: measuredNumber(stock.than),
      kg: stock.hasRecordedKg ? measuredNumber(stock.kg) : null,
    },
  };
};
