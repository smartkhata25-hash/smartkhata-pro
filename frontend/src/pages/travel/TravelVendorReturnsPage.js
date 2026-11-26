import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import {
  FaArrowLeft,
  FaCalendarAlt,
  FaEye,
  FaPaperclip,
  FaPlus,
  FaSave,
  FaSyncAlt,
  FaTimes,
  FaTrash,
  FaUndoAlt,
} from 'react-icons/fa';

import { t } from '../../i18n/i18n';
import {
  createTravelVendorReturn,
  deleteTravelVendorReturn,
  fetchTravelParties,
  fetchTravelPaymentAccounts,
  fetchTravelVendorReturnInvoices,
  fetchTravelVendorReturns,
  fetchTravelVendors,
} from '../../services/travelMasterService';
import {
  formatDateWithOptionalTime,
  getLocalDateInputValue,
  getLocalTimeInputValue,
} from '../../utils/localDateTime';
import {
    TravelErrorModal,
TravelActionButton,
  TravelCardLine,
  TravelCompactAutocomplete,
  TravelFilterSelect,
  TravelMasterList,
  TravelMasterPageFrame,
  TravelMasterToolbar,
  TravelSearchInput,
  buildTravelConfirmMessage,
  formatTravelMoney,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';
import { hasPermission } from '../../utils/permissionHelper';

const MAX_ATTACHMENTS = 3;
const PAGE_SIZE = 50;

const FILTER_DEFAULTS = Object.freeze({
  search: '',
  fromDate: '',
  toDate: '',
  receivedStatus: '',
  page: '1',
});

const createInitialForm = () => ({
  vendorType: 'vendor',
  vendorId: '',
  vendorPartyId: '',
  originalInvoiceId: '',
  originalInvoiceNumber: '',
  serviceLabel: '',
  originalCost: '',
  vendorReturnAmount: '',
  vendorPenaltyAmount: '',
  amountReceivedNow: '',
  accountId: '',
  paymentType: 'cash',
  returnDate: getLocalDateInputValue(),
  returnTime: getLocalTimeInputValue(),
  notes: '',
  attachments: [],
});

const paymentTypeOptions = [
  {
    value: 'cash',
    labelKey: 'travel.payments.paymentTypes.cash',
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

const getVendorLabel = (vendor) => vendor?.name || '-';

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

const getVendorPayable = (vendor) => {
  if (vendor?.counterpartyType === 'party' || vendor?.entityType === 'party') {
    return Math.max(-Number(vendor?.balance || 0), 0);
  }

  return Number(vendor?.currentPayable || 0);
};

const getVendorMeta = (vendor) =>
  [
    vendor?.counterpartyType === 'party' ? t('travel.counterparty.party') : '',
    vendor?.phone,
    formatTravelMoney(getVendorPayable(vendor)),
  ]
    .filter(Boolean)
    .join(' | ');

const getInvoiceLabel = (invoice) => formatDocumentReference(invoice?.invoiceNumber || invoice?.bookingNumber) || '-';

const getAccountLabel = (account) => [account?.name, account?.code].filter(Boolean).join(' - ');

const getVendorReturnVendorName = (record) =>
  record?.vendor?.name ||
  (typeof record?.vendorPartyId === 'object' ? record.vendorPartyId?.name : '') ||
  (typeof record?.vendorId === 'object' ? record.vendorId?.name : '') ||
  '-';

const getVendorReturnVendorPhone = (record) =>
  record?.vendor?.phone ||
  (typeof record?.vendorPartyId === 'object' ? record.vendorPartyId?.phone : '') ||
  (typeof record?.vendorId === 'object' ? record.vendorId?.phone : '') ||
  '';

const getVendorReturnReference = (record) =>
  [record.originalInvoiceNumber, record.serviceLabel].filter(Boolean).join(' - ') || '-';

const getReturnReceivedStatus = (record) => {
  const received = Number(record.amountReceivedNow || 0);
  const total = Number(record.vendorReturnAmount || 0);

  if (total <= 0 || received >= total) {
    return 'received';
  }

  if (received > 0) {
    return 'partial';
  }

  return 'outstanding';
};

const getFiltersFromParams = (searchParams) =>
  Object.keys(FILTER_DEFAULTS).reduce(
    (filters, field) => ({
      ...filters,
      [field]: searchParams.get(field) || FILTER_DEFAULTS[field],
    }),
    {}
  );

const numberValue = (value) => {
  const numeric = Number(value || 0);

  return Number.isFinite(numeric) ? numeric : 0;
};

const SummaryBox = ({ labelKey, value, accent = 'text-slate-900' }) => (
  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
    <p className="text-[11px] font-extrabold uppercase tracking-normal text-slate-400">
      {t(labelKey)}
    </p>

    <p className={`mt-1 truncate text-sm font-black ${accent}`}>{value}</p>
  </div>
);

const IconButton = ({
  icon: Icon,
  title,
  variant = 'blue',
  disabled = false,
  loading = false,
  onClick,
}) => {
  const variants = {
    blue: 'from-cyan-500 to-blue-600 hover:from-cyan-600 hover:to-blue-700',
    amber: 'from-amber-400 to-orange-500 hover:from-amber-500 hover:to-orange-600',
    red: 'from-rose-500 to-red-600 hover:from-rose-600 hover:to-red-700',
    violet: 'from-violet-500 to-purple-600 hover:from-violet-600 hover:to-purple-700',
  };

  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-cyan-200 disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:w-9 ${
        variants[variant] || variants.blue
      }`}
    >
      <Icon aria-hidden="true" className={loading ? 'animate-spin text-xs sm:text-sm' : 'text-xs sm:text-sm'} />
    </button>
  );
};

const CompactDateFilter = ({ value, onChange, title, variant = 'blue' }) => {
  const variants = {
    blue: 'from-cyan-500 to-blue-600 ring-cyan-100',
    violet: 'from-violet-500 to-purple-600 ring-violet-100',
  };

  return (
    <label
      title={title}
      className={`relative inline-flex h-8 w-8 flex-shrink-0 cursor-pointer items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm ring-2 transition hover:-translate-y-0.5 hover:shadow-md sm:h-9 sm:w-9 ${
        variants[variant] || variants.blue
      }`}
    >
      <FaCalendarAlt aria-hidden="true" className="text-xs sm:text-sm" />

      {value && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-white shadow" />}

      <input
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={title}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
  );
};

const TravelVendorReturnsPage = ({ forceFormVisible = false, embedded = false }) => {
  const { confirm: confirmTravel } = useTravelModal();
  const navigate = useNavigate();
  const location = useLocation();

  const [searchParams, setSearchParams] = useSearchParams();

  const formVisible = forceFormVisible || location.pathname.endsWith('/new');

  const [returns, setReturns] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [parties, setParties] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [paymentAccounts, setPaymentAccounts] = useState([]);

  const [formState, setFormState] = useState(createInitialForm);

  const returnPrefill = useMemo(() => {
    const vendorType = searchParams.get('vendorType') === 'party' ? 'party' : 'vendor';

    return {
      invoiceId: searchParams.get('invoiceId') || '',
      vendorType,
      vendorId: vendorType === 'vendor' ? searchParams.get('vendorId') || '' : '',
      vendorPartyId: vendorType === 'party' ? searchParams.get('vendorPartyId') || '' : '',
    };
  }, [searchParams]);
  const appliedPrefillRef = useRef('');

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deletingId, setDeletingId] = useState('');

  const [pageError, setPageError] = useState('');
  const [formError, setFormError] = useState('');

  const [total, setTotal] = useState(0);

  const filters = useMemo(() => getFiltersFromParams(searchParams), [searchParams]);

  const currentPage = Math.max(Number(filters.page || 1), 1);

  const totalPages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const returnsRequestRef = useRef(0);
  const [searchInput, setSearchInput] = useState(filters.search || '');

  const canManage = hasPermission('travel.vendors.manage');
  const canReceiveRefund = canManage || hasPermission('travel.payments');

  useEffect(() => {
    setSearchInput(filters.search || '');
  }, [filters.search]);

  const vendorOptions = useMemo(
    () => [
      ...vendors.map((vendor) => buildCounterpartyOption(vendor, 'vendor')),
      ...parties.map((party) => buildCounterpartyOption(party, 'party')),
    ],
    [parties, vendors]
  );

  const selectedVendor = useMemo(
    () =>
      vendorOptions.find(
        (vendor) => String(vendor._id) === String(getVendorCounterpartyValue(formState))
      ) || null,
    [formState, vendorOptions]
  );

  const selectedInvoice = useMemo(
    () =>
      invoices.find((invoice) => String(invoice._id) === String(formState.originalInvoiceId)) ||
      null,
    [formState.originalInvoiceId, invoices]
  );

  const amountReceivedNow = numberValue(formState.amountReceivedNow);

  const computedPenalty = Math.max(
    numberValue(formState.originalCost) - numberValue(formState.vendorReturnAmount),
    0
  );

  const loadList = useCallback(async () => {
    const requestId = returnsRequestRef.current + 1;
    returnsRequestRef.current = requestId;

    try {
      setLoading(true);
      setPageError('');

      const response = await fetchTravelVendorReturns({
        search: filters.search,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
        receivedStatus: filters.receivedStatus,
        page: currentPage,
        limit: PAGE_SIZE,
      });

      if (requestId !== returnsRequestRef.current) {
        return;
      }

      setReturns(Array.isArray(response?.data) ? response.data : []);

      setTotal(Number(response?.total || 0));
    } catch (error) {
      if (requestId !== returnsRequestRef.current) {
        return;
      }

      console.error('Travel vendor returns load failed:', error);

      setPageError(t('travel.vendorReturns.loadFailed'));
    } finally {
      if (requestId === returnsRequestRef.current) {
        setLoading(false);
      }
    }
  }, [currentPage, filters.fromDate, filters.receivedStatus, filters.search, filters.toDate]);

  const loadReferences = useCallback(async () => {
    try {
      setFormError('');

      const [vendorData, partyData, accountData] = await Promise.all([
        fetchTravelVendors({ includeBalance: 'true' }),
        fetchTravelParties({
          status: 'active',
          eligibleRole: 'supplier',
          includeBalance: 'true',
        }),
        fetchTravelPaymentAccounts(),
      ]);

      const safeVendors = Array.isArray(vendorData) ? vendorData : [];
      const safeParties = Array.isArray(partyData) ? partyData : [];

      const safeAccounts = Array.isArray(accountData) ? accountData : [];

      setVendors((current) => [
        ...safeVendors,
        ...current.filter(
          (record) =>
            !safeVendors.some(
              (vendor) => String(vendor._id) === String(record._id)
            ),
        ),
      ]);
      setParties((current) => [
        ...safeParties,
        ...current.filter(
          (record) =>
            !safeParties.some(
              (party) => String(party._id) === String(record._id)
            ),
        ),
      ]);
      setPaymentAccounts(safeAccounts);

      setFormState((current) => ({
        ...current,
        accountId: current.accountId || safeAccounts[0]?._id || '',
      }));
    } catch (error) {
      console.error('Travel vendor return references failed:', error);

      setFormError(t('travel.vendorReturns.referencesFailed'));
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (!formVisible) {
      return;
    }

    loadReferences();
  }, [formVisible, loadReferences]);

  useEffect(() => {
    const counterpartyId = returnPrefill.vendorPartyId || returnPrefill.vendorId;
    const prefillKey = [
      returnPrefill.vendorType,
      counterpartyId,
      returnPrefill.invoiceId,
    ].join(':');

    if (
      !formVisible ||
      !counterpartyId ||
      !returnPrefill.invoiceId ||
      appliedPrefillRef.current === prefillKey
    ) {
      return;
    }

    appliedPrefillRef.current = prefillKey;
    setFormState((current) => ({
      ...current,
      vendorType: returnPrefill.vendorType,
      vendorId: returnPrefill.vendorId,
      vendorPartyId: returnPrefill.vendorPartyId,
      originalInvoiceId: returnPrefill.invoiceId,
      originalInvoiceNumber: '',
      serviceLabel: '',
      originalCost: '',
      vendorReturnAmount: '',
    }));
  }, [formVisible, returnPrefill]);

  useEffect(() => {
    if (!formVisible || (!formState.vendorId && !formState.vendorPartyId)) {
      setInvoices([]);
      return undefined;
    }

    let active = true;

    const loadInvoices = async () => {
      try {
        const matchesPrefillVendor =
          formState.vendorType === returnPrefill.vendorType &&
          String(formState.vendorPartyId || formState.vendorId) ===
            String(returnPrefill.vendorPartyId || returnPrefill.vendorId);
        const requestedInvoiceId = matchesPrefillVendor ? returnPrefill.invoiceId : '';
        const rows = await fetchTravelVendorReturnInvoices({
          vendorType: formState.vendorType,
          vendorId: formState.vendorId,
          vendorPartyId: formState.vendorPartyId,
          invoiceId: requestedInvoiceId,
          limit: 100,
        });

        if (active) {
          const safeRows = Array.isArray(rows) ? rows : [];
          const contextInvoice = requestedInvoiceId
            ? safeRows.find(
                (invoice) => String(invoice._id) === String(requestedInvoiceId)
              ) || null
            : null;

          setInvoices(safeRows);

          if (contextInvoice?.vendor?._id) {
            const setCounterparties =
              contextInvoice.vendor.vendorType === 'party' ? setParties : setVendors;

            setCounterparties((current) =>
              current.some(
                (record) => String(record._id) === String(contextInvoice.vendor._id)
              )
                ? current
                : [...current, contextInvoice.vendor]
            );
          }

          if (contextInvoice) {
            setFormError('');
            setFormState((current) => ({
              ...current,
              originalInvoiceId: contextInvoice._id,
              originalInvoiceNumber: getInvoiceLabel(contextInvoice),
              serviceLabel: contextInvoice.serviceLabel || '',
              originalCost: String(contextInvoice.eligibleCost || ''),
              vendorReturnAmount:
                contextInvoice.remainingEligibleCost > 0
                  ? String(contextInvoice.remainingEligibleCost)
                  : '',
            }));

            if (!contextInvoice.canReturn) {
              setFormError(t('travel.purchaseInvoices.returnFullyUsed'));
            }
          } else if (requestedInvoiceId) {
            setFormError(t('travel.purchaseInvoices.prefillUnavailable'));
          }
        }
      } catch (error) {
        console.error('Travel vendor return invoices failed:', error);

        if (active) {
          setInvoices([]);

          setFormError(t('travel.vendorReturns.referencesFailed'));
        }
      }
    };

    loadInvoices();

    return () => {
      active = false;
    };
  }, [
    formState.vendorId,
    formState.vendorPartyId,
    formState.vendorType,
    formVisible,
    returnPrefill,
  ]);

  const updateField = useCallback((field, value) => {
    setFormState((current) => ({
      ...current,
      [field]: value,
    }));

  }, []);

  const selectVendor = useCallback((value, record) => {
    const selection = getCounterpartySelection(value, record, 'vendor');

    setFormState((current) => ({
      ...current,
      vendorType: selection.type === 'party' ? 'party' : 'vendor',
      vendorId: selection.type === 'party' ? '' : selection.id,
      vendorPartyId: selection.type === 'party' ? selection.id : '',
      originalInvoiceId: '',
      originalInvoiceNumber: '',
      serviceLabel: '',
      originalCost: '',
    }));

    setInvoices([]);
  }, []);

  const selectInvoice = useCallback(
    (event) => {
      const invoiceId = event.target.value;

      const invoice = invoices.find((row) => String(row._id) === String(invoiceId)) || null;

      setFormState((current) => ({
        ...current,
        originalInvoiceId: invoice?._id || '',
        originalInvoiceNumber: invoice ? getInvoiceLabel(invoice) : '',
        serviceLabel: invoice?.serviceLabel || '',
        originalCost:
          invoice?.eligibleCost !== undefined && invoice?.eligibleCost !== null
            ? String(invoice.eligibleCost)
            : current.originalCost,
        vendorReturnAmount:
          invoice?.remainingEligibleCost > 0
            ? String(invoice.remainingEligibleCost)
            : '',
      }));

      setFormError(
        invoice && invoice.canReturn === false
          ? t('travel.purchaseInvoices.returnFullyUsed')
          : ''
      );
    },
    [invoices]
  );

  const handleAttachmentChange = useCallback((event) => {
    const files = Array.from(event.target.files || []);

    if (!files.length) {
      return;
    }

    setFormState((current) => ({
      ...current,
      attachments: [...(current.attachments || []), ...files].slice(0, MAX_ATTACHMENTS),
    }));

    event.target.value = '';
  }, []);

  const removeAttachment = useCallback((index) => {
    setFormState((current) => ({
      ...current,
      attachments: (current.attachments || []).filter((_, fileIndex) => fileIndex !== index),
    }));
  }, []);

  const handleClearForm = useCallback(() => {
    setFormState(createInitialForm());
    setFormError('');
  }, []);

  const handleSubmit = useCallback(
    async (event) => {
      event.preventDefault();

      try {
        setSaving(true);
        setFormError('');

        await createTravelVendorReturn({
          ...formState,
          vendorPenaltyAmount: formState.vendorPenaltyAmount || computedPenalty,
        });

        setFormState((current) => ({
          ...createInitialForm(),
          vendorType: current.vendorType,
          vendorId: current.vendorId,
          vendorPartyId: current.vendorPartyId,
          accountId: current.accountId,
          paymentType: current.paymentType,
        }));


        await loadList();

        navigate('/travel/vendor-returns');
      } catch (error) {
        console.error('Travel vendor return save failed:', error);

        setFormError(error?.response?.data?.message || t('travel.vendorReturns.saveFailed'));
      } finally {
        setSaving(false);
      }
    },
    [computedPenalty, formState, loadList, navigate]
  );

  const updateFilter = useCallback(
    (field, value) => {
      const nextParams = new URLSearchParams(searchParams);

      if (value) {
        nextParams.set(field, value);
      } else {
        nextParams.delete(field);
      }

      if (field !== 'page') {
        nextParams.delete('page');
      }

      setSearchParams(nextParams, {
        replace: true,
      });
    },
    [searchParams, setSearchParams]
  );

  const clearFilters = useCallback(() => {
    setSearchInput('');
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    if (searchInput === (filters.search || '')) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      updateFilter('search', searchInput);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [filters.search, searchInput, updateFilter]);

  const handleDeleteVendorReturn = useCallback(
    async (record, event = null) => {
      event?.stopPropagation?.();

      if (!canManage) {
setPageError(t('travel.alerts.permissionDenied'));
        return;
      }

      const label = record.returnNumber || t('travel.common.thisRecord');

      if (!(await confirmTravel(buildTravelConfirmMessage('travel.vendorReturns.deleteConfirm', label)))) {
        return;
      }

      try {
        setDeletingId(record._id);

        await deleteTravelVendorReturn(record._id, {
          reason: 'Travel vendor return reversed and archived by user',
        });

        setReturns((current) => current.filter((item) => String(item._id) !== String(record._id)));

        setTotal((current) => Math.max(Number(current || 0) - 1, 0));
      } catch (error) {
        console.error('Travel vendor return delete failed:', error);

setPageError(error?.response?.data?.message || t('travel.vendorReturns.deleteFailed'));
      } finally {
        setDeletingId('');
      }
    },
    [canManage, confirmTravel]
  );

  const receivedStatusOptions = useMemo(
    () => [
      {
        value: '',
        labelKey: 'travel.vendorReturns.filters.allReceivedStatuses',
      },
      {
        value: 'received',
        labelKey: 'travel.receivedStatus.received',
      },
      {
        value: 'partial',
        labelKey: 'travel.receivedStatus.partial',
      },
      {
        value: 'outstanding',
        labelKey: 'travel.receivedStatus.outstanding',
      },
      {
        value: 'credit',
        labelKey: 'travel.receivedStatus.credit',
      },
    ],
    []
  );

  const columns = useMemo(
    () => [
      {
        key: 'returnNumber',
        labelKey: 'travel.vendorReturns.fields.returnNumber',
        className: 'w-[13%]',
        render: (record) => (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();

              navigate(`/travel/vendor-returns/${record._id}`);
            }}
            className="text-left font-extrabold text-cyan-700 transition hover:text-cyan-900 hover:underline"
          >
            {formatDocumentReference(record.returnNumber) || '-'}
          </button>
        ),
      },
      {
        key: 'vendor',
        labelKey: 'travel.fields.vendor',
        className: 'w-[18%]',
        render: (record) => (
          <div className="min-w-0">
            <p className="truncate font-extrabold text-slate-900">
              {getVendorReturnVendorName(record)}
            </p>

            {getVendorReturnVendorPhone(record) && (
              <p className="truncate text-xs font-semibold text-slate-500">
                {getVendorReturnVendorPhone(record)}
              </p>
            )}
          </div>
        ),
      },
      {
        key: 'reference',
        labelKey: 'travel.fields.reference',
        className: 'w-[20%]',
        render: (record) => (
          <span className="line-clamp-2 font-semibold text-slate-700">
            {getVendorReturnReference(record)}
          </span>
        ),
      },
      {
        key: 'vendorReturnAmount',
        labelKey: 'travel.vendorReturns.fields.vendorReturnAmount',
        className: 'w-[14%]',
        render: (record) => (
          <span className="font-extrabold text-slate-900">
            {formatTravelMoney(record.vendorReturnAmount)}
          </span>
        ),
      },
      {
        key: 'amountReceivedNow',
        labelKey: 'travel.vendorReturns.fields.amountReceivedNow',
        className: 'w-[14%]',
        render: (record) => (
          <span className="font-extrabold text-emerald-700">
            {formatTravelMoney(record.amountReceivedNow)}
          </span>
        ),
      },
      {
        key: 'returnDate',
        labelKey: 'travel.vendorReturns.fields.returnDate',
        className: 'w-[13%]',
        render: (record) => formatDateWithOptionalTime(record.returnDate, record.returnTime),
      },
      {
        key: 'actions',
        labelKey: 'travel.fields.actions',
        className: 'w-[10%]',
        cellClassName: '!px-1.5 !py-2',
        render: (record) => (
          <div className="flex max-w-full flex-nowrap items-center justify-end gap-1.5">
            <IconButton
              icon={FaEye}
              variant="blue"
              title={t('travel.common.view')}
              onClick={(event) => {
                event.stopPropagation();

                navigate(`/travel/vendor-returns/${record._id}`);
              }}
            />

            {canReceiveRefund && getReturnReceivedStatus(record) !== 'received' && (
              <IconButton
                icon={FaUndoAlt}
                variant="violet"
                title="Receive vendor refund"
                onClick={(event) => {
                  event.stopPropagation();
                  const isParty = record.vendorType === 'party' || Boolean(record.vendorPartyId);
                  const target = isParty ? record.vendorPartyId : record.vendorId;
                  const vendorId = typeof target === 'object' ? target?._id : target;
                  navigate(`/travel/payments?mode=vendor-refund&vendorType=${isParty ? 'party' : 'vendor'}&${isParty ? 'vendorPartyId' : 'vendorId'}=${vendorId}&sourceType=travel_vendor_return&sourceId=${record._id}`);
                }}
              />
            )}

            {canManage && (
              <IconButton
                icon={FaTrash}
                variant="red"
                title={t('travel.common.delete')}
                disabled={deletingId === record._id}
                onClick={(event) => handleDeleteVendorReturn(record, event)}
              />
            )}
          </div>
        ),
      },
    ],
    [canManage, canReceiveRefund, deletingId, handleDeleteVendorReturn, navigate]
  );

  const renderMobileCard = useCallback(
    (record) => (
      <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="h-1 bg-gradient-to-r from-cyan-500 via-blue-500 to-violet-500" />

        <div className="p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-base font-extrabold text-cyan-700">
                {formatDocumentReference(record.returnNumber) || '-'}
              </p>

              <p className="truncate text-xs font-semibold text-slate-500">
                {getVendorReturnVendorName(record)}
              </p>
            </div>

            <div className="flex shrink-0 gap-1.5">
              <IconButton
                icon={FaEye}
                variant="blue"
                title={t('travel.common.view')}
                onClick={(event) => {
                  event.stopPropagation();

                  navigate(`/travel/vendor-returns/${record._id}`);
                }}
              />

              {canReceiveRefund && getReturnReceivedStatus(record) !== 'received' && (
                <IconButton
                  icon={FaUndoAlt}
                  variant="violet"
                  title="Receive vendor refund"
                  onClick={(event) => {
                    event.stopPropagation();
                    const isParty = record.vendorType === 'party' || Boolean(record.vendorPartyId);
                    const target = isParty ? record.vendorPartyId : record.vendorId;
                    const vendorId = typeof target === 'object' ? target?._id : target;
                    navigate(`/travel/payments?mode=vendor-refund&vendorType=${isParty ? 'party' : 'vendor'}&${isParty ? 'vendorPartyId' : 'vendorId'}=${vendorId}&sourceType=travel_vendor_return&sourceId=${record._id}`);
                  }}
                />
              )}

              {canManage && (
                <IconButton
                  icon={FaTrash}
                  variant="red"
                  title={t('travel.common.delete')}
                  disabled={deletingId === record._id}
                  onClick={(event) => handleDeleteVendorReturn(record, event)}
                />
              )}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <TravelCardLine
              labelKey="travel.vendorReturns.fields.originalInvoice"
              value={record.originalInvoiceNumber || '-'}
            />

            <TravelCardLine
              labelKey="travel.vendorReturns.fields.returnDate"
              value={formatDateWithOptionalTime(record.returnDate, record.returnTime)}
            />

            <TravelCardLine
              labelKey="travel.vendorReturns.fields.vendorReturnAmount"
              value={formatTravelMoney(record.vendorReturnAmount)}
            />

            <TravelCardLine
              labelKey="travel.vendorReturns.fields.vendorPenaltyAmount"
              value={formatTravelMoney(record.vendorPenaltyAmount)}
            />

            <TravelCardLine
              labelKey="travel.vendorReturns.fields.amountReceivedNow"
              value={formatTravelMoney(record.amountReceivedNow)}
            />

            <TravelCardLine
              labelKey="travel.fields.status"
              value={t(`travel.receivedStatus.${getReturnReceivedStatus(record)}`)}
            />
          </div>
        </div>
      </article>
    ),
    [canManage, canReceiveRefund, deletingId, handleDeleteVendorReturn, navigate]
  );

  return (
    <TravelMasterPageFrame
      titleKey="travel.vendorReturns.title"
      embedded={embedded}
      actions={
        embedded ? null : formVisible ? (
          <IconButton
            icon={FaArrowLeft}
            variant="blue"
            title={t('travel.vendorReturns.backToList')}
            onClick={() => navigate('/travel/vendor-returns')}
          />
        ) : (
          <IconButton
            icon={FaPlus}
            variant="blue"
            title={t('travel.vendorReturns.add')}
            onClick={() => navigate('/travel/vendor-returns/new')}
          />
        )
      }
      filters={
        !formVisible && (
          <TravelMasterToolbar className="lg:grid lg:grid-cols-[minmax(320px,1.8fr)_minmax(170px,auto)_44px_44px_44px_44px]">
            <TravelSearchInput
              value={searchInput}
              onChange={setSearchInput}
              placeholderKey="travel.vendorReturns.search"
            />

            <TravelFilterSelect
              value={filters.receivedStatus}
              onChange={(value) => updateFilter('receivedStatus', value)}
              options={receivedStatusOptions}
            />

            <CompactDateFilter
              value={filters.fromDate}
              onChange={(value) => updateFilter('fromDate', value)}
              title={t('travel.booking.filters.fromDate')}
              variant="blue"
            />

            <CompactDateFilter
              value={filters.toDate}
              onChange={(value) => updateFilter('toDate', value)}
              title={t('travel.booking.filters.toDate')}
              variant="violet"
            />

            <IconButton
              icon={FaTimes}
              variant="amber"
              title={t('travel.common.clearFilters')}
              onClick={clearFilters}
            />

            <IconButton
              icon={FaSyncAlt}
              variant="blue"
              title={t('travel.common.refresh')}
              disabled={loading}
              loading={loading}
              onClick={loadList}
            />
          </TravelMasterToolbar>
        )
      }
    >
      <TravelErrorModal
        open={Boolean(pageError || formError)}
        message={pageError || formError}
        onClose={() => { setPageError(''); setFormError(''); }}
      />

      {formVisible && (
        <form
          onSubmit={handleSubmit}
          onInvalid={(event) => {
            event.preventDefault();
            setFormError(event.target.validationMessage || t('travel.feedback.validationFailed'));
          }}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TravelCompactAutocomplete
              labelKey="travel.fields.vendor"
              value={getVendorCounterpartyValue(formState)}
              onChange={selectVendor}
              records={vendorOptions}
              getLabel={getVendorLabel}
              getMeta={getVendorMeta}
              placeholderKey="travel.payments.vendorPlaceholder"
              emptyKey="travel.payments.emptyVendors"
            />

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.originalInvoice')}
              </span>

              <select
                value={formState.originalInvoiceId}
                onChange={selectInvoice}
                disabled={!formState.vendorId && !formState.vendorPartyId}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50 disabled:text-slate-500"
              >
                <option value="">{t('travel.vendorReturns.noInvoice')}</option>

                {invoices.map((invoice) => (
                  <option key={invoice._id} value={invoice._id} disabled={invoice.canReturn === false}>
                    {getInvoiceLabel(invoice)}
                  </option>
                ))}
              </select>
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.serviceLabel')}
              </span>

              <input
                type="text"
                value={formState.serviceLabel}
                onChange={(event) => updateField('serviceLabel', event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.originalCost')}
              </span>

              <input
                type="number"
                min="0"
                step="0.01"
                value={formState.originalCost}
                onChange={(event) => updateField('originalCost', event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.vendorReturnAmount')}
              </span>

              <input
                type="number"
                min="0.01"
                max={selectedInvoice?.remainingEligibleCost || undefined}
                step="0.01"
                value={formState.vendorReturnAmount}
                onChange={(event) => updateField('vendorReturnAmount', event.target.value)}
                required
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.vendorPenaltyAmount')}
              </span>

              <input
                type="number"
                min="0"
                step="0.01"
                value={formState.vendorPenaltyAmount}
                onChange={(event) => updateField('vendorPenaltyAmount', event.target.value)}
                placeholder={String(computedPenalty)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.amountReceivedNow')}
              </span>

              <input
                type="number"
                min="0"
                step="0.01"
                value={formState.amountReceivedNow}
                onChange={(event) => updateField('amountReceivedNow', event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.paymentType')}
              </span>

              <select
                value={formState.paymentType}
                onChange={(event) => updateField('paymentType', event.target.value)}
                disabled={amountReceivedNow <= 0}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50 disabled:text-slate-500"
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
                required={amountReceivedNow > 0}
                disabled={amountReceivedNow <= 0}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50 disabled:text-slate-500"
              >
                <option value="">{t('travel.payments.accountPlaceholder')}</option>

                {paymentAccounts.map((account) => (
                  <option key={account._id} value={account._id}>
                    {getAccountLabel(account)}
                  </option>
                ))}
              </select>
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.vendorReturns.fields.returnDate')}
              </span>

              <input
                type="date"
                value={formState.returnDate}
                onChange={(event) => updateField('returnDate', event.target.value)}
                required
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

            <label className="min-w-0">
              <span className="mb-1 block text-xs font-extrabold text-slate-500">
                {t('travel.fields.time')}
              </span>

              <input
                type="time"
                value={formState.returnTime}
                onChange={(event) => updateField('returnTime', event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
              />
            </label>

          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SummaryBox
              labelKey="travel.fields.currentPayable"
              value={formatTravelMoney(getVendorPayable(selectedVendor))}
              accent="text-rose-700"
            />

            <SummaryBox
              labelKey="travel.vendorReturns.fields.availableInvoiceCost"
              value={formatTravelMoney(selectedInvoice?.eligibleCost)}
              accent="text-slate-900"
            />

            <SummaryBox
              labelKey="travel.vendorReturns.fields.calculatedPenalty"
              value={formatTravelMoney(formState.vendorPenaltyAmount || computedPenalty)}
              accent="text-amber-700"
            />
          </div>

          <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/95 p-2 shadow-[0_-4px_14px_rgba(15,23,42,0.08)] backdrop-blur lg:flex-nowrap">
            <input
              type="text"
              value={formState.notes}
              onChange={(event) => updateField('notes', event.target.value)}
              placeholder={t('travel.fields.notes')}
              aria-label={t('travel.fields.notes')}
              className="h-9 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none placeholder:text-slate-400 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
            />

            <div className="relative flex-shrink-0">
              <label
                title={t('travel.booking.actions.attachFiles')}
                className="inline-flex h-9 min-w-9 cursor-pointer items-center justify-center gap-1 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 px-2 text-xs font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <FaPaperclip aria-hidden="true" />
                {(formState.attachments || []).length > 0 && (
                  <span>{formState.attachments.length}</span>
                )}
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={handleAttachmentChange}
                  disabled={(formState.attachments || []).length >= MAX_ATTACHMENTS}
                />
              </label>
              {(formState.attachments || []).length > 0 && (
                <button
                  type="button"
                  onClick={() => removeAttachment(formState.attachments.length - 1)}
                  title={t('travel.booking.actions.removeAttachment')}
                  aria-label={t('travel.booking.actions.removeAttachment')}
                  className="absolute -right-1.5 -top-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-[8px] text-white shadow"
                >
                  <FaTimes aria-hidden="true" />
                </button>
              )}
            </div>

            <TravelActionButton variant="secondary" disabled={saving} onClick={handleClearForm}>
              {t('travel.common.cancel')}
            </TravelActionButton>

            <TravelActionButton type="submit" icon={FaSave} disabled={saving}>
              {saving ? t('travel.common.saving') : t('travel.vendorReturns.createAction')}
            </TravelActionButton>
          </div>
        </form>
      )}

      {!formVisible && (
        <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-500">
            <span>
              {t('travel.booking.list.totalRecords')}: {total.toLocaleString('en-GB')}
            </span>

            <span>
              {t('travel.common.page')} {currentPage.toLocaleString('en-GB')} /{' '}
              {totalPages.toLocaleString('en-GB')}
            </span>
          </div>

          <TravelMasterList
            columns={columns}
            records={returns}
            onRowClick={(record) => navigate(`/travel/vendor-returns/${record._id}`)}
            renderMobileCard={renderMobileCard}
            emptyKey="travel.vendorReturns.empty"
          />

          <div className="mt-3 flex justify-end gap-1.5 sm:gap-2">
            <TravelActionButton
              variant="secondary"
              onClick={() => updateFilter('page', String(Math.max(currentPage - 1, 1)))}
              disabled={loading || currentPage <= 1}
            >
              {t('travel.common.previous')}
            </TravelActionButton>

            <TravelActionButton
              variant="secondary"
              onClick={() => updateFilter('page', String(currentPage + 1))}
              disabled={loading || currentPage >= totalPages}
            >
              {t('travel.common.next')}
            </TravelActionButton>
          </div>
        </>
      )}
    </TravelMasterPageFrame>
  );
};

export default TravelVendorReturnsPage;
