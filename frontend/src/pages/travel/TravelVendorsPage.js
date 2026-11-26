import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMoneyDisplay } from '../../utils/money';
import {
useNavigate, useSearchParams } from 'react-router-dom';
import {
  FaBolt,
  FaEdit,
  FaExchangeAlt,
  FaMoneyBillWave,
  FaPlus,
  FaSyncAlt,
  FaUndoAlt,
  FaTimes,
  FaTrash,
  FaUndo,
  FaWhatsapp,
} from 'react-icons/fa';

import {
  createTravelVendor,
  convertTravelVendorToParty,
  deleteTravelVendor,
  fetchTravelServiceCategories,
  fetchTravelVendors,
  fetchTravelRefundOutstandingSummary,
  restoreTravelVendor,
  updateTravelVendor,
} from '../../services/travelMasterService';
import { fetchWhatsAppTemplate } from '../../services/whatsAppTemplateService';
import { getCachedTravelRecords, TRAVEL_CACHE_DOMAINS } from '../../utils/travelMasterCache';
import { hasPermission } from '../../utils/permissionHelper';
import { buildTravelRouteState } from '../../utils/travelContext';
import { getCurrentLanguage, t } from '../../i18n/i18n';
import { sendWhatsAppReminder } from '../../utils/whatsapp';
import usePageMemory from '../../hooks/usePageMemory';
import {
    TravelErrorModal,
TravelCardLine,
  TravelFilterSelect,
  TravelFormModal,
  TravelMasterList,
  TravelMasterPageFrame,
  TravelSegmentedControl,
  TravelMasterToolbar,
  TravelSearchInput,
  buildTravelConfirmMessage,
  formatTravelMoney,
  normalizeSearch,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';
import {
  buildVendorOpeningPayload,
  createEmptyQuickVendorForm,
  emptyVendorForm,
  normalizeCategoryIds,
  quickVendorFields,
  withVendorOpeningFormValues,
} from '../../components/travel/vendors/travelVendorConfig';
import TravelVendorFormModal from '../../components/travel/vendors/TravelVendorFormModal';

const PAGE_MEMORY_DEFAULTS = {
  search: '',
  balance: '',
  sort: 'name_asc',
  selectedId: '',
};

const URL_FILTER_FIELDS = ['search', 'balance', 'sort'];

const upsertRecord = (records, record) => {
  const index = records.findIndex((item) => String(item?._id) === String(record?._id));

  if (index === -1) {
    return [record, ...records];
  }

  const nextRecords = [...records];

  nextRecords[index] = {
    ...nextRecords[index],
    ...record,
  };

  return nextRecords;
};

const getVendorBalance = (vendor) => {
  const payable = Number(vendor?.currentPayable || 0);
  const credit = Number(vendor?.vendorCredit || 0);

  return payable - credit;
};

const isDeletedHiddenRecord = (record) => record?.hiddenReason === 'deleted';

const getHiddenReasonLabel = (record) =>
  t(`travel.hiddenReasons.${record?.hiddenReason || 'hidden'}`);

const getBalanceTextClass = (balance) => {
  if (balance > 0) {
    return 'text-rose-700';
  }

  if (balance < 0) {
    return 'text-emerald-700';
  }

  return 'text-slate-700';
};

const IconActionButton = ({ icon: Icon, title, onClick, disabled = false, variant = 'blue' }) => {
  const variants = {
    blue: 'from-blue-500 to-indigo-600 text-white hover:from-blue-600 hover:to-indigo-700',
    cyan: 'from-cyan-500 to-sky-600 text-white hover:from-cyan-600 hover:to-sky-700',
    green: 'from-emerald-500 to-green-600 text-white hover:from-emerald-600 hover:to-green-700',
    amber: 'from-amber-400 to-orange-500 text-white hover:from-amber-500 hover:to-orange-600',
    rose: 'from-rose-500 to-red-600 text-white hover:from-rose-600 hover:to-red-700',
  };

  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-cyan-200 disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:w-9 ${
        variants[variant] || variants.blue
      }`}
    >
      <Icon aria-hidden="true" className="text-xs sm:text-sm" />
    </button>
  );
};

const HeaderActionButton = ({ icon: Icon, title, onClick, variant = 'cyan' }) => {
  const variants = {
    cyan: 'from-cyan-500 to-sky-600 hover:from-cyan-600 hover:to-sky-700',
    blue: 'from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700',
  };

  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-cyan-200 sm:h-10 sm:w-10 ${
        variants[variant] || variants.cyan
      }`}
    >
      <Icon aria-hidden="true" className="text-sm sm:text-base" />
    </button>
  );
};

const TravelVendorsPage = () => {
  const {
    confirm: confirmTravel,
    showError,
    showSuccess,
    showWarning,
  } = useTravelModal();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [vendors, setVendors] = useState(() =>
    getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.VENDORS)
  );
  const [refundOutstanding, setRefundOutstanding] = useState({});

  const [categories, setCategories] = useState(() =>
    getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.SERVICE_CATEGORIES)
  );

  const [loading, setLoading] = useState(false);
  const [pageError, setPageError] = useState('');

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);

  const [editingVendor, setEditingVendor] = useState(null);

  const [vendorValues, setVendorValues] = useState(emptyVendorForm);
  const [quickValues, setQuickValues] = useState(createEmptyQuickVendorForm());

  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [restoringId, setRestoringId] = useState('');
  const [convertingId, setConvertingId] = useState('');
  const [activeTab, setActiveTab] = useState('active');
  const [whatsAppTemplate, setWhatsAppTemplate] = useState(null);

  const createMode = searchParams.get('new') || '';

  const canView = hasPermission('travel.vendors.view');
  const canManage = hasPermission('travel.vendors.manage');
  const canConvertVendor = canManage && hasPermission('travel.parties.manage');
  const canViewLedger = hasPermission('suppliers.view_ledger');
  const isHiddenTab = activeTab === 'hidden';

  const canPayVendor =
    hasPermission('travel.vendors.view') ||
    hasPermission('travel.vendors.manage') ||
    hasPermission('travel.payments');
  const canReceiveVendorRefund = canManage || hasPermission('travel.payments');

  const {
    state: pageMemory,
    updateField,
    updateFields,
  } = usePageMemory('travel_vendors_page_state', PAGE_MEMORY_DEFAULTS, {
    expiryHours: 24,
    delay: 350,
  });

  useEffect(() => {
    const nextFields = {};

    URL_FILTER_FIELDS.forEach((field) => {
      const value = searchParams.get(field) ?? PAGE_MEMORY_DEFAULTS[field];

      if ((pageMemory[field] || '') !== (value || '')) {
        nextFields[field] = value;
      }
    });

    if (Object.keys(nextFields).length > 0) {
      updateFields(nextFields);
    }
  }, [pageMemory, searchParams, updateFields]);

  const syncUrlFilters = useCallback(
    (nextState) => {
      const nextParams = new URLSearchParams();

      URL_FILTER_FIELDS.forEach((field) => {
        const value = nextState[field];

        if (value && value !== PAGE_MEMORY_DEFAULTS[field]) {
          nextParams.set(field, value);
        }
      });

      setSearchParams(nextParams, {
        replace: true,
      });
    },
    [setSearchParams]
  );

  const updateFilter = useCallback(
    (field, value) => {
      const nextState = {
        ...pageMemory,
        [field]: value,
      };

      updateField(field, value);
      syncUrlFilters(nextState);
    },
    [pageMemory, syncUrlFilters, updateField]
  );

  const clearFilters = useCallback(() => {
    updateFields(PAGE_MEMORY_DEFAULTS);

    setSearchParams(
      {},
      {
        replace: true,
      }
    );
  }, [setSearchParams, updateFields]);

  const setSearch = useCallback((value) => updateFilter('search', value), [updateFilter]);

  const setBalance = useCallback((value) => updateFilter('balance', value), [updateFilter]);

  const setSort = useCallback((value) => updateFilter('sort', value), [updateFilter]);

  const setSelectedId = useCallback(
    (value) => updateField('selectedId', value || ''),
    [updateField]
  );

  const loadData = useCallback(
    async (options = {}) => {
      if (!canView) {
        return;
      }

      const { status = activeTab, ...requestOptions } = options;

      try {
        setLoading(true);
        setPageError('');

        const [vendorData, categoryData, summary] = await Promise.all([
          fetchTravelVendors(
            {
              includeBalance: 'true',
              status,
            },
            {
              forceRefresh: true,
              ...requestOptions,
            }
          ),
          fetchTravelServiceCategories({}, requestOptions),
          canReceiveVendorRefund
            ? fetchTravelRefundOutstandingSummary().catch(() => ({ vendors: [] }))
            : Promise.resolve({ vendors: [] }),
        ]);

        setVendors(Array.isArray(vendorData) ? vendorData : []);

        setCategories(Array.isArray(categoryData) ? categoryData : []);
        setRefundOutstanding(Object.fromEntries(
          (summary?.vendors || [])
            .filter((row) => row.entityType === 'vendor')
            .map((row) => [String(row.entityId), row])
        ));
      } catch (error) {
        console.error('Travel vendors load failed:', error);
        setPageError(t('travel.alerts.vendorsLoadFailed'));
      } finally {
        setLoading(false);
      }
    },
    [activeTab, canReceiveVendorRefund, canView]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    fetchWhatsAppTemplate('travel').then(setWhatsAppTemplate).catch(() => {
      setWhatsAppTemplate(null);
    });
  }, []);

  const businessName = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('user') || '{}')?.businessName || '';
    } catch (_) {
      return '';
    }
  }, []);

  const visibleVendors = useMemo(() => {
    const search = normalizeSearch(pageMemory.search);

    return vendors
      .filter((vendor) =>
        isHiddenTab ? vendor.isDeleted === true : vendor.isDeleted !== true
      )
      .filter((vendor) => {
        if (!search) {
          return true;
        }

        return [vendor.name, vendor.phone, vendor.email, vendor.contactPerson]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(search));
      })
      .filter((vendor) => {
        const balance = getVendorBalance(vendor);

        if (pageMemory.balance === 'payable') {
          return balance > 0;
        }

        if (pageMemory.balance === 'credit') {
          return balance < 0;
        }

        if (pageMemory.balance === 'settled') {
          return balance === 0;
        }

        return true;
      })
      .sort((left, right) => {
        const leftBalance = getVendorBalance(left);
        const rightBalance = getVendorBalance(right);

        if (pageMemory.sort === 'balance_desc') {
          return rightBalance - leftBalance;
        }

        if (pageMemory.sort === 'balance_asc') {
          return leftBalance - rightBalance;
        }

        return String(left.name || '').localeCompare(String(right.name || ''));
      });
  }, [isHiddenTab, pageMemory.balance, pageMemory.search, pageMemory.sort, vendors]);

  const openDetails = useCallback(
    (vendor = null, draftName = '') => {
      if (!canManage) {
setPageError(t('travel.alerts.permissionDenied'));
        return;
      }

      setEditingVendor(vendor);

      setVendorValues(
        vendor
          ? {
              ...emptyVendorForm,
              ...withVendorOpeningFormValues(vendor),
              travelVendorType: vendor.travelVendorType || 'other',
              travelServiceCategories: normalizeCategoryIds(vendor.travelServiceCategories),
            }
          : {
              ...emptyVendorForm,
              name: draftName,
            }
      );

      setFormError('');
      setDetailsOpen(true);
    },
    [canManage]
  );

  useEffect(() => {
    const editId = searchParams.get('editId');
    if (!editId || loading || detailsOpen) return;
    const vendor = vendors.find((row) => String(row._id) === String(editId));
    if (!vendor) return;
    openDetails(vendor);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('editId');
    setSearchParams(nextParams, { replace: true });
  }, [detailsOpen, loading, openDetails, searchParams, setSearchParams, vendors]);

  const openQuickAdd = useCallback(
    (draftName = '') => {
      if (!canManage) {
setPageError(t('travel.alerts.permissionDenied'));
        return;
      }

      setQuickValues(createEmptyQuickVendorForm(draftName));

      setFormError('');
      setQuickOpen(true);
    },
    [canManage]
  );

  useEffect(() => {
    if (!canManage || !createMode) {
      return;
    }

    if (createMode === 'quick') {
      setQuickValues(createEmptyQuickVendorForm(pageMemory.search));

      setFormError('');
      setQuickOpen(true);
    } else if (createMode === 'details' || createMode === 'true') {
      setEditingVendor(null);

      setVendorValues({
        ...emptyVendorForm,
        name: pageMemory.search,
      });

      setFormError('');
      setDetailsOpen(true);
    }

    const nextParams = new URLSearchParams(searchParams);

    nextParams.delete('new');

    setSearchParams(nextParams, {
      replace: true,
    });
  }, [canManage, createMode, pageMemory.search, searchParams, setSearchParams]);

  const handleDetailsSubmit = async (event) => {
    event.preventDefault();

    try {
      setSubmitting(true);
      setFormError('');

      const payload = buildVendorOpeningPayload(vendorValues);
      const saved = editingVendor
        ? await updateTravelVendor(editingVendor._id, payload)
        : await createTravelVendor(payload);

      setVendors((current) => upsertRecord(current, saved));

      setSelectedId(saved._id);
      setDetailsOpen(false);
      setEditingVendor(null);
    } catch (error) {
      console.error('Travel vendor save failed:', error);

      setFormError(error?.response?.data?.message || t('travel.alerts.saveFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickSubmit = async (event) => {
    event.preventDefault();

    try {
      setSubmitting(true);
      setFormError('');

      const saved = await createTravelVendor(quickValues);

      setVendors((current) => upsertRecord(current, saved));

      setSelectedId(saved._id);
      setQuickOpen(false);

      setQuickValues(createEmptyQuickVendorForm());
    } catch (error) {
      console.error('Travel vendor quick add failed:', error);

      setFormError(error?.response?.data?.message || t('travel.alerts.quickAddFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteVendor = useCallback(
    async (vendor, event = null) => {
      event?.stopPropagation?.();

      if (!canManage) {
setPageError(t('travel.alerts.permissionDenied'));
        return;
      }

      if (!(await confirmTravel(buildTravelConfirmMessage('travel.vendors.deleteConfirm', vendor.name)))) {
        return;
      }

      try {
        setDeletingId(vendor._id);

        await deleteTravelVendor(vendor._id, {
          reason: 'Travel vendor archived by user',
        });

        setVendors((current) => current.filter((item) => String(item._id) !== String(vendor._id)));

        if (String(pageMemory.selectedId) === String(vendor._id)) {
          setSelectedId('');
        }
      } catch (error) {
        console.error('Travel vendor delete failed:', error);

setPageError(error?.response?.data?.message || t('travel.vendors.deleteFailed'));
      } finally {
        setDeletingId('');
      }
    },
    [canManage, confirmTravel, pageMemory.selectedId, setSelectedId]
  );

  const handleRestoreVendor = useCallback(
    async (vendor, event = null) => {
      event?.stopPropagation?.();

      if (!canManage) {
setPageError(t('travel.alerts.permissionDenied'));
        return;
      }

      if (!isDeletedHiddenRecord(vendor)) {
setPageError(t('travel.common.notRestorable'));
        return;
      }

      try {
        setRestoringId(vendor._id);
        const restored = await restoreTravelVendor(vendor._id);
        const restoredVendor = restored?.supplier;

        setActiveTab('active');
        await loadData({
          forceRefresh: true,
          status: 'active',
        });

        if (restoredVendor?._id) {
          setSelectedId(restoredVendor._id);
        }
      } catch (error) {
        console.error('Travel vendor restore failed:', error);
setPageError(error?.response?.data?.message || t('travel.vendors.restoreFailed'));
      } finally {
        setRestoringId('');
      }
    },
    [canManage, loadData, setSelectedId]
  );

  const handleConvertVendor = useCallback(
    async (vendor, event = null) => {
      event?.stopPropagation?.();

      if (!canConvertVendor || convertingId) {
        return;
      }

      const message = t('travel.vendors.convertConfirm').replace('{name}', vendor.name || '');
      if (!(await confirmTravel(message))) {
        return;
      }

      try {
        setConvertingId(vendor._id);
        await convertTravelVendorToParty(vendor._id);
        await loadData({ forceRefresh: true, status: 'active' });
        showSuccess(t('travel.vendors.convertSuccess'));
      } catch (error) {
        console.error('Travel vendor conversion failed:', error);
        const code = error?.response?.data?.code;
        const messageByCode = {
          PARTY_NAME_EXISTS: 'travel.conversion.partyExists',
          SHARED_RECORD_CONVERSION_BLOCKED: 'travel.conversion.sharedBlocked',
          ALREADY_CONVERTED: 'travel.conversion.alreadyConverted',
          INACTIVE_SOURCE: 'travel.conversion.inactiveSource',
        };

        if (messageByCode[code]) {
          showWarning(t(messageByCode[code]));
        } else {
          showError(error?.response?.data?.message || t('travel.conversion.failed'));
        }
      } finally {
        setConvertingId('');
      }
    },
    [
      canConvertVendor,
      confirmTravel,
      convertingId,
      loadData,
      showError,
      showSuccess,
      showWarning,
    ]
  );

  const openLedger = useCallback(
    (vendor) => {
      if (!vendor?._id || !canViewLedger) {
        return;
      }

      navigate(`/supplier-ledger/${vendor._id}?moduleScope=travel`, {
        state: buildTravelRouteState('/travel/vendors'),
      });
    },
    [canViewLedger, navigate]
  );

  const openVendorPayment = useCallback(
    (vendor) => {
      if (!vendor?._id || !canPayVendor) {
        return;
      }

      navigate(`/travel/payments?mode=vendor&vendorId=${vendor._id}`);
    },
    [canPayVendor, navigate]
  );

  const openVendorRefund = useCallback(
    (vendor) => {
      if (!vendor?._id || !canReceiveVendorRefund) return;
      navigate(`/travel/payments?mode=vendor-refund&vendorType=vendor&vendorId=${vendor._id}`);
    },
    [canReceiveVendorRefund, navigate]
  );

  const sendTravelReminder = useCallback(
    (vendor, event = null) => {
      event?.stopPropagation?.();

      sendWhatsAppReminder({
        phone: vendor?.phone,
        customerName: vendor?.name,
        balance: formatMoneyDisplay(getVendorBalance(vendor)),
        businessName,
        lang: getCurrentLanguage(),
        template: whatsAppTemplate,
      });
    },
    [businessName, whatsAppTemplate]
  );

  const balanceOptions = useMemo(
    () => [
      {
        value: '',
        labelKey: 'travel.vendors.filters.allBalances',
      },
      {
        value: 'payable',
        labelKey: 'travel.vendors.filters.payable',
      },
      {
        value: 'credit',
        labelKey: 'travel.vendors.filters.credit',
      },
      {
        value: 'settled',
        labelKey: 'travel.vendors.filters.settled',
      },
    ],
    []
  );

  const sortOptions = useMemo(
    () => [
      {
        value: 'name_asc',
        labelKey: 'travel.common.sortName',
      },
      {
        value: 'balance_desc',
        labelKey: 'travel.common.sortBalanceHigh',
      },
      {
        value: 'balance_asc',
        labelKey: 'travel.common.sortBalanceLow',
      },
    ],
    []
  );

  const columns = useMemo(
    () => [
      {
        key: 'name',
        labelKey: 'travel.fields.vendor',
        className: 'w-[27%]',
        render: (vendor) => (
          <div className="min-w-0">
            <p className="truncate font-extrabold text-slate-900">{vendor.name}</p>

            {vendor.email && (
              <p className="truncate text-xs font-semibold text-slate-500">{vendor.email}</p>
            )}

            {isHiddenTab && (
              <p className="truncate text-[11px] font-bold uppercase tracking-wide text-rose-600">
                {getHiddenReasonLabel(vendor)}
              </p>
            )}
          </div>
        ),
      },
      {
        key: 'mobile',
        labelKey: 'travel.fields.mobile',
        className: 'w-[15%]',
        render: (vendor) => (
          <span className="font-semibold text-slate-700">{vendor.phone || '-'}</span>
        ),
      },
      {
        key: 'openingBalance',
        labelKey: 'travel.openingBalance.short',
        className: 'w-[16%]',
        render: (vendor) => (
          <span className="font-bold text-slate-700">
            {formatTravelMoney(vendor.openingBalance || 0)}
          </span>
        ),
      },
      {
        key: 'balance',
        labelKey: 'travel.fields.balance',
        className: 'w-[18%]',
        render: (vendor) => {
          const balance = getVendorBalance(vendor);

          return (
            <span className={`font-extrabold ${getBalanceTextClass(balance)}`}>
              {formatTravelMoney(balance)}
            </span>
          );
        },
      },
      {
        key: 'actions',
        labelKey: 'travel.fields.actions',
        className: 'w-[24%]',
        cellClassName: '!px-2 !py-2',
        render: (vendor) =>
          isHiddenTab ? (
            <div className="flex max-w-full flex-nowrap items-center justify-end gap-1.5">
              {canManage && isDeletedHiddenRecord(vendor) ? (
                <IconActionButton
                  icon={FaUndo}
                  title={t('travel.common.restore')}
                  variant="green"
                  disabled={restoringId === vendor._id}
                  onClick={(event) => handleRestoreVendor(vendor, event)}
                />
              ) : (
                <span className="text-xs font-bold text-slate-400">
                  {t('travel.common.notRestorable')}
                </span>
              )}
            </div>
          ) : (
            <div className="flex max-w-full flex-nowrap items-center justify-end gap-1.5">
            {canPayVendor && (
              <IconActionButton
                icon={FaMoneyBillWave}
                title={t('travel.payments.vendorActionShort')}
                variant="cyan"
                onClick={(event) => {
                  event.stopPropagation();
                  openVendorPayment(vendor);
                }}
              />
            )}

            {canReceiveVendorRefund && refundOutstanding[String(vendor._id)] && (
              <IconActionButton
                icon={FaUndoAlt}
                title={`Receive refund (${formatTravelMoney(refundOutstanding[String(vendor._id)].outstandingAmount)})`}
                variant="green"
                onClick={(event) => { event.stopPropagation(); openVendorRefund(vendor); }}
              />
            )}

            {vendor.phone && (
              <IconActionButton
                icon={FaWhatsapp}
                title={t('whatsappSettings.sendReminder')}
                variant="green"
                onClick={(event) => {
                  event.stopPropagation();

                  sendWhatsAppReminder({
                    phone: vendor?.phone,
                    customerName: vendor?.name,
                    balance: formatMoneyDisplay(getVendorBalance(vendor)),
                    businessName,
                    lang: getCurrentLanguage(),
                    template: whatsAppTemplate,
                  });
                }}
              />
            )}

            {canConvertVendor && (
              <IconActionButton
                icon={FaExchangeAlt}
                title={t('travel.vendors.convertToParty')}
                variant="blue"
                disabled={Boolean(convertingId)}
                onClick={(event) => handleConvertVendor(vendor, event)}
              />
            )}

            {canManage && (
              <IconActionButton
                icon={FaEdit}
                title={t('travel.common.edit')}
                variant="amber"
                onClick={(event) => {
                  event.stopPropagation();
                  openDetails(vendor);
                }}
              />
            )}

            {canManage && (
              <IconActionButton
                icon={FaTrash}
                title={
                  deletingId === vendor._id
                    ? t('travel.common.deleting')
                    : t('travel.common.delete')
                }
                variant="rose"
                disabled={deletingId === vendor._id}
                onClick={(event) => handleDeleteVendor(vendor, event)}
              />
            )}
            </div>
          ),
      },
    ],
    [
      canManage,
      canConvertVendor,
      canPayVendor,
      canReceiveVendorRefund,
      businessName,
      deletingId,
      convertingId,
      handleConvertVendor,
      handleDeleteVendor,
      handleRestoreVendor,
      isHiddenTab,
      openDetails,
      openVendorPayment,
      openVendorRefund,
      refundOutstanding,
      restoringId,
      whatsAppTemplate,
    ]
  );

  const renderMobileCard = useCallback(
    (vendor) => {
      const balance = getVendorBalance(vendor);

      return (
        <article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-base font-extrabold text-slate-950">{vendor.name}</p>

              <p className="mt-1 truncate text-xs font-semibold text-slate-500">
                {vendor.phone || vendor.email || '-'}
              </p>

              {isHiddenTab && (
                <p className="truncate text-[11px] font-bold uppercase tracking-wide text-rose-600">
                  {getHiddenReasonLabel(vendor)}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-right">
              <p className="text-[10px] font-bold uppercase text-slate-400">
                {t('travel.fields.balance')}
              </p>

              <p className={`mt-0.5 text-sm font-extrabold ${getBalanceTextClass(balance)}`}>
                {formatTravelMoney(balance)}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2">
            <TravelCardLine labelKey="travel.fields.mobile" value={vendor.phone} />
            <TravelCardLine
              labelKey="travel.openingBalance.short"
              value={formatTravelMoney(vendor.openingBalance || 0)}
            />
          </div>

          {(isHiddenTab || canViewLedger || canPayVendor || canManage || vendor.phone) && (
            <div className="mt-3 flex flex-wrap justify-end gap-1.5 border-t border-slate-100 pt-3">
              {isHiddenTab ? (
                canManage && isDeletedHiddenRecord(vendor) ? (
                  <IconActionButton
                    icon={FaUndo}
                    title={t('travel.common.restore')}
                    variant="green"
                    disabled={restoringId === vendor._id}
                    onClick={(event) => handleRestoreVendor(vendor, event)}
                  />
                ) : (
                  <span className="text-xs font-bold text-slate-400">
                    {t('travel.common.notRestorable')}
                  </span>
                )
              ) : (
                <>
              {canPayVendor && (
                <IconActionButton
                  icon={FaMoneyBillWave}
                  title={t('travel.payments.vendorActionShort')}
                  variant="cyan"
                  onClick={() => openVendorPayment(vendor)}
                />
              )}

              {canReceiveVendorRefund && refundOutstanding[String(vendor._id)] && (
                <IconActionButton
                  icon={FaUndoAlt}
                  title={`Receive refund (${formatTravelMoney(refundOutstanding[String(vendor._id)].outstandingAmount)})`}
                  variant="green"
                  onClick={() => openVendorRefund(vendor)}
                />
              )}

              {vendor.phone && (
                <IconActionButton
                  icon={FaWhatsapp}
                  title={t('whatsappSettings.sendReminder')}
                  variant="green"
                  onClick={() => sendTravelReminder(vendor)}
                />
              )}

              {canConvertVendor && (
                <IconActionButton
                  icon={FaExchangeAlt}
                  title={t('travel.vendors.convertToParty')}
                  variant="blue"
                  disabled={Boolean(convertingId)}
                  onClick={(event) => handleConvertVendor(vendor, event)}
                />
              )}

              {canManage && (
                <IconActionButton
                  icon={FaEdit}
                  title={t('travel.common.edit')}
                  variant="amber"
                  onClick={() => openDetails(vendor)}
                />
              )}

              {canManage && (
                <IconActionButton
                  icon={FaTrash}
                  title={
                    deletingId === vendor._id
                      ? t('travel.common.deleting')
                      : t('travel.common.delete')
                  }
                  variant="rose"
                  disabled={deletingId === vendor._id}
                  onClick={(event) => handleDeleteVendor(vendor, event)}
                />
              )}
                </>
              )}
            </div>
          )}
        </article>
      );
    },
    [
      canManage,
      canConvertVendor,
      canPayVendor,
      canReceiveVendorRefund,
      canViewLedger,
      deletingId,
      convertingId,
      handleConvertVendor,
      handleDeleteVendor,
      handleRestoreVendor,
      isHiddenTab,
      openDetails,
      openVendorPayment,
      openVendorRefund,
      refundOutstanding,
      restoringId,
      sendTravelReminder,
    ]
  );

  return (
    <TravelMasterPageFrame
      titleKey="travel.vendors.title"
      actions={
        canManage && (
          <div className="flex items-center gap-1.5 sm:gap-2">
            <HeaderActionButton
              icon={FaBolt}
              title={t('travel.common.quickAdd')}
              variant="cyan"
              onClick={() => openQuickAdd(pageMemory.search)}
            />

            <HeaderActionButton
              icon={FaPlus}
              title={t('travel.vendors.add')}
              variant="blue"
              onClick={() => openDetails(null, pageMemory.search)}
            />
          </div>
        )
      }
      filters={
        <TravelMasterToolbar className="lg:grid lg:grid-cols-[auto_minmax(220px,1fr)_minmax(150px,auto)_minmax(165px,auto)_auto_auto]">
          <TravelSegmentedControl
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'active', labelKey: 'travel.common.active' },
              { value: 'hidden', labelKey: 'travel.common.hidden' },
            ]}
          />

          <TravelSearchInput
            value={pageMemory.search}
            onChange={setSearch}
            placeholderKey="travel.vendors.search"
          />

          <TravelFilterSelect
            value={pageMemory.balance}
            onChange={setBalance}
            options={balanceOptions}
          />

          <TravelFilterSelect value={pageMemory.sort} onChange={setSort} options={sortOptions} />

          <IconActionButton
            icon={FaTimes}
            title={t('travel.common.clearFilters')}
            variant="amber"
            onClick={clearFilters}
          />

          <IconActionButton
            icon={FaSyncAlt}
            title={loading ? t('travel.common.loading') : t('travel.common.refresh')}
            variant="cyan"
            onClick={() =>
              loadData({
                forceRefresh: true,
              })
            }
            disabled={loading}
          />
        </TravelMasterToolbar>
      }
    >
      <TravelErrorModal
        open={Boolean(pageError)}
        message={pageError}
        onClose={() => setPageError('')}
      />

      <TravelMasterList
        columns={columns}
        records={visibleVendors}
        selectedId={pageMemory.selectedId}
        onRowClick={
          !isHiddenTab && canViewLedger
            ? (vendor) => {
            setSelectedId(vendor._id);
            openLedger(vendor);
              }
            : null
        }
        renderMobileCard={renderMobileCard}
        emptyKey="travel.vendors.empty"
      />

      <TravelVendorFormModal
        open={detailsOpen}
        editingVendor={editingVendor}
        categories={categories}
        values={vendorValues}
        onChange={(name, value) =>
          setVendorValues((current) => ({
            ...current,
            [name]: value,
          }))
        }
        onClose={() => {
          setDetailsOpen(false);
          setEditingVendor(null);
        }}
        onSubmit={handleDetailsSubmit}
        submitting={submitting}
        error={formError}
        submitIcon={FaEdit}
      />

      <TravelFormModal
        open={quickOpen}
        titleKey="travel.vendors.quickTitle"
        modeKey="travel.common.quickAdd"
        fields={quickVendorFields}
        values={quickValues}
        onChange={(name, value) =>
          setQuickValues((current) => ({
            ...current,
            [name]: value,
          }))
        }
        onClose={() => setQuickOpen(false)}
        onSubmit={handleQuickSubmit}
        submitting={submitting}
        error={formError}
        submitIcon={FaBolt}
      />
    </TravelMasterPageFrame>
  );
};

export default TravelVendorsPage;
