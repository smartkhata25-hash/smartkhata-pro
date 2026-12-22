import { getTravelAccountReturnTo } from '../../utils/travelContext';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FaEraser, FaFilePdf, FaHistory, FaMoneyBillWave, FaPrint, FaSave, FaTimes, FaUserTie } from 'react-icons/fa';

import { t } from '../../i18n/i18n';
import {
  createTravelVendorPayment,
  fetchTravelVendorPayment,
  fetchTravelParties,
  fetchTravelPaymentAccounts,
  fetchTravelVendors,
  getTravelVendorPaymentPdfUrl,
  getTravelVendorPaymentPrintUrl,
  updateTravelVendorPayment,
} from '../../services/travelMasterService';
import { getLocalDateInputValue, getLocalTimeInputValue } from '../../utils/localDateTime';
import { downloadBackendPdf, openBackendPrintWindow } from '../../utils/backendPrintDocument';
import { mergeTravelPaymentOptions } from '../../utils/travelPaymentHydration';
import {
  TravelActionButton,
  TravelCompactAutocomplete,
  TravelErrorModal,
  TravelMasterPageFrame,
  formatTravelMoney,
  getTravelErrorMessage,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';

const createInitialForm = () => ({
  vendorType: 'vendor',
  vendorId: '',
  vendorPartyId: '',
  amount: '',
  accountId: '',
  paymentType: 'cash',
  date: getLocalDateInputValue(),
  time: getLocalTimeInputValue(),
  adjustmentType: 'none',
  adjustmentAmount: '',
  notes: '',
});

const adjustmentTypeOptions = [
  { value: 'none', labelKey: 'travel.payments.adjustments.none' },
  { value: 'discount', labelKey: 'travel.payments.adjustments.discount' },
  { value: 'additional_charges', labelKey: 'travel.payments.adjustments.additionalCharges' },
];

const paymentTypeOptions = [
  {
    value: 'cash',
    labelKey: 'travel.payments.paymentTypes.cash',
  },
  {
    value: 'bank',
    labelKey: 'travel.payments.paymentTypes.bank',
  },
  {
    value: 'online',
    labelKey: 'travel.payments.paymentTypes.online',
  },
  {
    value: 'cheque',
    labelKey: 'travel.payments.paymentTypes.cheque',
  },
];

const getRecordId = (record) => (typeof record === 'object' ? record?._id : record) || '';

const buildCounterpartyOption = (record, type) => {
  const sourceId = getRecordId(record);

  return {
    ...record,
    _id: sourceId ? `${type}:${sourceId}` : '',
    sourceId,
    counterpartyType: type,
    entityType: type,
  };
};

const getVendorCounterpartyValue = (formState) =>
  formState.vendorType === 'party' && getRecordId(formState.vendorPartyId)
    ? `party:${getRecordId(formState.vendorPartyId)}`
    : getRecordId(formState.vendorId)
      ? `vendor:${getRecordId(formState.vendorId)}`
      : '';

const getCounterpartySelection = (value, record, fallbackType = 'vendor') => {
  if (record?.counterpartyType) {
    return {
      type: record.counterpartyType,
      id: record.sourceId || getRecordId(record),
    };
  }

  if (typeof value === 'string' && value.includes(':')) {
    const [type, id] = value.split(':');

    return {
      type: type || fallbackType,
      id: id || '',
    };
  }

  return {
    type: fallbackType,
    id: value || '',
  };
};

const getVendorBalance = (vendor) => {
  if (vendor?.counterpartyType === 'party' || vendor?.entityType === 'party') {
    return -Number(vendor?.balance || 0);
  }

  const payable = Number(vendor?.currentPayable || 0);
  const credit = Number(vendor?.vendorCredit || 0);

  return payable - credit;
};

const getVendorLabel = (vendor) => vendor?.name || '-';

const getVendorMeta = (vendor) => {
  const balance = getVendorBalance(vendor);

  return [
    vendor?.counterpartyType === 'party' ? t('travel.counterparty.party') : '',
    vendor?.phone,
    `${t('travel.fields.balance')}: ${formatTravelMoney(balance)}`,
  ]
    .filter(Boolean)
    .join(' | ');
};

const getAccountLabel = (account) => [account?.name, account?.code].filter(Boolean).join(' - ');

const getMatchingAccountCategories = (paymentType) => {
  if (paymentType === 'cash') {
    return ['cash'];
  }

  if (paymentType === 'bank') {
    return ['bank'];
  }

  if (paymentType === 'online') {
    return ['online'];
  }

  if (paymentType === 'cheque') {
    return ['cheque'];
  }

  return [];
};

const BalanceBox = ({ balance }) => {
  const numericBalance = Number(balance || 0);

  let accentClass = 'text-emerald-700';
  let surfaceClass = 'border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50';

  if (numericBalance > 0) {
    accentClass = 'text-rose-700';
    surfaceClass = 'border-rose-200 bg-gradient-to-r from-rose-50 to-orange-50';
  } else if (numericBalance < 0) {
    accentClass = 'text-blue-700';
    surfaceClass = 'border-blue-200 bg-gradient-to-r from-blue-50 to-cyan-50';
  }

  return (
    <div className={`rounded-xl border px-4 py-3 shadow-sm ${surfaceClass}`}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-sm">
          <FaMoneyBillWave aria-hidden="true" />
        </span>

        <div className="min-w-0">
          <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
            {t('travel.fields.balance')}
          </p>

          <p className={`mt-0.5 truncate text-lg font-black ${accentClass}`}>
            {formatTravelMoney(numericBalance)}
          </p>
        </div>
      </div>
    </div>
  );
};

const TravelVendorPaymentPage = ({ modeActions = null }) => {
  const { showSuccess, showWarning } = useTravelModal();
  const navigate = useNavigate();
  const accountReturnLocation = useLocation();
  const returnPath = getTravelAccountReturnTo(accountReturnLocation, '/travel/payments/vendors');
  const { id: routePaymentId = '' } = useParams();
  const [searchParams] = useSearchParams();

  const [formState, setFormState] = useState(createInitialForm);
  const [vendors, setVendors] = useState([]);
  const [parties, setParties] = useState([]);
  const [paymentAccounts, setPaymentAccounts] = useState([]);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [receiptAction, setReceiptAction] = useState('');
  const [savedReceipt, setSavedReceipt] = useState(null);

  const [formError, setFormError] = useState('');
  const loadedPaymentIdRef = useRef('');
  const [loadedPaymentId, setLoadedPaymentId] = useState('');

  const queryVendorId = searchParams.get('vendorId') || '';
  const queryVendorType = searchParams.get('vendorType') === 'party' ? 'party' : 'vendor';
  const queryVendorPartyId = searchParams.get('vendorPartyId') || '';
  const paymentId = routePaymentId || searchParams.get('paymentId') || '';

  const getDefaultAccountId = useCallback(
    () =>
      paymentAccounts.find(
        (account) => String(account?.category || '').toLowerCase() === 'cash'
      )?._id || paymentAccounts[0]?._id || '',
    [paymentAccounts]
  );

  const resetCreateForm = useCallback(() => {
    setFormState({ ...createInitialForm(), accountId: getDefaultAccountId() });
    setFormError('');
    if (queryVendorId || queryVendorPartyId || paymentId) {
      navigate(modeActions ? '/travel/payments?mode=vendor' : '/travel/vendor-payments/new', { replace: true });
    }
  }, [getDefaultAccountId, modeActions, navigate, paymentId, queryVendorId, queryVendorPartyId]);

  const vendorOptions = useMemo(
    () => [
      ...vendors.map((vendor) => buildCounterpartyOption(vendor, 'vendor')),
      ...parties.map((party) => buildCounterpartyOption(party, 'party')),
    ],
    [vendors, parties]
  );

  const selectedVendor = useMemo(
    () =>
      vendorOptions.find(
        (vendor) => String(vendor._id) === String(getVendorCounterpartyValue(formState))
      ) || null,
    [formState, vendorOptions]
  );

  const selectedVendorBalance = useMemo(() => getVendorBalance(selectedVendor), [selectedVendor]);

  const filteredPaymentAccounts = useMemo(() => {
    const allowedCategories = getMatchingAccountCategories(formState.paymentType);

    if (allowedCategories.length === 0) {
      return paymentAccounts;
    }

    return paymentAccounts.filter((account) =>
      allowedCategories.includes(String(account?.category || '').toLowerCase())
    );
  }, [formState.paymentType, paymentAccounts]);

  const loadReferences = useCallback(async () => {
    try {
      setLoading(true);
      setFormError('');

      const [vendorData, partyData, accountData] = await Promise.all([
        fetchTravelVendors(
          {
            includeBalance: 'true',
          },
          {
            forceRefresh: true,
          }
        ),
        fetchTravelParties(
          {
            status: 'active',
            eligibleRole: 'supplier',
            includeBalance: 'true',
          },
          {
            forceRefresh: true,
          }
        ),
        fetchTravelPaymentAccounts(),
      ]);

      const safeVendors = Array.isArray(vendorData) ? vendorData : [];
      const safeParties = Array.isArray(partyData) ? partyData : [];
      const safeAccounts = Array.isArray(accountData) ? accountData : [];

      setVendors((current) => mergeTravelPaymentOptions(safeVendors, current));
      setParties((current) => mergeTravelPaymentOptions(safeParties, current));
      setPaymentAccounts((current) => mergeTravelPaymentOptions(safeAccounts, current));

      const firstCashAccount = safeAccounts.find(
        (account) => String(account?.category || '').toLowerCase() === 'cash'
      );

      setFormState((current) => ({
        ...current,
        accountId: current.accountId || firstCashAccount?._id || safeAccounts[0]?._id || '',
      }));
    } catch (error) {
      console.error('Travel vendor payment references failed:', error);

      setFormError(t('travel.payments.referencesFailed'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReferences();
  }, [loadReferences]);

  useEffect(() => {
    if (!queryVendorId && !queryVendorPartyId) {
      return;
    }

    setFormState((current) => ({
      ...current,
      vendorType: queryVendorType,
      vendorId: queryVendorType === 'party' ? '' : queryVendorId,
      vendorPartyId: queryVendorType === 'party' ? queryVendorPartyId || queryVendorId : '',
    }));
  }, [queryVendorId, queryVendorPartyId, queryVendorType]);

  useEffect(() => {
    if (!paymentId || loading || paymentAccounts.length === 0 || loadedPaymentIdRef.current === paymentId) return;

    let active = true;
    loadedPaymentIdRef.current = paymentId;
    setLoadedPaymentId('');
    const loadPayment = async () => {
      try {
        setLoading(true);
        setFormError('');
        const payment = await fetchTravelVendorPayment(paymentId);
        if (!active) return;
        const paymentVendor = payment?.supplier && typeof payment.supplier === 'object'
          ? payment.supplier
          : null;
        const paymentParty = payment?.partyId && typeof payment.partyId === 'object'
          ? payment.partyId
          : null;
        const paymentAccount = payment?.account && typeof payment.account === 'object'
          ? payment.account
          : null;
        if (paymentVendor?._id) {
          setVendors((current) => current.some((row) => String(row._id) === String(paymentVendor._id))
            ? current
            : [paymentVendor, ...current]);
        }
        if (paymentParty?._id) {
          setParties((current) => current.some((row) => String(row._id) === String(paymentParty._id))
            ? current
            : [paymentParty, ...current]);
        }
        if (paymentAccount?._id) {
          setPaymentAccounts((current) => current.some((row) => String(row._id) === String(paymentAccount._id))
            ? current
            : [paymentAccount, ...current]);
        }
        const partyId = getRecordId(payment?.partyId);
        const vendorId = getRecordId(payment?.supplier);
        setFormState({
          vendorType: partyId ? 'party' : 'vendor',
          vendorId: partyId ? '' : vendorId,
          vendorPartyId: partyId,
          amount: String(payment?.amount ?? ''),
          accountId: getRecordId(payment?.account),
          paymentType: payment?.paymentType || 'cash',
          date: String(payment?.date || '').slice(0, 10),
          time: payment?.time || '',
          adjustmentType: payment?.adjustmentType || 'none',
          adjustmentAmount: payment?.adjustmentAmount
            ? String(payment.adjustmentAmount)
            : '',
          notes: payment?.notes || payment?.description || '',
        });
        setLoadedPaymentId(paymentId);
        setSavedReceipt({
          id: getRecordId(payment?.journalEntryId),
          number: payment?.billNo || payment?._id,
        });
      } catch (error) {
        if (active) {
          loadedPaymentIdRef.current = '';
          setLoadedPaymentId('');
          setFormError(getTravelErrorMessage(error, t('travel.payments.loadFailed')));
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    loadPayment();
    return () => {
      active = false;
    };
  }, [loading, paymentAccounts.length, paymentId]);

  const updateVendorCounterparty = (value, record) => {
    const selection = getCounterpartySelection(value, record, 'vendor');

    setFormState((current) => ({
      ...current,
      vendorType: selection.type === 'party' ? 'party' : 'vendor',
      vendorId: selection.type === 'party' ? '' : selection.id,
      vendorPartyId: selection.type === 'party' ? selection.id : '',
    }));

    setFormError('');
    setFormError('');
  };

  const updateField = useCallback((field, value) => {
    setFormState((current) => ({
      ...current,
      [field]: value,
      ...(field === 'adjustmentType' && value === 'none' ? { adjustmentAmount: '' } : {}),
    }));

    setFormError('');
    setFormError('');

    if (field === 'adjustmentType' && value === 'additional_charges') {
      showWarning(t('travel.payments.invoiceChargeWarning'));
    }
  }, [showWarning]);

  const handlePaymentTypeChange = useCallback(
    (paymentType) => {
      const allowedCategories = getMatchingAccountCategories(paymentType);

      const matchingAccount = paymentAccounts.find((account) =>
        allowedCategories.includes(String(account?.category || '').toLowerCase())
      );

      setFormState((current) => ({
        ...current,
        paymentType,
        accountId: matchingAccount?._id || '',
      }));

      setFormError('');
    },
    [paymentAccounts]
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (paymentId && loadedPaymentId !== paymentId) return;

    const numericAmount = Number(formState.amount || 0);
    const adjustmentAmount = Number(formState.adjustmentAmount || 0);
    const hasAdjustment = formState.adjustmentType !== 'none';

    if (!formState.vendorId && !formState.vendorPartyId) {
      setFormError(t('travel.payments.vendorPlaceholder'));
      return;
    }

    if (
      !Number.isFinite(numericAmount) ||
      numericAmount < 0 ||
      (!hasAdjustment && numericAmount <= 0) ||
      (formState.adjustmentType === 'discount' && numericAmount <= 0)
    ) {
      setFormError(t('travel.payments.invalidAmount'));
      return;
    }

    if (hasAdjustment && (!Number.isFinite(adjustmentAmount) || adjustmentAmount <= 0)) {
      setFormError(t('travel.payments.invalidAdjustmentAmount'));
      return;
    }

    if (hasAdjustment && String(formState.notes || '').trim().length < 3) {
      setFormError(t('travel.payments.adjustmentNotesRequired'));
      return;
    }

    if (!formState.accountId) {
      setFormError(t('travel.payments.accountPlaceholder'));
      return;
    }

    try {
      setSaving(true);
      setFormError('');

      const payload = { ...formState, amount: numericAmount };
      const saved = paymentId
        ? await updateTravelVendorPayment(paymentId, payload)
        : await createTravelVendorPayment(payload);

      setSavedReceipt({
        id: getRecordId(saved.journalEntryId),
        number: saved.payment?.billNo || saved.payment?._id,
      });

      showSuccess(t('travel.payments.savedSuccess'));

      const savedVendorId = getRecordId(saved?.vendor);
      const isSavedParty =
        saved?.vendor?.counterpartyType === 'party' || saved?.vendor?.entityType === 'party';

      if (isSavedParty) {
        setParties((current) =>
          current.map((party) => {
            if (String(party._id) !== String(savedVendorId)) {
              return party;
            }

            return {
              ...party,
              balance: saved?.balance,
              currentPayable: saved?.currentPayable,
              vendorCredit: saved?.vendorCredit,
            };
          })
        );
      } else {
        setVendors((current) =>
          current.map((vendor) => {
            if (String(vendor._id) !== String(savedVendorId)) {
              return vendor;
            }

            return {
              ...vendor,
              balance: saved?.balance,
              currentPayable: saved?.currentPayable,
              vendorCredit: saved?.vendorCredit,
            };
          })
        );
      }

      if (paymentId) {
        navigate(returnPath);
      } else {
        resetCreateForm();
      }
    } catch (error) {
      console.error('Travel vendor payment failed:', error);

      setFormError(getTravelErrorMessage(error, t('travel.payments.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  const handlePrintReceipt = async () => {
    if (!savedReceipt?.id || receiptAction) return;

    try {
      setReceiptAction('print');
      await openBackendPrintWindow({ url: getTravelVendorPaymentPrintUrl(savedReceipt.id) });
    } catch (error) {
      setFormError(error.message || t('alerts.printWindowBlocked'));
    } finally {
      setReceiptAction('');
    }
  };

  const handleDownloadReceipt = async () => {
    if (!savedReceipt?.id || receiptAction) return;

    try {
      setReceiptAction('pdf');
      await downloadBackendPdf({
        url: getTravelVendorPaymentPdfUrl(savedReceipt.id),
        fileName: `TravelVendorPaymentReceipt-${savedReceipt.number || savedReceipt.id}.pdf`,
      });
    } catch (error) {
      setFormError(error.message || t('pdf.shareFailed'));
    } finally {
      setReceiptAction('');
    }
  };

  return (
    <TravelMasterPageFrame
      titleKey="travel.payments.vendorTitle"
      hideTitle
      className={modeActions ? 'mx-auto w-full max-w-5xl !pt-0' : ''}
      actions={
        <>
          {modeActions}
          <TravelActionButton
            icon={FaHistory}
            variant="secondary"
            onClick={() => navigate(returnPath)}
            title={t('travel.payments.vendorHistory.title')}
          />

          {!modeActions && (
            <TravelActionButton
              icon={FaUserTie}
              variant="secondary"
              onClick={() => navigate('/travel/vendors')}
              title={t('travel.sidebar.vendors')}
            />
          )}
        </>
      }
    >
      <TravelErrorModal
        open={Boolean(formError)}
        title={t('travel.feedback.paymentErrorTitle')}
        message={formError}
        onClose={() => setFormError('')}
      />
      <form
        onSubmit={handleSubmit}
        className="mx-auto max-w-5xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="h-1 bg-gradient-to-r from-cyan-500 via-blue-500 to-violet-500" />

        <div className="space-y-4 p-4 md:p-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TravelCompactAutocomplete
              labelKey="travel.fields.vendor"
              value={getVendorCounterpartyValue(formState)}
              onChange={updateVendorCounterparty}
              records={vendorOptions}
              getLabel={getVendorLabel}
              getMeta={getVendorMeta}
              placeholderKey="travel.payments.vendorPlaceholder"
              emptyKey="travel.payments.emptyVendors"
              disabled={loading || saving}
            />

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.amountPaid')}
              </span>

              <input
                type="number"
                min="0"
                step="0.01"
                value={formState.amount}
                onChange={(event) => updateField('amount', event.target.value)}
                disabled={saving}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50 disabled:text-slate-400"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.paymentType')}
              </span>

              <select
                value={formState.paymentType}
                onChange={(event) => handlePaymentTypeChange(event.target.value)}
                disabled={saving}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              >
                {paymentTypeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </select>
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.paymentAccount')}
              </span>

              <select
                value={formState.accountId}
                onChange={(event) => updateField('accountId', event.target.value)}
                disabled={loading || saving}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              >
                <option value="">{t('travel.payments.accountPlaceholder')}</option>

                {filteredPaymentAccounts.map((account) => (
                  <option key={account._id} value={account._id}>
                    {getAccountLabel(account)}
                  </option>
                ))}
              </select>
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.date')}
              </span>

              <input
                type="date"
                value={formState.date}
                onChange={(event) => updateField('date', event.target.value)}
                required
                disabled={saving}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.time')}
              </span>

              <input
                type="time"
                value={formState.time}
                onChange={(event) => updateField('time', event.target.value)}
                disabled={saving}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.payments.adjustmentType')}
              </span>
              <select
                value={formState.adjustmentType}
                onChange={(event) => updateField('adjustmentType', event.target.value)}
                disabled={saving}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              >
                {adjustmentTypeOptions.map((option) => (
                  <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
                ))}
              </select>
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.payments.adjustmentAmount')}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formState.adjustmentAmount}
                onChange={(event) => updateField('adjustmentAmount', event.target.value)}
                disabled={saving || formState.adjustmentType === 'none'}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50 disabled:text-slate-400"
              />
            </label>

            <label className="min-w-0 md:col-span-2">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.notes')}
              </span>

              <textarea
                rows={3}
                value={formState.notes}
                onChange={(event) => updateField('notes', event.target.value)}
                disabled={saving}
                className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              />
            </label>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <BalanceBox balance={selectedVendorBalance} />
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
            {[
              {
                label: t('travel.payments.actualCashAmount'),
                value:
                  Number(formState.amount || 0) +
                  (formState.adjustmentType === 'additional_charges'
                    ? Number(formState.adjustmentAmount || 0)
                    : 0),
              },
              {
                label: t('travel.payments.adjustmentAmount'),
                value: Number(formState.adjustmentAmount || 0),
              },
              {
                label: t('travel.payments.balanceEffect'),
                value:
                  Number(formState.amount || 0) +
                  (formState.adjustmentType === 'discount'
                    ? Number(formState.adjustmentAmount || 0)
                    : 0),
              },
            ].map((row) => (
              <div key={row.label} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-[11px] font-extrabold uppercase text-slate-400">{row.label}</p>
                <p className="mt-1 text-base font-black text-slate-900">{formatTravelMoney(row.value)}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
            <TravelActionButton
              icon={FaPrint}
              variant="success"
              onClick={handlePrintReceipt}
              disabled={!savedReceipt?.id || saving || Boolean(receiptAction)}
              title={savedReceipt?.id ? `Print saved receipt ${savedReceipt.number}` : 'Save the payment before printing'}
            >
              {receiptAction === 'print' ? 'Opening...' : 'Print Receipt'}
            </TravelActionButton>
            <TravelActionButton
              icon={FaFilePdf}
              variant="danger"
              onClick={handleDownloadReceipt}
              disabled={!savedReceipt?.id || saving || Boolean(receiptAction)}
              title={savedReceipt?.id ? `Download saved receipt ${savedReceipt.number}` : 'Save the payment before downloading'}
            >
              {receiptAction === 'pdf' ? 'Downloading...' : 'Download PDF'}
            </TravelActionButton>
            <TravelActionButton icon={FaEraser} variant="secondary" onClick={resetCreateForm} disabled={saving}>
              {t('clear')}
            </TravelActionButton>
            <TravelActionButton icon={FaTimes} variant="secondary" onClick={() => navigate(returnPath)} disabled={saving}>
              {t('cancel')}
            </TravelActionButton>
            <TravelActionButton type="submit" icon={FaSave} disabled={saving || loading || (paymentId && loadedPaymentId !== paymentId)}>
              {saving ? t('travel.common.saving') : t('travel.payments.vendorAction')}
            </TravelActionButton>
          </div>
        </div>
      </form>
    </TravelMasterPageFrame>
  );
};

export default TravelVendorPaymentPage;
