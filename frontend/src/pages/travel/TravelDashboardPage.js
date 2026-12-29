import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useOutletContext } from 'react-router-dom';

import TravelQuickAction from '../../components/travel/dashboard/TravelQuickAction';
import TravelSummaryCard from '../../components/travel/dashboard/TravelSummaryCard';
import {
  EMPTY_TRAVEL_DASHBOARD_SUMMARY,
  travelFinancialSummaryCards,
  travelOperationalSummaryCards,
  travelQuickActions,
} from '../../components/travel/dashboard/travelDashboardConfig';
import { t } from '../../i18n/i18n';
import {
  fetchTravelDashboardSummary,
  hasFreshTravelDashboardCache,
} from '../../services/travelMasterService';
import { hasAnyPermission, hasPermission } from '../../utils/permissionHelper';
import TravelProfitSummaryModal from '../../components/travel/reports/TravelProfitSummaryModal';
import { TravelErrorModal } from '../../components/travel/master/TravelMasterUI';
import { formatTravelCurrencyAmount } from '../../utils/travelDisplay';

const formatDashboardValue = (value, format) => {
  if (value === null || value === undefined) {
    return '—';
  }

  const safeValue = Number(value || 0);

  if (format === 'currency') {
    return formatTravelCurrencyAmount(safeValue);
  }

  return safeValue.toLocaleString('en-GB');
};

const renderSummaryCards = (
  cards,
  summary,
  onCardClick,
  reminderSummary = null,
  onOpenReminderCenter = null
) => (
  <div className="grid grid-cols-1 gap-3 min-[390px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
    {cards.map((card) => (
      <TravelSummaryCard
        key={card.key}
        card={card}
        value={formatDashboardValue(summary[card.key], card.format)}
        onCardClick={onCardClick}
        reminderSummary={card.key === 'upcomingDepartures' ? reminderSummary : null}
        onOpenReminderCenter={card.key === 'upcomingDepartures' ? onOpenReminderCenter : null}
      />
    ))}
  </div>
);

const TravelDashboardPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const outletContext = useOutletContext() || {};
  const fetchTravelDashboardSummaryFromLayout = outletContext.fetchTravelDashboardSummary;
  const layoutTravelDashboardSummary = outletContext.travelDashboardSummary;
  const layoutTravelDashboardSummaryLoading = outletContext.travelDashboardSummaryLoading;
  const layoutTravelDashboardSummaryLoadedAt = outletContext.travelDashboardSummaryLoadedAt;
  const travelReminderSummary = outletContext.travelReminderSummary || {};
  const openTravelReminderCenter = outletContext.openTravelReminderCenter;
  const [summary, setSummary] = useState(EMPTY_TRAVEL_DASHBOARD_SUMMARY);
  const [loading, setLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [profitModalOpen, setProfitModalOpen] = useState(false);
  const activeLoadRef = useRef(true);
  const requestVersion = useRef(0);
  const handledRefreshSignalRef = useRef('');

  const loadSummary = useCallback(
    async (options = {}) => {
      const version = ++requestVersion.current;
      const current = () => activeLoadRef.current && version === requestVersion.current;
      try {
        setLoading(true);
        setPageError('');

        const data = fetchTravelDashboardSummaryFromLayout
          ? await fetchTravelDashboardSummaryFromLayout({
              forceRefresh: Boolean(options.forceRefresh),
            })
          : await fetchTravelDashboardSummary({
              forceRefresh: Boolean(options.forceRefresh),
            });

        if (!data) {
          throw new Error('Travel dashboard summary is unavailable');
        }

        if (current()) {
          setSummary({
            ...EMPTY_TRAVEL_DASHBOARD_SUMMARY,
            ...(data || {}),
          });
        }
      } catch (error) {
        console.error('Travel dashboard summary load failed:', error);

        if (current()) {
          setPageError(t('travel.dashboard.loadFailed'));
        }
      } finally {
        if (current()) {
          setLoading(false);
        }
      }
    },
    [fetchTravelDashboardSummaryFromLayout]
  );

  useEffect(() => {
    activeLoadRef.current = true;

    const refreshSignal =
      location.state?.refreshTravelDashboard || location.state?.travelDashboardRefreshAt || '';
    const shouldForceRefresh = Boolean(refreshSignal);
    const signalKey = shouldForceRefresh ? `${location.key}:${refreshSignal}` : location.key;

    if (shouldForceRefresh && handledRefreshSignalRef.current === signalKey) {
      return () => {
        activeLoadRef.current = false;
      };
    }

    if (shouldForceRefresh) {
      handledRefreshSignalRef.current = signalKey;
    }

    if (
      !shouldForceRefresh &&
      fetchTravelDashboardSummaryFromLayout &&
      layoutTravelDashboardSummaryLoadedAt &&
      hasFreshTravelDashboardCache()
    ) {
      return () => {
        activeLoadRef.current = false;
      };
    }

    loadSummary({ forceRefresh: shouldForceRefresh });

    return () => {
      activeLoadRef.current = false;
    };
  }, [
    fetchTravelDashboardSummaryFromLayout,
    layoutTravelDashboardSummaryLoadedAt,
    loadSummary,
    location.key,
    location.state?.refreshTravelDashboard,
    location.state?.travelDashboardRefreshAt,
  ]);

  const quickActions = useMemo(
    () =>
      travelQuickActions.map((action) => ({
        ...action,
        disabled:
          action.disabled ||
          (action.permission ? !hasPermission(action.permission) : false) ||
          (action.anyPermissions ? !hasAnyPermission(action.anyPermissions) : false),
      })),
    []
  );

  const operationalCards = useMemo(
    () =>
      travelOperationalSummaryCards.map((card) => ({
        ...card,
        disabled:
          card.disabled ||
          (card.permission ? !hasPermission(card.permission) : false) ||
          (card.anyPermissions ? !hasAnyPermission(card.anyPermissions) : false),
      })),
    []
  );

  const financialCards = useMemo(
    () =>
      travelFinancialSummaryCards.map((card) => ({
        ...card,
        disabled:
          card.disabled ||
          (card.permission ? !hasPermission(card.permission) : false) ||
          (card.anyPermissions ? !hasAnyPermission(card.anyPermissions) : false),
      })),
    []
  );

  const openSummaryCard = (card) => {
    if (card.key === 'netProfit') {
      setProfitModalOpen(true);
      return;
    }

    if (!card.route) return;

    const query = new URLSearchParams(card.filter || {}).toString();

    navigate(query ? `${card.route}?${query}` : card.route);
  };

  const displaySummary = useMemo(
    () => ({
      ...EMPTY_TRAVEL_DASHBOARD_SUMMARY,
      ...summary,
      ...(layoutTravelDashboardSummaryLoadedAt
        ? layoutTravelDashboardSummary || {}
        : summary),
    }),
    [layoutTravelDashboardSummary, layoutTravelDashboardSummaryLoadedAt, summary]
  );
  const displayLoading = loading || Boolean(layoutTravelDashboardSummaryLoading);

  return (
    <div className="min-h-full min-w-0 space-y-3 overflow-x-hidden bg-gradient-to-br from-slate-50 via-white to-cyan-50/60 px-3 pb-3 pt-2 sm:px-4 sm:pb-4 md:px-5 md:pb-5 lg:px-6 lg:pb-6">
      <TravelErrorModal
        open={Boolean(pageError)}
        message={pageError}
        onClose={() => setPageError('')}
      />

      <section aria-label={t('travel.dashboard.sections.operationalSummary')} aria-busy={displayLoading}>
        {displayLoading && <p role="status" className="mb-2 text-xs text-slate-600">{t('travel.common.loading')}</p>}
        {renderSummaryCards(
          operationalCards,
          displaySummary,
          openSummaryCard,
          travelReminderSummary,
          openTravelReminderCenter
        )}
      </section>

      <section aria-label={`${t('travel.dashboard.sections.financialSummary')} · ${t('travel.dashboard.sections.quickActions')}`}>
        <div className="grid auto-rows-fr grid-cols-1 gap-3 min-[390px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {financialCards.map((card) => (
            <TravelSummaryCard
              key={card.key}
              card={card}
              value={formatDashboardValue(displaySummary[card.key], card.format)}
              onCardClick={openSummaryCard}
            />
          ))}
          {quickActions.map((action) => (
            <TravelQuickAction key={action.key} action={action} />
          ))}
        </div>
      </section>

      <TravelProfitSummaryModal
        isOpen={profitModalOpen}
        onClose={() => setProfitModalOpen(false)}
        data={displaySummary}
      />
    </div>
  );
};

export default TravelDashboardPage;
