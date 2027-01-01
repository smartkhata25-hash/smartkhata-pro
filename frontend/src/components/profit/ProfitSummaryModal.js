import React, { useEffect, useRef, useState } from 'react';

import ProfitDetailDrawer from './ProfitDetailDrawer';

import {
  getProfitSummary,
  getSalesBreakdown,
  getExpenseBreakdown,
  getCogsBreakdown,
  getProductProfitability,
} from '../../services/profitService';

import {
  fetchInvoiceFormOptions,
  getCachedInvoiceFormOptions,
} from '../../services/invoiceFormOptionsService';

import { getCategories } from '../../services/categoryService';

import ProductDropdown from '../ProductDropdown';
import CategoryDropdown from '../CategoryDropdown';

import { t } from '../../i18n/i18n';
import { useTradingLocal } from '../../offline/tradingData';

const ProfitSummaryModal = ({ isOpen, onClose }) => {
  const local = useTradingLocal();
  const drawerRequestIdRef = useRef(0);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTitle, setDrawerTitle] = useState('');
  const [drawerType, setDrawerType] = useState('');
  const [drawerData, setDrawerData] = useState([]);
  const [loading, setLoading] = useState(false);

  const [quickFilter, setQuickFilter] = useState('this_month');
  const [summaryResult, setSummaryResult] = useState({ key: '', data: null, failed: false });

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);

  const [selectedProduct, setSelectedProduct] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const awaitingCustomDates = quickFilter === 'custom' && (!startDate || !endDate);

  // A result is shown only for the filters it was requested with.
  const summaryKey = [quickFilter, startDate, endDate, selectedProduct, selectedCategory].join('|');
  const currentSummary = summaryResult.key === summaryKey ? summaryResult : null;
  const summaryData = currentSummary?.data || null;
  const summaryFailed = Boolean(currentSummary?.failed);

  useEffect(() => {
    if (!isOpen) {
      setDrawerOpen(false);
      setDrawerData([]);
      setDrawerTitle('');
      setDrawerType('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || awaitingCustomDates) {
      return undefined;
    }

    let cancelled = false;

    const loadSummary = async () => {
      try {
        const response = await getProfitSummary({
          filterType: quickFilter,
          startDate,
          endDate,
          productId: selectedProduct,
          categoryId: selectedCategory,
        });

        if (cancelled) {
          return;
        }

        const data = response?.data || null;
        setSummaryResult({ key: summaryKey, data, failed: !data });
      } catch (error) {
        if (cancelled) {
          return;
        }

        console.error('Profit summary load failed:', error);
        setSummaryResult({ key: summaryKey, data: null, failed: true });
      }
    };

    loadSummary();

    return () => {
      cancelled = true;
    };
  }, [
    quickFilter,
    isOpen,
    selectedProduct,
    selectedCategory,
    startDate,
    endDate,
    awaitingCustomDates,
    summaryKey,
  ]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let cancelled = false;

    const cachedOptions = getCachedInvoiceFormOptions();

    if (cachedOptions?.products?.length && !cancelled) {
      setProducts(cachedOptions.products);
    }

    const loadFilters = async () => {
      try {
        const [optionsResult, categoriesResult] = await Promise.allSettled([
          fetchInvoiceFormOptions(),
          getCategories(),
        ]);

        if (cancelled) {
          return;
        }

        if (optionsResult.status === 'fulfilled') {
          setProducts(
            Array.isArray(optionsResult.value?.products) ? optionsResult.value.products : []
          );
        }

        if (categoriesResult.status === 'fulfilled') {
          setCategories(Array.isArray(categoriesResult.value) ? categoriesResult.value : []);
        }
      } catch (error) {
        console.error('Profit filter options load failed:', error);
      }
    };

    loadFilters();

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    setDrawerOpen(false);
    setDrawerData([]);
    setDrawerTitle('');
    setDrawerType('');

    return () => {
      // Ignore a detail request that belongs to the previous filters or a closed modal.
      drawerRequestIdRef.current += 1;
    };
  }, [quickFilter, selectedProduct, selectedCategory, startDate, endDate]);

  if (!isOpen) {
    return null;
  }

  const isProductMode = Boolean(selectedProduct || selectedCategory);

  const getActiveFilters = () => ({
    filterType: quickFilter,
    startDate,
    endDate,
    productId: selectedProduct,
    categoryId: selectedCategory,
  });

  const openDrawer = async (type) => {
    if (awaitingCustomDates) {
      return;
    }

    const requestId = ++drawerRequestIdRef.current;

    try {
      setLoading(true);
      setDrawerOpen(true);
      setDrawerData([]);
      setDrawerType(type);

      const activeFilters = getActiveFilters();

      let response = null;

      if (type === 'sales') {
        setDrawerTitle(t('reports.salesBreakdown'));
        response = await getSalesBreakdown(activeFilters);
      }

      if (type === 'expense') {
        setDrawerTitle(t('reports.expenseBreakdown'));

        response = await getExpenseBreakdown({
          filterType: activeFilters.filterType,
          startDate: activeFilters.startDate,
          endDate: activeFilters.endDate,
        });
      }

      if (type === 'cogs') {
        setDrawerTitle(t('reports.cogsBreakdown'));
        response = await getCogsBreakdown(activeFilters);
      }

      if (type === 'products') {
        setDrawerTitle(t('reports.productProfitability'));
        response = await getProductProfitability(activeFilters);
      }

      if (requestId !== drawerRequestIdRef.current) {
        return;
      }

      setDrawerData(Array.isArray(response?.data) ? response.data : []);
    } catch (error) {
      if (requestId !== drawerRequestIdRef.current) {
        return;
      }

      console.error('Profit detail load failed:', error);

      setDrawerData([]);

      alert(t('alerts.detailLoadFailed'));
    } finally {
      if (requestId === drawerRequestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const clearFilters = () => {
    setSelectedProduct('');
    setSelectedCategory('');
    setQuickFilter('this_month');
    setStartDate('');
    setEndDate('');

    setDrawerOpen(false);
    setDrawerData([]);
    setDrawerTitle('');
    setDrawerType('');
  };

  const emptyValue = awaitingCustomDates || summaryFailed ? '—' : '...';

  const Row = ({ label, value, color = 'text-gray-800', clickable = false, onClick }) => (
    <button
      type="button"
      disabled={!clickable}
      onClick={onClick}
      className={`w-full flex items-center justify-between py-3 border-b border-gray-100 transition ${
        clickable ? 'hover:bg-gray-50 cursor-pointer' : 'cursor-default'
      }`}
    >
      <span className="text-sm font-medium text-gray-600">{label}</span>

      <span className={`text-sm font-bold ${color}`}>
        {summaryData ? Number(value || 0).toFixed(0) : emptyValue}
      </span>
    </button>
  );

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center px-2 py-3 sm:p-4 overflow-hidden">
        <style>{`
          .profit-summary-modal,
          .profit-summary-modal *,
          .profit-summary-modal *::before,
          .profit-summary-modal *::after {
            box-sizing: border-box;
          }

          @media (max-width: 767px) {
            .profit-summary-modal {
              width: calc(100vw - 16px) !important;
              max-width: calc(100vw - 16px) !important;
              max-height: calc(100dvh - 20px) !important;
              overflow-y: auto !important;
              overflow-x: hidden !important;
            }

            .profit-summary-header {
              padding-left: 16px !important;
              padding-right: 16px !important;
            }

            .profit-summary-section {
              padding-left: 16px !important;
              padding-right: 16px !important;
            }

            .profit-summary-control {
              width: 100% !important;
              max-width: 100% !important;
              min-width: 0 !important;
              height: 42px !important;
              min-height: 42px !important;
              padding: 6px 10px !important;
              font-size: 14px !important;
              line-height: 20px !important;
              color: #0f172a !important;
              background-color: #ffffff !important;
              border: 1px solid #cbd5e1 !important;
              border-radius: 8px !important;
            }

            select.profit-summary-control {
              height: 42px !important;
              min-height: 42px !important;
              padding-top: 5px !important;
              padding-bottom: 5px !important;
              -webkit-appearance: menulist !important;
              appearance: auto !important;
            }

            .profit-summary-filter-grid {
              display: grid !important;
              grid-template-columns: minmax(0, 1fr) !important;
              gap: 10px !important;
            }

            .profit-summary-filter-box {
              width: 100% !important;
              max-width: 100% !important;
              min-width: 0 !important;
            }

            .profit-summary-clear {
              width: 100% !important;
              min-height: 42px !important;
            }

            .profit-summary-custom-dates {
              grid-template-columns: minmax(0, 1fr) !important;
              gap: 8px !important;
            }

            .profit-summary-rows {
              padding: 16px !important;
            }
          }

          @media (max-width: 380px) {
            .profit-summary-modal {
              width: calc(100vw - 10px) !important;
              max-width: calc(100vw - 10px) !important;
            }

            .profit-summary-header,
            .profit-summary-section {
              padding-left: 14px !important;
              padding-right: 14px !important;
            }

            .profit-summary-control {
              font-size: 13px !important;
            }
          }
        `}</style>

        <div className="profit-summary-modal bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-fadeIn">
          {/* ================= HEADER ================= */}
          <div className="profit-summary-header flex items-center justify-between px-6 py-4 border-b border-gray-200">
            <h2 className="min-w-0 text-lg font-bold text-gray-800">{t('reports.profitSummary')}</h2>

            <button
              type="button"
              onClick={onClose}
              className="flex-shrink-0 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 transition"
              aria-label="Close"
              title="Close"
            >
              ✕
            </button>
          </div>

          {/* ================= QUICK FILTER ================= */}
          <div className="profit-summary-section px-6 pt-4">
            <select
              value={quickFilter}
              onChange={(e) => {
                const value = e.target.value;

                setQuickFilter(value);

                if (value !== 'custom') {
                  setStartDate('');
                  setEndDate('');
                }
              }}
              className="profit-summary-control w-full border rounded-lg px-3 py-2 text-sm outline-none"
            >
              <option value="all_time">{t('date.allTime')}</option>

              <option value="today">{t('date.today')}</option>

              <option value="this_month">{t('date.thisMonth')}</option>

              <option value="last_month">{t('date.lastMonth')}</option>

              <option value="this_year">{t('date.thisYear')}</option>

              <option value="last_year">{t('date.lastYear')}</option>

              <option value="custom">{t('date.custom')}</option>
            </select>

            {quickFilter === 'custom' && (
              <div className="profit-summary-custom-dates grid grid-cols-2 gap-3 mt-3">
                <input
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="profit-summary-control border rounded-lg px-3 py-2 text-sm outline-none"
                />

                <input
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="profit-summary-control border rounded-lg px-3 py-2 text-sm outline-none"
                />
              </div>
            )}
          </div>

          {/* ================= PRODUCT / CATEGORY FILTERS ================= */}
          <div className="profit-summary-section px-6 pt-4">
            <div className="profit-summary-filter-grid grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <div className="profit-summary-filter-box min-w-0 border border-gray-300 rounded-xl px-2 py-1 bg-white shadow-sm">
                <ProductDropdown
                  productList={products}
                  value={products.find((product) => product._id === selectedProduct)?.name || ''}
                  onSelect={(product) => {
                    setSelectedProduct(product?._id || '');
                  }}
                  onChange={(value) => {
                    if (!value.trim()) {
                      setSelectedProduct('');
                    }
                  }}
                  showAddOption={false}
                />
              </div>

              <div className="profit-summary-filter-box min-w-0 border border-gray-300 rounded-xl px-2 py-1 bg-white shadow-sm">
                <CategoryDropdown
                  categories={categories}
                  value={
                    categories.find((category) => category._id === selectedCategory)?.name || ''
                  }
                  onSelect={(category) => {
                    setSelectedCategory(category?._id || '');
                  }}
                />
              </div>

              <button
                type="button"
                onClick={clearFilters}
                className="profit-summary-clear h-full rounded-xl text-white text-sm font-semibold shadow-md transition hover:scale-[1.02] active:scale-[0.98]"
                style={{
                  background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #d946ef 100%)',
                  minHeight: '44px',
                }}
              >
                {t('clear')}
              </button>
            </div>
          </div>

          {/* ================= SUMMARY ROWS ================= */}
          <div className="profit-summary-rows p-6 space-y-1">
            {summaryFailed && (
              <p role="alert" className="pb-2 text-sm text-red-600">
                {t(local ? 'common.needsInternet' : 'alerts.detailLoadFailed')}
              </p>
            )}

            <Row
              label={t('reports.totalSales')}
              value={summaryData?.totalSales}
              clickable
              onClick={() => openDrawer('sales')}
            />

            <Row
              label={t('reports.cogs')}
              value={summaryData?.cogs}
              color="text-red-500"
              clickable
              onClick={() => openDrawer('cogs')}
            />

            <Row
              label={t('reports.grossProfit')}
              value={summaryData?.grossProfit}
              color="text-blue-600"
            />

            {!isProductMode && (
              <>
                <Row
                  label={t('reports.expenses')}
                  value={summaryData?.operatingExpenses}
                  color="text-orange-500"
                  clickable
                  onClick={() => openDrawer('expense')}
                />

                <Row
                  label={t('reports.netProfit')}
                  value={summaryData?.netProfit}
                  color={Number(summaryData?.netProfit || 0) >= 0 ? 'text-green-600' : 'text-red-600'}
                />
              </>
            )}

            <Row
              label={t('reports.productProfitability')}
              value={summaryData?.netProfit}
              color="text-purple-600"
              clickable
              onClick={() => openDrawer('products')}
            />
          </div>
        </div>
      </div>

      <ProfitDetailDrawer
        isOpen={drawerOpen}
        onClose={() => {
          drawerRequestIdRef.current += 1;
          setDrawerOpen(false);
          setDrawerData([]);
        }}
        title={drawerTitle}
        type={drawerType}
        data={drawerData}
        loading={loading}
      />
    </>
  );
};

export default ProfitSummaryModal;
