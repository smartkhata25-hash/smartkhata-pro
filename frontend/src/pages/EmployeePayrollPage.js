import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { FaDownload, FaEdit, FaEye, FaMoneyBillWave, FaPlus, FaPrint, FaRedo, FaTrash } from 'react-icons/fa';

import { t } from '../i18n/i18n';
import {
  TravelActionButton,
  TravelCardLine,
  TravelFormModal,
  TravelMasterList,
  TravelMasterPageFrame,
  TravelMasterToolbar,
  TravelSegmentedControl,
  formatTravelMoney,
} from '../components/travel/master/TravelMasterUI';
import { getValidPaymentAccounts } from '../services/accountService';
import {
  createAdvanceLoan,
  createPayroll,
  fetchEmployeePdf,
  fetchEmployeePrintHtml,
  getAdvanceLoans,
  getEmployeeSummary,
  getEmployees,
  getPayrolls,
  getTravelEmployeeTransactionSource,
  payPayroll,
  recoverAdvanceLoan,
  restorePayroll,
  updatePayroll,
  updateAdvanceLoan,
  voidAdvanceLoan,
  voidPayroll,
} from '../services/employeeService';
import { hasPermission } from '../utils/permissionHelper';
import { getBusinessDateInputValue, getBusinessTimeInputValue } from '../utils/localDateTime';

const todayKey = () => new Date().toISOString().slice(0, 10);
const currentPeriodKey = () => todayKey().slice(0, 7);

const EMPTY_PAYROLL_FORM = {
  employeeId: '',
  periodKey: currentPeriodKey(),
  salaryDate: todayKey(),
  salaryTime: '',
  baseSalary: '',
  additionType: 'bonus',
  additionAmount: '',
  additionDescription: '',
  deductionAmount: '',
  deductionDescription: '',
  recoveryAdvanceLoanId: '',
  recoveryAmount: '',
  paidAmount: '',
  paymentAccountId: '',
  notes: '',
};

const EMPTY_PAY_FORM = {
  amount: '',
  paymentAccountId: '',
  paymentDate: todayKey(),
  paymentTime: '',
};

const EMPTY_ADVANCE_FORM = {
  employeeId: '',
  kind: 'advance',
  amount: '',
  paymentAccountId: '',
  date: todayKey(),
  time: '',
  description: '',
};

const EMPTY_RECOVERY_FORM = {
  amount: '',
  paymentAccountId: '',
  date: todayKey(),
  time: '',
  description: '',
};

const dateLabel = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString('en-GB');
};

const downloadBlob = (blob, filename) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
};

const EmployeePayrollPage = ({ moduleScope = 'trading' }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isTravel = moduleScope === 'travel';
  const sourceOrigin = isTravel ? searchParams.get('sourceOrigin') : null;
  const sourceReferenceId = searchParams.get('referenceId');
  const sourceJournalId = searchParams.get('journalId');
  const sourceAccountId = searchParams.get('sourceAccountId');
  const [source, setSource] = useState(null);
  const [sourceError, setSourceError] = useState('');
  const [editingAdvance, setEditingAdvance] = useState(null);
  const [activeTab, setActiveTab] = useState(
    searchParams.get('tab') === 'advance' ? 'advance' : 'payroll'
  );
  const [employees, setEmployees] = useState([]);
  const [payrolls, setPayrolls] = useState([]);
  const [recordState, setRecordState] = useState('active');
  const [viewingPayroll, setViewingPayroll] = useState(null);
  const [advanceLoans, setAdvanceLoans] = useState([]);
  const [paymentAccounts, setPaymentAccounts] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [saving, setSaving] = useState(false);
  const [payrollFormOpen, setPayrollFormOpen] = useState(false);
  const [editingPayroll, setEditingPayroll] = useState(null);
  const [payrollForm, setPayrollForm] = useState(EMPTY_PAYROLL_FORM);
  const [payFormOpen, setPayFormOpen] = useState(false);
  const [selectedPayroll, setSelectedPayroll] = useState(null);
  const [payForm, setPayForm] = useState(EMPTY_PAY_FORM);
  const [advanceFormOpen, setAdvanceFormOpen] = useState(false);
  const [advanceForm, setAdvanceForm] = useState(EMPTY_ADVANCE_FORM);
  const [recoveryFormOpen, setRecoveryFormOpen] = useState(false);
  const [selectedAdvanceLoan, setSelectedAdvanceLoan] = useState(null);
  const [recoveryForm, setRecoveryForm] = useState(EMPTY_RECOVERY_FORM);
  const [formError, setFormError] = useState('');

  const canCreate = hasPermission('payroll.create');
  const canEdit = hasPermission('payroll.edit');
  const canPay = hasPermission('payroll.pay');
  const canDelete = hasPermission('payroll.delete');
  const canPrint = hasPermission('payroll.print');

  const loadData = useCallback(async () => {
    setLoading(true);
    setPageError('');

    try {
      const [employeeRows, payrollRows, advanceRows, accounts, summaryData] = await Promise.all([
        getEmployees({ moduleScope, status: 'active' }),
        getPayrolls({ moduleScope, recordState }),
        getAdvanceLoans({ moduleScope }),
        getValidPaymentAccounts({ moduleScope, forceRefresh: false }),
        getEmployeeSummary({ moduleScope }),
      ]);

      setEmployees(Array.isArray(employeeRows) ? employeeRows : []);
      setPayrolls(Array.isArray(payrollRows) ? payrollRows : []);
      setAdvanceLoans(Array.isArray(advanceRows) ? advanceRows : []);
      setPaymentAccounts(Array.isArray(accounts) ? accounts : []);
      setSummary(summaryData || null);
    } catch (error) {
      setPageError(error?.response?.data?.message || t('payroll.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [moduleScope, recordState]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setActiveTab(searchParams.get('tab') === 'advance' ? 'advance' : 'payroll');
  }, [searchParams]);

  useEffect(() => {
    if (!sourceOrigin) return undefined;
    let active = true;
    setSource(null);
    setSourceError('');
    getTravelEmployeeTransactionSource({ journalId: sourceJournalId, referenceId: sourceReferenceId, origin: sourceOrigin, accountId: sourceAccountId })
      .then(data => { if (active) setSource(data); })
      .catch(error => { if (active) setSourceError(error?.response?.data?.message || 'Could not open the original transaction.'); });
    return () => { active = false; };
  }, [sourceOrigin, sourceReferenceId, sourceJournalId, sourceAccountId]);

  const returnToAccount = () => {
    const returnTo = location.state?.returnTo;
    navigate(typeof returnTo === 'string' && /^\/travel\/accounts(?:[/?]|$)/.test(returnTo) ? returnTo : '/travel/accounts');
  };

  const freshTravelDateTime = () => {
    const now = new Date();
    return { date: getBusinessDateInputValue(now), time: getBusinessTimeInputValue(now) };
  };

  const changeActiveTab = (tab) => {
    setActiveTab(tab);
    const nextParams = new URLSearchParams(searchParams);

    if (tab === 'advance') {
      nextParams.set('tab', 'advance');
    } else {
      nextParams.delete('tab');
    }

    setSearchParams(nextParams, { replace: true });
  };

  const employeeOptions = useMemo(
    () => employees.map((employee) => ({ value: employee._id, label: employee.name })),
    [employees]
  );

  const paymentAccountOptions = useMemo(
    () =>
      paymentAccounts.map((account) => ({
        value: account._id,
        label: `${account.name || account.code} (${account.category || 'account'})`,
      })),
    [paymentAccounts]
  );

  const selectedEmployee = useMemo(
    () => employees.find((employee) => String(employee._id) === String(payrollForm.employeeId)),
    [employees, payrollForm.employeeId]
  );

  const recoveryOptions = useMemo(
    () =>
      advanceLoans
        .filter((entry) => {
          const sameEmployee = !payrollForm.employeeId || String(entry.employeeId?._id || entry.employeeId) === String(payrollForm.employeeId);
          return sameEmployee && Number(entry.outstandingAmount || 0) > 0;
        })
        .map((entry) => ({
          value: entry._id,
          label: `${entry.kind} - ${entry.employeeId?.name || '-'} - ${formatTravelMoney(entry.outstandingAmount || 0)}`,
        })),
    [advanceLoans, payrollForm.employeeId]
  );

  const openCreatePayroll = () => {
    setEditingPayroll(null);
    if (isTravel) {
      const { date, time } = freshTravelDateTime();
      setPayrollForm({ ...EMPTY_PAYROLL_FORM, periodKey: date.slice(0, 7), salaryDate: date, salaryTime: time });
    } else setPayrollForm(EMPTY_PAYROLL_FORM);
    setFormError('');
    setPayrollFormOpen(true);
  };

  const openEditPayroll = (payroll) => {
    setEditingPayroll(payroll);
    setPayrollForm({
      employeeId: payroll.employeeId?._id || payroll.employeeId || '',
      periodKey: payroll.periodKey || currentPeriodKey(),
      salaryDate: isTravel ? (payroll.salaryDate ? getBusinessDateInputValue(payroll.salaryDate) : '') : payroll.salaryDate ? new Date(payroll.salaryDate).toISOString().slice(0, 10) : todayKey(),
      salaryTime: payroll.salaryTime || '',
      baseSalary: payroll.baseSalary || '',
      additionType: payroll.additions?.[0]?.type || 'bonus',
      additionAmount: payroll.additions?.[0]?.amount || '',
      additionDescription: payroll.additions?.[0]?.description || '',
      deductionAmount: payroll.deductions?.[0]?.amount || '',
      deductionDescription: payroll.deductions?.[0]?.description || '',
      recoveryAdvanceLoanId: payroll.recoveryApplications?.[0]?.advanceLoanId || '',
      recoveryAmount: payroll.recoveryApplications?.[0]?.amount || '',
      paidAmount: payroll.paidAmount || '',
      paymentAccountId: payroll.paymentAccountId?._id || payroll.paymentAccountId || '',
      notes: payroll.notes || '',
    });
    setFormError('');
    setPayrollFormOpen(true);
  };

  const handlePayrollChange = (name, value) => {
    setPayrollForm((current) => {
      const next = { ...current, [name]: value };

      if (name === 'employeeId') {
        const employee = employees.find((item) => String(item._id) === String(value));
        if (employee && !editingPayroll) {
          next.baseSalary = employee.baseSalary || '';
        }
      }

      return next;
    });
  };

  const submitPayroll = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');

    try {
      const selectedRecovery = advanceLoans.find(
        (entry) => String(entry._id) === String(payrollForm.recoveryAdvanceLoanId)
      );
      const payload = {
        moduleScope,
        employeeId: payrollForm.employeeId,
        periodKey: payrollForm.periodKey,
        salaryDate: payrollForm.salaryDate,
        salaryTime: payrollForm.salaryTime,
        baseSalary: Number(payrollForm.baseSalary || 0),
        additions: Number(payrollForm.additionAmount || 0) > 0
          ? [{ type: payrollForm.additionType || 'other', amount: Number(payrollForm.additionAmount), description: payrollForm.additionDescription }]
          : [],
        deductions: Number(payrollForm.deductionAmount || 0) > 0
          ? [{ amount: Number(payrollForm.deductionAmount), description: payrollForm.deductionDescription }]
          : [],
        recoveryApplications:
          selectedRecovery && Number(payrollForm.recoveryAmount || 0) > 0
            ? [{
                advanceLoanId: selectedRecovery._id,
                kind: selectedRecovery.kind,
                amount: Number(payrollForm.recoveryAmount),
                description: t('payroll.recoveredFromSalary'),
              }]
            : [],
        paidAmount: Number(payrollForm.paidAmount || 0),
        paymentAccountId: payrollForm.paymentAccountId,
        notes: payrollForm.notes,
      };

      if (editingPayroll?._id) {
        await updatePayroll(editingPayroll._id, payload, { moduleScope });
      } else {
        await createPayroll(payload, { moduleScope });
      }

      setPayrollFormOpen(false);
      if (sourceOrigin && editingPayroll) returnToAccount(); else await loadData();
    } catch (error) {
      setFormError(error?.response?.data?.message || t('payroll.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const openPayForm = (payroll) => {
    setSelectedPayroll(payroll);
    const now = isTravel ? freshTravelDateTime() : { date: todayKey(), time: EMPTY_PAY_FORM.paymentTime };
    setPayForm({
      ...EMPTY_PAY_FORM,
      amount: payroll.remainingDue || '',
      paymentDate: now.date,
      paymentTime: now.time,
    });
    setFormError('');
    setPayFormOpen(true);
  };

  const submitPay = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');

    try {
      await payPayroll(
        selectedPayroll._id,
        {
          ...payForm,
          moduleScope,
          amount: Number(payForm.amount || 0),
        },
        { moduleScope }
      );
      setPayFormOpen(false);
      await loadData();
    } catch (error) {
      setFormError(error?.response?.data?.message || t('payroll.payFailed'));
    } finally {
      setSaving(false);
    }
  };

  const openCreateAdvance = () => {
    setEditingAdvance(null);
    setAdvanceForm(isTravel ? { ...EMPTY_ADVANCE_FORM, ...freshTravelDateTime() } : EMPTY_ADVANCE_FORM);
    if (isTravel) setFormError('');
    setAdvanceFormOpen(true);
  };

  const openEditAdvance = (entry, journalId = entry.journalEntryId) => {
    setEditingAdvance({ entry, journalId });
    setAdvanceForm({
      employeeId: entry.employeeId?._id || entry.employeeId,
      kind: entry.kind,
      amount: entry.amount,
      paymentAccountId: entry.paymentAccountId?._id || entry.paymentAccountId,
      date: getBusinessDateInputValue(entry.date),
      time: entry.time || (source?.record?._id === entry._id ? source.transaction.time || getBusinessTimeInputValue(new Date(source.transaction.date)) : ''),
      description: entry.description || '',
    });
    setFormError('');
    setAdvanceFormOpen(true);
  };

  const submitAdvanceLoan = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');

    try {
      const payload = { ...advanceForm, moduleScope, amount: Number(advanceForm.amount || 0) };
      if (editingAdvance) {
        await updateAdvanceLoan(editingAdvance.entry._id, { ...payload, expectedJournalId: editingAdvance.journalId, expectedUpdatedAt: editingAdvance.entry.updatedAt }, { moduleScope });
      } else {
        await createAdvanceLoan(payload, { moduleScope });
      }
      setAdvanceFormOpen(false);
      if (sourceOrigin && editingAdvance) returnToAccount();
      else await loadData();
    } catch (error) {
      setFormError(error?.response?.data?.message || t('payroll.advanceSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const openRecoveryForm = (entry) => {
    setSelectedAdvanceLoan(entry);
    const now = isTravel ? freshTravelDateTime() : { date: todayKey(), time: EMPTY_RECOVERY_FORM.time };
    setRecoveryForm({
      ...EMPTY_RECOVERY_FORM,
      amount: entry.outstandingAmount || '',
      date: now.date,
      time: now.time,
    });
    setFormError('');
    setRecoveryFormOpen(true);
  };

  const submitRecovery = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');

    try {
      await recoverAdvanceLoan(
        selectedAdvanceLoan._id,
        {
          ...recoveryForm,
          moduleScope,
          amount: Number(recoveryForm.amount || 0),
        },
        { moduleScope }
      );
      setRecoveryFormOpen(false);
      await loadData();
    } catch (error) {
      setFormError(error?.response?.data?.message || t('payroll.recoveryFailed'));
    } finally {
      setSaving(false);
    }
  };

  const openPrint = async (path) => {
    const printWindow = window.open('', '_blank');
    const html = await fetchEmployeePrintHtml(path, { moduleScope });
    if (printWindow) {
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
    }
  };

  const downloadPdf = async (path, filename) => {
    const blob = await fetchEmployeePdf(path, { moduleScope });
    downloadBlob(blob, filename);
  };

  const handleVoidPayroll = async (payroll) => {
    if (!window.confirm(`${t('payroll.voidConfirm')}: ${payroll.employeeId?.name || '-'}`)) return;
    await voidPayroll(payroll._id, { moduleScope });
    await loadData();
  };

  const handleRestorePayroll = async (payroll) => {
    if (!window.confirm(`${t('payroll.restoreConfirm')}: ${payroll.employeeId?.name || '-'}`)) return;
    await restorePayroll(payroll._id, { moduleScope });
    await loadData();
  };

  const handleVoidAdvanceLoan = async (entry) => {
    if (!window.confirm(`${t('payroll.voidConfirm')}: ${entry.employeeId?.name || '-'}`)) return;
    await voidAdvanceLoan(entry._id, { moduleScope });
    await loadData();
  };

  const deleteSourceAdvance = async () => {
    if (!source?.canDelete || !canDelete || saving) return;
    const hasRecoveries = Boolean(source.record.recoveryHistory?.length);
    const message = hasRecoveries ? 'Cancel this loan/advance and reverse its cash or bank recoveries?' : t('payroll.voidConfirm');
    if (!window.confirm(message)) return;
    setSaving(true);
    setSourceError('');
    try {
      await voidAdvanceLoan(source.record._id, { moduleScope, data: { expectedJournalId: source.journalId, expectedUpdatedAt: source.record.updatedAt } });
      returnToAccount();
    } catch (error) {
      setSourceError(error?.response?.data?.message || t('payroll.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const payrollColumns = [
    {
      key: 'employee',
      labelKey: 'employees.columns.employee',
      render: (payroll) => payroll.employeeId?.name || '-',
    },
    { key: 'periodKey', labelKey: 'payroll.columns.period', className: isTravel ? 'w-24' : undefined },
    {
      key: 'netSalary',
      align: isTravel ? 'right' : undefined,
      className: isTravel ? 'w-28' : undefined,
      labelKey: 'payroll.columns.netSalary',
      render: (payroll) => formatTravelMoney(payroll.netSalary || 0),
    },
    {
      key: 'paidAmount',
      align: isTravel ? 'right' : undefined,
      className: isTravel ? 'w-28' : undefined,
      labelKey: 'payroll.columns.paid',
      render: (payroll) => formatTravelMoney(payroll.paidAmount || 0),
    },
    {
      key: 'remainingDue',
      align: isTravel ? 'right' : undefined,
      className: isTravel ? 'w-28' : undefined,
      labelKey: 'payroll.columns.due',
      render: (payroll) => formatTravelMoney(payroll.remainingDue || 0),
    },
    {
      key: 'status',
      className: isTravel ? 'w-28' : undefined,
      labelKey: 'employees.columns.status',
      render: (payroll) => payroll.status || '-',
    },
    {
      key: 'actions',
      labelKey: 'travel.common.actions',
      className: isTravel ? 'w-48 text-right' : undefined,
      render: (payroll) => (
        <div className={isTravel ? "flex flex-nowrap items-center justify-end gap-1" : "flex flex-wrap gap-1.5"}>
          {recordState === 'inactive' && (
            <TravelActionButton iconOnly={isTravel} icon={FaEye} variant="soft" onClick={() => setViewingPayroll(payroll)}>
              {t('travel.common.view')}
            </TravelActionButton>
          )}
          {recordState === 'inactive' && canEdit && (
            <TravelActionButton iconOnly={isTravel} icon={FaRedo} variant="success" onClick={() => handleRestorePayroll(payroll)}>
              {t('payroll.restore')}
            </TravelActionButton>
          )}
          {recordState === 'active' && canPay && Number(payroll.remainingDue || 0) > 0 && (
            <TravelActionButton iconOnly={isTravel} icon={FaMoneyBillWave} variant="success" onClick={() => openPayForm(payroll)}>
              {t('payroll.pay')}
            </TravelActionButton>
          )}
          {recordState === 'active' && canEdit && (
            <TravelActionButton iconOnly={isTravel} iconVariant="edit" icon={FaEdit} variant="secondary" onClick={() => openEditPayroll(payroll)}>
              {t('travel.common.edit')}
            </TravelActionButton>
          )}
          {recordState === 'active' && canPrint && (
            <>
              <TravelActionButton iconOnly={isTravel} icon={FaPrint} variant="soft" onClick={() => openPrint(`/payroll/${payroll._id}/print`)}>
                {t('travel.common.print')}
              </TravelActionButton>
              <TravelActionButton iconOnly={isTravel} title={isTravel ? t('payroll.downloadPdf') : undefined} icon={FaDownload} variant="secondary" onClick={() => downloadPdf(`/payroll/${payroll._id}/pdf`, `Salary-${payroll.periodKey}.pdf`)}>
                PDF
              </TravelActionButton>
            </>
          )}
          {recordState === 'active' && canDelete && (
            <TravelActionButton iconOnly={isTravel} icon={FaTrash} variant="danger" onClick={() => handleVoidPayroll(payroll)}>
              {t('travel.common.delete')}
            </TravelActionButton>
          )}
        </div>
      ),
    },
  ];

  const advanceColumns = [
    {
      key: 'employee',
      labelKey: 'employees.columns.employee',
      render: (entry) => entry.employeeId?.name || '-',
    },
    { key: 'kind', labelKey: 'payroll.columns.type' },
    {
      key: 'amount',
      align: isTravel ? 'right' : undefined,
      className: isTravel ? 'w-28' : undefined,
      labelKey: 'payroll.columns.amount',
      render: (entry) => formatTravelMoney(entry.amount || 0),
    },
    {
      key: 'outstandingAmount',
      align: isTravel ? 'right' : undefined,
      className: isTravel ? 'w-28' : undefined,
      labelKey: 'payroll.columns.outstanding',
      render: (entry) => formatTravelMoney(entry.outstandingAmount || 0),
    },
    {
      key: 'date',
      labelKey: 'payroll.columns.date',
      render: (entry) => dateLabel(entry.date),
    },
    {
      key: 'actions',
      labelKey: 'travel.common.actions',
      className: isTravel ? 'w-32 text-right' : undefined,
      render: (entry) => (
        <div className={isTravel ? "flex flex-nowrap items-center justify-end gap-1" : "flex flex-wrap gap-1.5"}>
          {isTravel && canEdit && entry.journalEntryId && !Number(entry.recoveredAmount || 0) && !entry.recoveryHistory?.length && (
            <TravelActionButton iconOnly={isTravel} iconVariant="edit" icon={FaEdit} variant="secondary" onClick={() => openEditAdvance(entry)}>
              {t('travel.common.edit')}
            </TravelActionButton>
          )}
          {canPay && Number(entry.outstandingAmount || 0) > 0 && (
            <TravelActionButton iconOnly={isTravel} icon={FaMoneyBillWave} variant="success" onClick={() => openRecoveryForm(entry)}>
              {t('payroll.recover')}
            </TravelActionButton>
          )}
          {canDelete && (
            <TravelActionButton iconOnly={isTravel} icon={FaTrash} variant="danger" onClick={() => handleVoidAdvanceLoan(entry)}>
              {t('travel.common.delete')}
            </TravelActionButton>
          )}
        </div>
      ),
    },
  ];

  const payrollFields = [
    ...(!editingPayroll ? [
      { name: 'employeeId', labelKey: 'employees.fields.name', type: 'select', required: true, placeholderKey: 'payroll.placeholders.employee', options: employeeOptions },
      { name: 'periodKey', labelKey: 'payroll.fields.period', type: 'month', required: true },
    ] : []),
    { name: 'salaryDate', labelKey: 'payroll.fields.salaryDate', type: 'date', required: true },
    { name: 'salaryTime', labelKey: 'payroll.fields.salaryTime', type: 'time', required: isTravel && !editingPayroll },
    { name: 'baseSalary', labelKey: 'employees.fields.baseSalary', type: 'number', min: 0, step: '0.01', required: true },
    {
      name: 'additionType',
      labelKey: 'payroll.fields.additionType',
      type: 'select',
      options: [
        { value: 'bonus', labelKey: 'payroll.additionTypes.bonus' },
        { value: 'commission', labelKey: 'payroll.additionTypes.commission' },
        { value: 'overtime', labelKey: 'payroll.additionTypes.overtime' },
        { value: 'other', labelKey: 'payroll.additionTypes.other' },
      ],
    },
    { name: 'additionAmount', labelKey: 'payroll.fields.additionAmount', type: 'number', min: 0, step: '0.01' },
    { name: 'additionDescription', labelKey: 'payroll.fields.additionDescription' },
    { name: 'deductionAmount', labelKey: 'payroll.fields.deductionAmount', type: 'number', min: 0, step: '0.01' },
    { name: 'deductionDescription', labelKey: 'payroll.fields.deductionDescription' },
    { name: 'recoveryAdvanceLoanId', labelKey: 'payroll.fields.recovery', type: 'select', placeholderKey: 'payroll.placeholders.recovery', options: recoveryOptions },
    { name: 'recoveryAmount', labelKey: 'payroll.fields.recoveryAmount', type: 'number', min: 0, step: '0.01' },
    ...(!editingPayroll ? [
      { name: 'paidAmount', labelKey: 'payroll.fields.payNow', type: 'number', min: 0, step: '0.01' },
      { name: 'paymentAccountId', labelKey: 'payroll.fields.paymentAccount', type: 'select', placeholderKey: 'payroll.placeholders.paymentAccount', options: paymentAccountOptions },
    ] : []),
    { name: 'notes', labelKey: 'employees.fields.notes', type: 'textarea', fullWidth: true },
  ];

  const payrollActions = canCreate && (
    <>
      <TravelActionButton icon={FaPlus} onClick={openCreatePayroll}>
        {t('payroll.add')}
      </TravelActionButton>
      <TravelActionButton icon={FaPlus} variant="secondary" onClick={openCreateAdvance}>
        {t('payroll.addAdvanceLoan')}
      </TravelActionButton>
    </>
  );

  const payrollFilters = (
    <>
          <div className={`inline-flex rounded-lg border border-slate-200 bg-white p-1 ${isTravel ? 'max-w-full flex-wrap' : ''}`}>
            {['payroll', 'advance'].map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => changeActiveTab(tab)}
                className={`rounded-md px-3 py-1.5 text-xs font-extrabold ${activeTab === tab ? 'bg-cyan-600 text-white' : 'text-slate-600'}`}
              >
                {t(`payroll.tabs.${tab}`)}
              </button>
            ))}
          </div>
          {activeTab === 'payroll' && (
            <TravelSegmentedControl
              value={recordState}
              onChange={setRecordState}
              options={[
                { value: 'active', labelKey: 'travel.common.active' },
                { value: 'inactive', labelKey: 'travel.common.inactive' },
              ]}
            />
          )}
    </>
  );

  return (
    <TravelMasterPageFrame
      embedded={isTravel}
      className={isTravel ? 'min-h-full overflow-x-hidden bg-gradient-to-br from-slate-50 via-white to-cyan-50/60 px-3 pb-3 pt-1.5 sm:px-4 md:px-5 lg:px-6' : ''}
      titleKey="payroll.title"
      subtitleKey={isTravel ? undefined : 'payroll.subtitle'}
      actions={isTravel ? null : payrollActions}
      filters={isTravel ? null : <TravelMasterToolbar>{payrollFilters}</TravelMasterToolbar>}
    >
      {isTravel && (
        <section className="mb-2 rounded-lg border border-cyan-100 bg-white shadow-sm">
          <div className="h-0.5 rounded-t-lg bg-gradient-to-r from-cyan-500 via-blue-500 to-emerald-500" />
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 md:px-4">
            <h1 className="text-lg font-extrabold leading-tight text-slate-950 md:text-xl">
              {t('travel.payroll.title')}
            </h1>
            {payrollFilters}
            {canCreate && (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:ms-auto">
                {payrollActions}
              </div>
            )}
          </div>
        </section>
      )}
      <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 ${isTravel ? 'mb-2 gap-2' : 'mb-3 gap-3'}`}>
        {[
          ['employees.summary.payable', formatTravelMoney(summary?.totalPayable || 0)],
          ['employees.summary.recoverable', formatTravelMoney(summary?.totalRecoverable || 0)],
          ['employees.summary.advanceOutstanding', formatTravelMoney(summary?.advanceOutstanding || 0)],
          ['employees.summary.loanOutstanding', formatTravelMoney(summary?.loanOutstanding || 0)],
        ].map(([labelKey, value]) => (
          <div key={labelKey} className={`rounded-lg border border-slate-200 bg-white shadow-sm ${isTravel ? 'px-3 py-2' : 'p-3'}`}>
            <p className="text-xs font-extrabold uppercase tracking-normal text-slate-400">{t(labelKey)}</p>
            <p className="mt-1 text-lg font-black text-slate-950">{value}</p>
          </div>
        ))}
      </div>

      {pageError && (
        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
          {pageError}
        </div>
      )}

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm font-bold text-slate-500">
          {t('travel.common.loading')}
        </div>
      ) : activeTab === 'payroll' ? (
        <TravelMasterList
          compact={isTravel}
          tableWidthClass="min-w-[850px]"
          columns={payrollColumns}
          records={payrolls}
          emptyKey="payroll.empty"
          renderMobileCard={(payroll) => (
            <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <p className="text-sm font-black text-slate-950">{payroll.employeeId?.name || '-'}</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <TravelCardLine labelKey="payroll.columns.period" value={payroll.periodKey} />
                <TravelCardLine labelKey="payroll.columns.due" value={formatTravelMoney(payroll.remainingDue || 0)} />
                {isTravel && <TravelCardLine labelKey="employees.columns.status" value={payroll.status || '-'} />}
              </div>
              <div className={isTravel ? "mt-3 flex flex-nowrap items-center gap-1" : "mt-3 flex flex-wrap gap-1.5"}>
                {recordState === 'inactive' && (
                  <TravelActionButton iconOnly={isTravel} icon={FaEye} variant="soft" onClick={() => setViewingPayroll(payroll)}>
                    {t('travel.common.view')}
                  </TravelActionButton>
                )}
                {recordState === 'inactive' && canEdit && (
                  <TravelActionButton iconOnly={isTravel} icon={FaRedo} variant="success" onClick={() => handleRestorePayroll(payroll)}>
                    {t('payroll.restore')}
                  </TravelActionButton>
                )}
              </div>
            </div>
          )}
        />
      ) : (
        <TravelMasterList
          compact={isTravel}
          tableWidthClass="min-w-[730px]"
          columns={advanceColumns}
          records={advanceLoans}
          emptyKey="payroll.advanceEmpty"
          renderMobileCard={(entry) => (
            <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <p className="text-sm font-black text-slate-950">{entry.employeeId?.name || '-'}</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <TravelCardLine labelKey="payroll.columns.type" value={entry.kind} />
                <TravelCardLine labelKey="payroll.columns.outstanding" value={formatTravelMoney(entry.outstandingAmount || 0)} />
              </div>
            </div>
          )}
        />
      )}

      {sourceOrigin && !advanceFormOpen && !payrollFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-950">{sourceOrigin === 'travel_employee_salary' ? t('payroll.formTitle') : sourceOrigin === 'travel_employee_adjustment' ? 'Employee Adjustment' : sourceOrigin === 'travel_employee_salary_payment' ? t('payroll.paySalary') : sourceOrigin.endsWith('_recovery') ? t(sourceOrigin.includes('_loan_') ? 'payroll.kind.loan' : 'payroll.kind.advance') + ' - ' + t('payroll.recover') : t(sourceOrigin.endsWith('_loan') ? 'payroll.kind.loan' : 'payroll.kind.advance')}</h2>
                {source && <p className="text-sm font-semibold text-slate-500">{source.record.employeeId?.name || '-'} {source.transaction.billNo}</p>}
              </div>
              <TravelActionButton variant="secondary" onClick={returnToAccount} disabled={saving}>{t('travel.common.close')}</TravelActionButton>
            </div>
            {sourceError && <p className="my-3 text-sm font-semibold text-rose-700" role="alert">{sourceError}</p>}
            {!source && !sourceError && <p className="my-3">{t('travel.common.loading')}</p>}
            {source && <>
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <TravelCardLine labelKey="payroll.columns.amount" value={formatTravelMoney(source.transaction.amount)} />
                <TravelCardLine labelKey="payroll.fields.paymentAccount" value={source.transaction.accountName || '-'} />
                <TravelCardLine labelKey="payroll.columns.date" value={getBusinessDateInputValue(new Date(source.transaction.date))} />
                <TravelCardLine labelKey="payroll.fields.paymentTime" value={source.transaction.time || getBusinessTimeInputValue(new Date(source.transaction.date))} />
                {source.record.periodKey && <TravelCardLine labelKey="payroll.columns.period" value={source.record.periodKey} />}
                {source.record.kind && <TravelCardLine labelKey="payroll.columns.type" value={t('payroll.kind.' + source.record.kind)} />}
                {source.record.kind && <TravelCardLine labelKey="payroll.columns.outstanding" value={formatTravelMoney(source.record.outstandingAmount || 0)} />}
              </div>
              <p className="mt-3 text-sm text-slate-600">{source.transaction.description}</p>
              {source.restriction && <p className="mt-2 text-sm text-slate-600">{source.restriction}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                {source.canEditPayroll && canEdit && <TravelActionButton icon={FaEdit} variant="secondary" disabled={saving} onClick={() => openEditPayroll(source.record)}>{t('travel.common.edit')}</TravelActionButton>}
                {source.canEdit && canEdit && <TravelActionButton icon={FaEdit} variant="secondary" disabled={saving} onClick={() => openEditAdvance(source.record, source.journalId)}>{t('travel.common.edit')}</TravelActionButton>}
                {source.canDelete && canDelete && <TravelActionButton icon={FaTrash} variant="danger" disabled={saving} onClick={deleteSourceAdvance}>{t('travel.common.delete')}</TravelActionButton>}
              </div>
            </>}
          </div>
        </div>
      )}

      <TravelFormModal
        open={payrollFormOpen}
        titleKey="payroll.formTitle"
        modeKey={editingPayroll ? 'travel.common.edit' : 'travel.common.addWithDetails'}
        fields={payrollFields}
        values={payrollForm}
        onChange={handlePayrollChange}
        onClose={() => { setPayrollFormOpen(false); if (sourceOrigin && editingPayroll) returnToAccount(); }}
        onSubmit={submitPayroll}
        submitting={saving}
        error={formError}
      >
        {selectedEmployee && (
          <div className="rounded-lg border border-cyan-100 bg-cyan-50 px-3 py-2 text-xs font-bold text-cyan-900">
            {t('employees.columns.balance')}: {getEmployeeBalance(selectedEmployee)}
          </div>
        )}
      </TravelFormModal>

      <TravelFormModal
        open={payFormOpen}
        titleKey="payroll.paySalary"
        fields={[
          { name: 'amount', labelKey: 'payroll.fields.amount', type: 'number', min: 0, step: '0.01', required: true },
          { name: 'paymentAccountId', labelKey: 'payroll.fields.paymentAccount', type: 'select', required: true, placeholderKey: 'payroll.placeholders.paymentAccount', options: paymentAccountOptions },
          { name: 'paymentDate', labelKey: 'payroll.fields.paymentDate', type: 'date', required: true },
          { name: 'paymentTime', labelKey: 'payroll.fields.paymentTime', type: 'time', required: isTravel },
        ]}
        values={payForm}
        onChange={(name, value) => setPayForm((current) => ({ ...current, [name]: value }))}
        onClose={() => setPayFormOpen(false)}
        onSubmit={submitPay}
        submitting={saving}
        error={formError}
      />

      {viewingPayroll && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-950">{viewingPayroll.employeeId?.name || '-'}</h2>
                <p className="text-sm font-semibold text-slate-500">{viewingPayroll.periodKey}</p>
              </div>
              <button type="button" onClick={() => setViewingPayroll(null)} className="text-sm font-extrabold text-slate-500">
                {t('travel.common.close')}
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <TravelCardLine labelKey="payroll.columns.netSalary" value={formatTravelMoney(viewingPayroll.netSalary || 0)} />
              <TravelCardLine labelKey="payroll.columns.paid" value={formatTravelMoney(viewingPayroll.paidAmount || 0)} />
              <TravelCardLine labelKey="payroll.columns.due" value={formatTravelMoney(viewingPayroll.remainingDue || 0)} />
              <TravelCardLine labelKey="employees.columns.status" value={viewingPayroll.status || '-'} />
            </div>
          </div>
        </div>
      )}

      <TravelFormModal
        open={advanceFormOpen}
        titleKey="payroll.advanceLoanFormTitle"
        modeKey={editingAdvance ? 'travel.common.edit' : undefined}
        fields={[
          { name: 'employeeId', hidden: Boolean(editingAdvance), labelKey: 'employees.fields.name', type: 'select', required: true, placeholderKey: 'payroll.placeholders.employee', options: employeeOptions },
          { name: 'kind', hidden: Boolean(editingAdvance), labelKey: 'payroll.fields.type', type: 'select', options: [{ value: 'advance', labelKey: 'payroll.kind.advance' }, { value: 'loan', labelKey: 'payroll.kind.loan' }] },
          { name: 'amount', labelKey: 'payroll.fields.amount', type: 'number', min: 0, step: '0.01', required: true },
          { name: 'paymentAccountId', labelKey: 'payroll.fields.paymentAccount', type: 'select', required: true, placeholderKey: 'payroll.placeholders.paymentAccount', options: paymentAccountOptions },
          { name: 'date', labelKey: 'payroll.columns.date', type: 'date', required: true },
          { name: 'time', labelKey: 'payroll.fields.paymentTime', type: 'time', required: isTravel && !editingAdvance },
          { name: 'description', labelKey: 'employees.fields.notes', type: 'textarea', fullWidth: true },
        ]}
        values={advanceForm}
        onChange={(name, value) => setAdvanceForm((current) => ({ ...current, [name]: value }))}
        onClose={() => { setAdvanceFormOpen(false); if (sourceOrigin && editingAdvance) returnToAccount(); }}
        onSubmit={submitAdvanceLoan}
        submitting={saving}
        error={formError}
      />

      <TravelFormModal
        open={recoveryFormOpen}
        titleKey="payroll.recoverAdvanceLoan"
        fields={[
          { name: 'amount', labelKey: 'payroll.fields.amount', type: 'number', min: 0, step: '0.01', required: true },
          { name: 'paymentAccountId', labelKey: 'payroll.fields.paymentAccount', type: 'select', required: true, placeholderKey: 'payroll.placeholders.paymentAccount', options: paymentAccountOptions },
          { name: 'date', labelKey: 'payroll.columns.date', type: 'date', required: true },
          { name: 'time', labelKey: 'payroll.fields.paymentTime', type: 'time', required: isTravel },
          { name: 'description', labelKey: 'employees.fields.notes', type: 'textarea', fullWidth: true },
        ]}
        values={recoveryForm}
        onChange={(name, value) => setRecoveryForm((current) => ({ ...current, [name]: value }))}
        onClose={() => setRecoveryFormOpen(false)}
        onSubmit={submitRecovery}
        submitting={saving}
        error={formError}
      />
    </TravelMasterPageFrame>
  );
};

const getEmployeeBalance = (employee) => {
  const payable = Number(employee.payableBalance || 0);
  const recoverable = Number(employee.recoverableBalance || 0);
  if (payable > 0) return `${formatTravelMoney(payable)} ${t('employees.payable')}`;
  if (recoverable > 0) return `${formatTravelMoney(recoverable)} ${t('employees.recoverable')}`;
  return t('employees.settled');
};

export default EmployeePayrollPage;
