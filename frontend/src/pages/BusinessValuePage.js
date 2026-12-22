import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { t } from '../i18n/i18n';

import BusinessValueSummary from '../components/businessValue/BusinessValueSummary';
import BusinessValueTopBar from '../components/businessValue/BusinessValueTopBar';
import BusinessAssetForm from '../components/businessValue/BusinessAssetForm';
import BusinessAssetList from '../components/businessValue/BusinessAssetList';
import BusinessLiabilityForm from '../components/businessValue/BusinessLiabilityForm';
import BusinessLiabilityPaymentForm from '../components/businessValue/BusinessLiabilityPaymentForm';
import BusinessLiabilityPaymentHistory from '../components/businessValue/BusinessLiabilityPaymentHistory';
import BusinessLiabilityList from '../components/businessValue/BusinessLiabilityList';
import AssetCategoryManager from '../components/businessValue/AssetCategoryManager';
import BusinessReceivableLoanForm from '../components/businessValue/BusinessReceivableLoanForm';
import BusinessReceivableLoanList from '../components/businessValue/BusinessReceivableLoanList';
import BusinessReceivableLoanPaymentForm from '../components/businessValue/BusinessReceivableLoanPaymentForm';
import BusinessReceivableLoanPaymentHistory from '../components/businessValue/BusinessReceivableLoanPaymentHistory';

import {
  BUSINESS_VALUE_MODULE_SCOPES,
  BUSINESS_VALUE_PRESETS,
  TRAVEL_BUSINESS_VALUE_COMPONENTS,
  fetchBusinessValue,
  getPresetComponents,
} from '../services/businessValueService';

import { fetchAssetTitles, fetchBusinessAssets, fetchBusinessAssetById, fetchTravelAssetTransactionSource, formatAssetAmount } from '../services/businessAssetService';

import {
  fetchBusinessAssetCategories,
  getActiveBusinessAssetCategories,
  sortBusinessAssetCategories,
} from '../services/businessAssetCategoryService';

import {
  fetchBusinessLiabilities,
  fetchBusinessLiabilityById,
  fetchLiabilityPaymentHistory,
  fetchLiabilityTitles,
} from '../services/businessLiabilityService';

import { fetchBusinessReceivableLoans, fetchBusinessReceivableLoanById, fetchBusinessReceivableLoanPaymentHistory } from '../services/businessReceivableLoanService';

import { hasPermission } from '../utils/permissionHelper';

const TABS = {
  OVERVIEW: 'overview',
  ASSETS: 'assets',
  RECEIVABLE_LOANS: 'receivable-loans',
  LIABILITIES: 'liabilities',
};

const TRAVEL_PRESET_OPTIONS = [
  {
    key: BUSINESS_VALUE_PRESETS.STOCK_ASSETS,
    labelKey: 'businessValue.assets',
    icon: 'BA',
  },
  {
    key: BUSINESS_VALUE_PRESETS.OPERATIONAL,
    labelKey: 'businessValue.presetOperational',
    icon: 'OP',
  },
  {
    key: BUSINESS_VALUE_PRESETS.COMPLETE,
    labelKey: 'businessValue.presetComplete',
    icon: 'BV',
  },
  {
    key: BUSINESS_VALUE_PRESETS.CUSTOM,
    labelKey: 'businessValue.presetCustom',
    icon: 'CS',
  },
];

const BusinessValuePage = ({ moduleScope = '' }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const isTravelScope = moduleScope === BUSINESS_VALUE_MODULE_SCOPES.TRAVEL;
  const assetJournalId = isTravelScope ? new URLSearchParams(location.search).get('assetJournalId') : null;
  const historyAssetId = isTravelScope ? new URLSearchParams(location.search).get('historyAssetId') : null;
  const historyTransactionId = isTravelScope ? new URLSearchParams(location.search).get('historyTransactionId') : null;
  const businessSourceOrigin = isTravelScope ? new URLSearchParams(location.search).get('businessSourceOrigin') : null;
  const sourceId = new URLSearchParams(location.search).get('sourceId');
  const sourceJournalId = new URLSearchParams(location.search).get('sourceJournalId');
  const [sourceHistoryAsset, setSourceHistoryAsset] = useState(null);
  useEffect(() => {
    setSourceHistoryAsset(null);
    if (!historyAssetId) return undefined;
    let active = true;
    fetchBusinessAssetById(historyAssetId, { moduleScope: 'travel' }).then(asset => { if (active) setSourceHistoryAsset(asset?.asset || asset); }).catch(error => { if (active) alert(error.message); });
    return () => { active = false; };
  }, [historyAssetId]);
  const serviceScope = useMemo(
    () => moduleScope && moduleScope !== BUSINESS_VALUE_MODULE_SCOPES.TRADING
      ? { moduleScope }
      : {},
    [moduleScope]
  );
  const defaultCompleteComponents = useMemo(
    () => getPresetComponents(BUSINESS_VALUE_PRESETS.COMPLETE, serviceScope),
    [serviceScope]
  );
  const availableComponentKeys = isTravelScope ? TRAVEL_BUSINESS_VALUE_COMPONENTS : null;
  const presetOptions = isTravelScope ? TRAVEL_PRESET_OPTIONS : undefined;

  const canViewBusinessValue = hasPermission('business_value.view');
  const canViewAssets = hasPermission('business_assets.view');
  const canViewLiabilities = hasPermission('business_liabilities.view');

  const canViewReceivableLoans = hasPermission('business_receivable_loans.view');

  const [activeTab, setActiveTab] = useState(TABS.OVERVIEW);

  const [preset, setPreset] = useState(BUSINESS_VALUE_PRESETS.COMPLETE);

  const [selectedComponents, setSelectedComponents] = useState(defaultCompleteComponents);

  const [appliedPreset, setAppliedPreset] = useState(BUSINESS_VALUE_PRESETS.COMPLETE);

  const [appliedComponents, setAppliedComponents] = useState(defaultCompleteComponents);

  const [businessValueData, setBusinessValueData] = useState(null);

  const [assets, setAssets] = useState([]);
  const [assetTitles, setAssetTitles] = useState([]);
  const [categories, setCategories] = useState([]);

  const [liabilities, setLiabilities] = useState([]);
  const [liabilityTitles, setLiabilityTitles] = useState([]);
  const [receivableLoans, setReceivableLoans] = useState([]);

  const [summaryLoading, setSummaryLoading] = useState(true);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [liabilitiesLoading, setLiabilitiesLoading] = useState(false);
  const [receivableLoansLoading, setReceivableLoansLoading] = useState(false);

  const [pageError, setPageError] = useState('');

  const [assetFormOpen, setAssetFormOpen] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState(null);

  const [liabilityFormOpen, setLiabilityFormOpen] = useState(false);

  const [selectedLiability, setSelectedLiability] = useState(null);

  const [paymentFormOpen, setPaymentFormOpen] = useState(false);

  const [paymentHistoryOpen, setPaymentHistoryOpen] = useState(false);

  const [receivableLoanFormOpen, setReceivableLoanFormOpen] = useState(false);

  const [selectedReceivableLoan, setSelectedReceivableLoan] = useState(null);

  const [receivableLoanPaymentOpen, setReceivableLoanPaymentOpen] = useState(false);

  const [receivableLoanPaymentHistoryOpen, setReceivableLoanPaymentHistoryOpen] = useState(false);

  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);

  const visibleTabs = useMemo(() => {
    const tabs = [
      {
        key: TABS.OVERVIEW,
        label: t('businessValue.overview'),
        icon: '◈',
      },
    ];

    if (canViewAssets) {
      tabs.push({
        key: TABS.ASSETS,
        label: t('businessValue.assets'),
        icon: '🏢',
      });
    }

    if (canViewReceivableLoans) {
      tabs.push({
        key: TABS.RECEIVABLE_LOANS,
        label: t('businessValue.receivableLoans'),
        icon: '🤝',
      });
    }

    if (canViewLiabilities) {
      tabs.push({
        key: TABS.LIABILITIES,
        label: t('businessValue.liabilities'),
        icon: '💳',
      });
    }

    return tabs;
  }, [canViewAssets, canViewLiabilities, canViewReceivableLoans]);

  useEffect(() => {
    const requestedTab = new URLSearchParams(location.search).get('tab');
    if (requestedTab && visibleTabs.some((tab) => tab.key === requestedTab)) {
      setActiveTab(requestedTab);
    }
  }, [location.search, visibleTabs]);

  const loadBusinessValue = useCallback(
    async ({
      nextPreset = appliedPreset,
      nextComponents = appliedComponents,
      showLoader = true,
    } = {}) => {
      if (!canViewBusinessValue) return;

      try {
        if (showLoader) {
          setSummaryLoading(true);
        }

        setPageError('');

        const result = await fetchBusinessValue({
          preset: nextPreset,
          components: nextComponents,
          ...serviceScope,
        });

        setBusinessValueData(result);
      } catch (error) {
        setPageError(error.message || t('businessValue.businessValueLoadFailed'));
      } finally {
        if (showLoader) {
          setSummaryLoading(false);
        }
      }
    },
    [appliedComponents, appliedPreset, canViewBusinessValue, serviceScope]
  );

  const loadAssets = useCallback(
    async ({ showLoader = true } = {}) => {
      if (!canViewAssets) return;

      try {
        if (showLoader) {
          setAssetsLoading(true);
        }

        const result = await fetchBusinessAssets({
          includeInactive: true,
          page: 1,
          limit: 500,
          ...serviceScope,
        });

        setAssets(result.assets || []);
      } catch (error) {
        setPageError(error.message || t('businessValue.assetsLoadFailed'));
      } finally {
        if (showLoader) {
          setAssetsLoading(false);
        }
      }
    },
    [canViewAssets, serviceScope]
  );

  const loadCategories = useCallback(async () => {
    if (!canViewAssets) return;

    try {
      const result = await fetchBusinessAssetCategories({
        includeInactive: true,
        ...serviceScope,
      });

      setCategories(sortBusinessAssetCategories(result.categories || []));
    } catch (error) {
      setPageError(error.message || t('businessValue.assetCategoriesLoadFailed'));
    }
  }, [canViewAssets, serviceScope]);

  const loadAssetTitles = useCallback(async () => {
    if (!canViewAssets) return;

    try {
      const result = await fetchAssetTitles(serviceScope);

      setAssetTitles(result.titles || []);
    } catch (error) {
      setPageError(error.message || t('businessValue.assetTitlesLoadFailed'));
    }
  }, [canViewAssets, serviceScope]);

  const loadReceivableLoans = useCallback(
    async ({ showLoader = true } = {}) => {
      if (!canViewReceivableLoans) return;

      try {
        if (showLoader) {
          setReceivableLoansLoading(true);
        }

        const result = await fetchBusinessReceivableLoans({
          includeClosed: true,
          page: 1,
          limit: 500,
          ...serviceScope,
        });

        setReceivableLoans(result.loans || []);
      } catch (error) {
        setPageError(error.message || t('businessValue.receivableLoansLoadFailed'));
      } finally {
        if (showLoader) {
          setReceivableLoansLoading(false);
        }
      }
    },
    [canViewReceivableLoans, serviceScope]
  );

  const loadLiabilities = useCallback(
    async ({ showLoader = true } = {}) => {
      if (!canViewLiabilities) return;

      try {
        if (showLoader) {
          setLiabilitiesLoading(true);
        }

        const result = await fetchBusinessLiabilities({
          includeClosed: true,
          page: 1,
          limit: 500,
          ...serviceScope,
        });

        setLiabilities(result.liabilities || []);
      } catch (error) {
        setPageError(error.message || t('businessValue.liabilitiesLoadFailed'));
      } finally {
        if (showLoader) {
          setLiabilitiesLoading(false);
        }
      }
    },
    [canViewLiabilities, serviceScope]
  );

  const loadLiabilityTitles = useCallback(async () => {
    if (!canViewLiabilities) return;

    try {
      const result = await fetchLiabilityTitles(serviceScope);

      setLiabilityTitles(result.titles || []);
    } catch (error) {
      setPageError(error.message || t('businessValue.liabilityTitlesLoadFailed'));
    }
  }, [canViewLiabilities, serviceScope]);

  const loadInitialData = useCallback(async () => {
    setPageError('');

    const tasks = [];

    if (canViewBusinessValue) {
      tasks.push(
        loadBusinessValue({
          nextPreset: BUSINESS_VALUE_PRESETS.COMPLETE,
          nextComponents: defaultCompleteComponents,
        })
      );
    }

    if (canViewAssets) {
      tasks.push(loadAssets());
      tasks.push(loadCategories());
      tasks.push(loadAssetTitles());
    }

    if (canViewReceivableLoans) {
      tasks.push(loadReceivableLoans());
    }

    if (canViewLiabilities) {
      tasks.push(loadLiabilities());
      tasks.push(loadLiabilityTitles());
    }

    await Promise.all(tasks);
  }, [
    canViewAssets,
    canViewBusinessValue,
    canViewLiabilities,
    canViewReceivableLoans,
    loadReceivableLoans,
    loadAssetTitles,
    loadAssets,
    loadBusinessValue,
    loadCategories,
    loadLiabilities,
    loadLiabilityTitles,
    defaultCompleteComponents,
  ]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const handlePresetChange = (nextPreset) => {
    setPreset(nextPreset);

    if (nextPreset === BUSINESS_VALUE_PRESETS.CUSTOM) {
      return;
    }

    setSelectedComponents(getPresetComponents(nextPreset, serviceScope));
  };

  const handleComponentsChange = (nextComponents) => {
    setSelectedComponents(nextComponents);
    setPreset(BUSINESS_VALUE_PRESETS.CUSTOM);
  };

  const handleApplyFilters = async () => {
    if (!selectedComponents.length) {
      setPageError(t('businessValue.selectAtLeastOne'));
      return;
    }

    setAppliedPreset(preset);
    setAppliedComponents(selectedComponents);

    await loadBusinessValue({
      nextPreset: preset,
      nextComponents: selectedComponents,
    });
  };

  const openNewAssetForm = () => {
    setSelectedAsset(null);
    setAssetFormOpen(true);
  };

  const openEditAssetForm = (asset) => {
    setSelectedAsset(asset);
    setAssetFormOpen(true);
  };

  const handleAssetSaved = async () => {
    await Promise.all([
      loadAssets({
        showLoader: false,
      }),
      loadBusinessValue({
        showLoader: false,
      }),
    ]);
  };

  const handleAssetDeleted = async (assetId) => {
    setAssets((current) => current.filter((asset) => asset._id !== assetId));

    await loadBusinessValue({
      showLoader: false,
    });
  };

  const openNewLiabilityForm = () => {
    setSelectedLiability(null);
    setLiabilityFormOpen(true);
  };

  const openEditLiabilityForm = (liability) => {
    setSelectedLiability(liability);
    setLiabilityFormOpen(true);
  };

  const handleLiabilitySaved = async () => {
    await Promise.all([
      loadLiabilities({
        showLoader: false,
      }),
      loadBusinessValue({
        showLoader: false,
      }),
    ]);

    setPaymentFormOpen(false);
    setPaymentHistoryOpen(false);

    setSelectedLiability(null);
  };

  const handleLiabilityDeleted = async (liabilityId) => {
    setLiabilities((current) => current.filter((liability) => liability._id !== liabilityId));

    await loadBusinessValue({
      showLoader: false,
    });
  };

  const openNewReceivableLoanForm = () => {
    setSelectedReceivableLoan(null);
    setReceivableLoanFormOpen(true);
  };

  const openEditReceivableLoanForm = (loan) => {
    setSelectedReceivableLoan(loan);
    setReceivableLoanFormOpen(true);
  };

  const openReceivableLoanPayment = (loan) => {
    setSelectedReceivableLoan(loan);
    setReceivableLoanPaymentOpen(true);
  };

  const openReceivableLoanPaymentHistory = (loan) => {
    setSelectedReceivableLoan(loan);
    setReceivableLoanPaymentHistoryOpen(true);
  };

  const handleReceivableLoanChanged = async () => {
    await Promise.all([
      loadReceivableLoans({
        showLoader: false,
      }),
      loadBusinessValue({
        showLoader: false,
      }),
    ]);

    setReceivableLoanFormOpen(false);
    setReceivableLoanPaymentOpen(false);
    setReceivableLoanPaymentHistoryOpen(false);
    setSelectedReceivableLoan(null);
  };

  const handleReceivableLoanDeleted = async (loanId) => {
    setReceivableLoans((current) => current.filter((loan) => loan._id !== loanId));

    await loadBusinessValue({
      showLoader: false,
    });
  };

  const openPaymentForm = (liability) => {
    setSelectedLiability(liability);
    setPaymentFormOpen(true);
  };

  const openPaymentHistory = (liability) => {
    setSelectedLiability(liability);
    setPaymentHistoryOpen(true);
  };

  const handleCategoriesChanged = async () => {
    await loadCategories();
  };

  const activeCategories = useMemo(
    () => getActiveBusinessAssetCategories(categories),
    [categories]
  );

  if (!canViewBusinessValue && !canViewAssets && !canViewLiabilities && !canViewReceivableLoans) {
    return <AccessDenied />;
  }

  return (
    <div className="min-h-full bg-slate-50">
      <div className="mx-auto max-w-[1500px] space-y-3 px-2.5 pb-2.5 pt-0 sm:px-4 sm:pb-4 lg:px-5 lg:pb-5">
        {pageError && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
            <span>{pageError}</span>

            <button
              type="button"
              onClick={() => setPageError('')}
              className="shrink-0 text-red-500 hover:text-red-700"
            >
              ✕
            </button>
          </div>
        )}

        <div className="sticky top-0 z-20 rounded-2xl border border-gray-200 bg-white/95 p-1.5 shadow-sm backdrop-blur-md">
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
            {visibleTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`
                  flex h-10 min-w-0 items-center justify-center gap-2
                  rounded-xl px-2 text-xs font-black transition
                  sm:text-sm
                  ${
                    activeTab === tab.key
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md'
                      : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                  }
                `}
              >
                <span>{tab.icon}</span>

                <span className="truncate">{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        {activeTab === TABS.OVERVIEW && (
          <div className="space-y-3">
            {canViewBusinessValue && (
              <>
                <BusinessValueTopBar
                  data={businessValueData}
                  preset={preset}
                  selectedComponents={selectedComponents}
                  loading={summaryLoading}
                  availableComponentKeys={availableComponentKeys}
                  presetOptions={presetOptions}
                  onPresetChange={handlePresetChange}
                  onComponentsChange={handleComponentsChange}
                  onApply={handleApplyFilters}
                  onRefresh={() =>
                    loadBusinessValue({
                      showLoader: true,
                    })
                  }
                />

                <BusinessValueSummary
                  data={businessValueData}
                  loading={summaryLoading}
                  selectedComponents={appliedComponents}
                />
              </>
            )}

            <QuickManagement
              canViewAssets={canViewAssets}
              canViewLiabilities={canViewLiabilities}
              canViewReceivableLoans={canViewReceivableLoans}
              assetsCount={assets.length}
              liabilitiesCount={liabilities.length}
              receivableLoansCount={receivableLoans.length}
              categoriesCount={categories.length}
              onAssets={() => setActiveTab(TABS.ASSETS)}
              onLiabilities={() => setActiveTab(TABS.LIABILITIES)}
              onReceivableLoans={() => setActiveTab(TABS.RECEIVABLE_LOANS)}
              onCategories={() => setCategoryManagerOpen(true)}
            />
          </div>
        )}

        {activeTab === TABS.ASSETS && canViewAssets && (
          <BusinessAssetList
            assets={assets}
            loading={assetsLoading}
            onAdd={openNewAssetForm}
            onEdit={openEditAssetForm}
            onDeleted={handleAssetDeleted}
            onChanged={handleAssetSaved}
            sourceHistoryAsset={sourceHistoryAsset}
            sourceHistoryTransactionId={historyTransactionId}
            onCloseSourceHistory={() => navigate(location.state?.returnTo || '/travel/accounts')}
            moduleScope={serviceScope.moduleScope}
          />
        )}

        {activeTab === TABS.RECEIVABLE_LOANS && canViewReceivableLoans && (
          <BusinessReceivableLoanList
            loans={receivableLoans}
            loading={receivableLoansLoading}
            onAdd={openNewReceivableLoanForm}
            onEdit={openEditReceivableLoanForm}
            onReceive={openReceivableLoanPayment}
            onHistory={openReceivableLoanPaymentHistory}
            onDeleted={handleReceivableLoanDeleted}
            moduleScope={serviceScope.moduleScope}
          />
        )}

        {activeTab === TABS.LIABILITIES && canViewLiabilities && (
          <BusinessLiabilityList
            liabilities={liabilities}
            loading={liabilitiesLoading}
            onAdd={openNewLiabilityForm}
            onEdit={openEditLiabilityForm}
            onDeleted={handleLiabilityDeleted}
            onPay={openPaymentForm}
            onHistory={openPaymentHistory}
            moduleScope={serviceScope.moduleScope}
          />
        )}
      </div>

      {businessSourceOrigin && ((businessSourceOrigin === 'travel_business_liability_payment' && canViewLiabilities) || (businessSourceOrigin.startsWith('travel_business_receivable_loan') && canViewReceivableLoans)) && <TravelBusinessSource origin={businessSourceOrigin} sourceId={sourceId} journalId={sourceJournalId} onClose={() => {
        const returnTo = location.state?.returnTo;
        navigate(typeof returnTo === 'string' && /^\/travel\/accounts(?:[/?]|$)/.test(returnTo) ? returnTo : '/travel/accounts');
      }} />}
      {assetJournalId && canViewAssets && <TravelAssetSource journalId={assetJournalId} onClose={() => {
        const returnTo = location.state?.returnTo;
        navigate(typeof returnTo === 'string' && /^\/travel\/accounts(?:[/?]|$)/.test(returnTo) ? returnTo : '/travel/accounts');
      }} onHistory={(assetId, transactionId) => navigate('/travel/business-value?tab=assets&historyAssetId=' + assetId + '&historyTransactionId=' + transactionId, { state: location.state })} />}

      <BusinessAssetForm
        isOpen={assetFormOpen}
        asset={selectedAsset}
        categories={activeCategories}
        titles={assetTitles}
        onClose={() => {
          setAssetFormOpen(false);
          setSelectedAsset(null);
        }}
        onSaved={handleAssetSaved}
        onManageCategories={() => {
          setAssetFormOpen(false);
          setCategoryManagerOpen(true);
        }}
        moduleScope={serviceScope.moduleScope}
      />

      <BusinessLiabilityForm
        isOpen={liabilityFormOpen}
        liability={selectedLiability}
        titles={liabilityTitles}
        onClose={() => {
          setLiabilityFormOpen(false);
          setSelectedLiability(null);
        }}
        onSaved={handleLiabilitySaved}
        moduleScope={serviceScope.moduleScope}
      />

      <BusinessLiabilityPaymentForm
        isOpen={paymentFormOpen}
        liability={selectedLiability}
        onClose={() => {
          setPaymentFormOpen(false);
          setSelectedLiability(null);
        }}
        onSaved={handleLiabilitySaved}
        moduleScope={serviceScope.moduleScope}
      />

      <BusinessLiabilityPaymentHistory
        isOpen={paymentHistoryOpen}
        liability={selectedLiability}
        onClose={() => {
          setPaymentHistoryOpen(false);
          setSelectedLiability(null);
        }}
        onChanged={handleLiabilitySaved}
        moduleScope={serviceScope.moduleScope}
      />

      <BusinessReceivableLoanForm
        isOpen={receivableLoanFormOpen}
        loan={selectedReceivableLoan}
        onClose={() => {
          setReceivableLoanFormOpen(false);
          setSelectedReceivableLoan(null);
        }}
        onSaved={handleReceivableLoanChanged}
        moduleScope={serviceScope.moduleScope}
      />

      <BusinessReceivableLoanPaymentForm
        isOpen={receivableLoanPaymentOpen}
        loan={selectedReceivableLoan}
        onClose={() => {
          setReceivableLoanPaymentOpen(false);
          setSelectedReceivableLoan(null);
        }}
        onReceived={handleReceivableLoanChanged}
        moduleScope={serviceScope.moduleScope}
      />

      <BusinessReceivableLoanPaymentHistory
        isOpen={receivableLoanPaymentHistoryOpen}
        loan={selectedReceivableLoan}
        onClose={() => {
          setReceivableLoanPaymentHistoryOpen(false);
          setSelectedReceivableLoan(null);
        }}
        onChanged={handleReceivableLoanChanged}
        moduleScope={serviceScope.moduleScope}
      />

      <AssetCategoryManager
        isOpen={categoryManagerOpen}
        onClose={() => setCategoryManagerOpen(false)}
        onChanged={handleCategoriesChanged}
        moduleScope={serviceScope.moduleScope}
      />
    </div>
  );
};

const QuickManagement = ({
  canViewAssets,
  canViewLiabilities,
  canViewReceivableLoans,
  assetsCount,
  liabilitiesCount,
  receivableLoansCount,
  categoriesCount,
  onAssets,
  onLiabilities,
  onReceivableLoans,
  onCategories,
}) => {
  if (!canViewAssets && !canViewLiabilities && !canViewReceivableLoans) {
    return null;
  }

  return (
    <section className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {canViewAssets && (
        <ManagementCard
          title={t('businessValue.manageAssets')}
          description={t('businessValue.manageAssetsDescription')}
          value={assetsCount}
          icon="🏢"
          gradient="from-indigo-600 to-blue-600"
          onClick={onAssets}
        />
      )}

      {canViewReceivableLoans && (
        <ManagementCard
          title={t('businessValue.manageReceivableLoans')}
          description={t('businessValue.manageReceivableLoansDescription')}
          value={receivableLoansCount}
          icon="🤝"
          gradient="from-emerald-600 to-cyan-600"
          onClick={onReceivableLoans}
        />
      )}

      {canViewLiabilities && (
        <ManagementCard
          title={t('businessValue.manageLiabilities')}
          description={t('businessValue.manageLiabilitiesDescription')}
          value={liabilitiesCount}
          icon="💳"
          gradient="from-rose-600 to-orange-500"
          onClick={onLiabilities}
        />
      )}

      {canViewAssets && (
        <ManagementCard
          title={t('businessValue.manageAssetCategories')}
          description={t('businessValue.manageCategoriesDescription')}
          value={categoriesCount}
          icon="🗂️"
          gradient="from-violet-600 to-fuchsia-600"
          onClick={onCategories}
        />
      )}
    </section>
  );
};

const ManagementCard = ({ title, description, value, icon, gradient, onClick }) => {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative min-h-[105px] overflow-hidden rounded-2xl border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
    >
      <div className={`absolute left-0 top-0 h-full w-1.5 bg-gradient-to-b ${gradient}`} />

      <div className="flex items-start gap-3 pl-1">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${gradient} text-lg text-white shadow-sm`}
        >
          {icon}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="truncate text-sm font-black text-gray-800">{title}</h3>

            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-black text-gray-600">
              {Number(value || 0).toLocaleString()}
            </span>
          </div>

          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-gray-500">{description}</p>
        </div>

        <span className="self-center text-gray-300 transition group-hover:translate-x-1 group-hover:text-indigo-500">
          →
        </span>
      </div>
    </button>
  );
};

const AccessDenied = () => {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <div className="max-w-md rounded-3xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <div className="text-5xl">🔐</div>

        <h1 className="mt-4 text-xl font-black text-gray-800">{t('businessValue.accessDenied')}</h1>

        <p className="mt-2 text-sm text-gray-500">{t('businessValue.accessDeniedDescription')}</p>
      </div>
    </div>
  );
};

export default BusinessValuePage;

function TravelAssetSource({ journalId, onClose, onHistory }) {
  const [source, setSource] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    fetchTravelAssetTransactionSource(journalId).then(value => { if (active) setSource(value); }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [journalId]);
  return <div role="dialog" aria-modal="true" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4">
    <div className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-5 shadow-xl">
      <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{source ? 'Asset ' + source.transaction.transactionType : 'Original Asset Transaction'}</h2><button onClick={onClose}>{t('travel.common.close')}</button></div>
      {error && <p role="alert" className="my-3 text-red-700">{error}</p>}
      {!source && !error && <p>{t('travel.common.loading')}</p>}
      {source && <><h3 className="mt-3 font-semibold">{source.asset.name}</h3><dl className="my-3 grid grid-cols-2 gap-2 text-sm">
        <dt>Date</dt><dd>{new Date(source.transaction.transactionDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })}</dd>
        <dt>Quantity</dt><dd>{source.transaction.quantity}</dd><dt>Unit amount</dt><dd>{formatAssetAmount(source.transaction.unitAmount)}</dd>
        <dt>Total</dt><dd>{formatAssetAmount(source.transaction.totalAmount)}</dd><dt>Account</dt><dd>{source.transaction.paymentAccountId?.name || source.transaction.counterpartyAccountId?.name || '-'}</dd>
        <dt>Payment method</dt><dd>{source.transaction.paymentMethod}</dd><dt>Notes</dt><dd>{source.transaction.notes || '-'}</dd>
      </dl><p className="text-sm text-slate-600">{source.restriction}</p><button className="mt-4 rounded-lg border px-3 py-2" onClick={() => onHistory(source.asset._id, source.transaction._id)}>{t('businessValue.assetHistory')}</button></>}
    </div>
  </div>;
}

function TravelBusinessSource({ origin, sourceId, journalId, onClose }) {
  const [source, setSource] = useState(null);
  const [error, setError] = useState('');
  const liability = origin === 'travel_business_liability_payment';
  const repayment = origin === 'travel_business_receivable_loan_payment';
  useEffect(() => {
    let active = true;
    const load = async () => {
      const scope = { moduleScope: 'travel' };
      if (liability || repayment) {
        const result = await (liability ? fetchLiabilityPaymentHistory(sourceId, scope) : fetchBusinessReceivableLoanPaymentHistory(sourceId, scope));
        const data = result.data || result;
        const payment = (data.payments || []).find(row => String(row.journalEntryId?._id || row.journalEntryId) === journalId && !row.isReversed);
        if (!payment) throw new Error('Original active payment could not be found in the saved history.');
        return { title: (data.liability || data.loan)?.title, date: payment.paymentDate, amount: payment.amount, account: payment.accountId?.name, notes: payment.note };
      }
      const result = await fetchBusinessReceivableLoanById(sourceId, scope);
      const loan = result.loan || result.data?.loan || result.data;
      if (!loan || loan.isDeleted) throw new Error('Original receivable loan could not be found.');
      return { title: loan.title, date: loan.startDate, amount: loan.originalAmount, notes: loan.notes, borrower: loan.borrowerName };
    };
    load().then(value => { if (active) setSource(value); }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [liability, repayment, sourceId, journalId]);
  return <div role="dialog" aria-modal="true" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4"><div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
    <div className="flex items-center justify-between"><h2 className="font-bold">{liability ? 'Liability Payment' : repayment ? 'Receivable Loan Repayment' : 'Receivable Loan'}</h2><button onClick={onClose}>{t('travel.common.close')}</button></div>
    {error && <p role="alert" className="my-3 text-red-700">{error}</p>}{!source && !error && <p>{t('travel.common.loading')}</p>}
    {source && <><h3 className="mt-3 font-bold">{source.title}</h3><dl className="my-3 grid grid-cols-2 gap-2 text-sm"><dt>Date</dt><dd>{new Date(source.date).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })}</dd><dt>Amount</dt><dd>{formatAssetAmount(source.amount)}</dd>{source.account && <><dt>Account</dt><dd>{source.account}</dd></>}{source.borrower && <><dt>Borrower</dt><dd>{source.borrower}</dd></>}<dt>Notes</dt><dd>{source.notes || '-'}</dd></dl><p className="text-sm text-slate-600">Use the existing {liability ? 'liability payment history' : repayment ? 'receivable loan payment history' : 'receivable loan'} correction actions and applicable permissions.</p></>}
  </div></div>;
}
