import { clearTradingLedgerCache } from '../services/tradingLedgerCache';
import React, { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { FaChevronLeft, FaChevronRight, FaTimes } from 'react-icons/fa';

import TopHeader from './TopHeader';
import Sidebar from './Sidebar';
import RightPanel from './RightPanel';
import ChunkBoundary from '../components/ChunkBoundary';
import WeavingFeedbackModal from '../components/weaving/WeavingFeedbackModal';

import { EMPTY_TRAVEL_DASHBOARD_SUMMARY } from '../components/travel/dashboard/travelDashboardConfig';

import { fetchTravelDashboardSummary as fetchTravelDashboardWorkspaceSummary } from '../services/travelMasterService';
import { fetchTravelReminderSummary as fetchTravelReminderWorkspaceSummary } from '../services/travelReminderService';

import { isTravelContext } from '../utils/travelContext';
import '../components/weaving/WeavingTables.css';
import { isWeavingContext } from '../utils/weavingContext';
import { isInstallmentsContext } from '../utils/installmentsContext';
import { clearInstallmentsMasterCache } from '../utils/installmentsMasterCache';
import { t } from '../i18n/i18n';
import { endOfflineSession } from '../offline/client';
import { OfflineFallback } from '../offline/tradingData';

const EMPTY_DASHBOARD_SUMMARY = {
  totalSales: 0,
  totalExpenses: 0,
  netProfit: 0,
  grossProfit: 0,
  cogs: 0,
  totalCash: 0,
  totalBank: 0,
  totalReceivable: 0,
  totalPayable: 0,
  receivableDetails: [],
  payableDetails: [],
};

const EMPTY_DASHBOARD_ALERTS = {
  lowStock: 0,
  negativeStock: 0,
  overdueInvoices: 0,
  pendingPayments: 0,
};

const EMPTY_TRAVEL_REMINDER_SUMMARY = {
  attentionCount: 0,
  dueCount: 0,
  upcomingCount: 0,
  failedEmailCount: 0,
  nextReminder: null,
};

const buildSummaryKey = (params = {}) => {
  return JSON.stringify({
    filterType: params.filterType || '',
    startDate: params.startDate || '',
    endDate: params.endDate || '',
  });
};

const getSessionCacheKey = () => {
  const userId = localStorage.getItem('userId') || 'default';

  return `dashboard_summary_session_cache_${userId}`;
};

const readSessionCache = () => {
  try {
    const raw = sessionStorage.getItem(getSessionCacheKey());

    if (!raw) {
      return {};
    }

    const parsed = JSON.parse(raw);

    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const saveSessionCache = (cache = {}) => {
  try {
    sessionStorage.setItem(getSessionCacheKey(), JSON.stringify(cache));
  } catch {
    // Session cache failure should never break dashboard.
  }
};

const getSavedDesktopSidebarVisibility = () => {
  try {
    const savedState = localStorage.getItem('desktopSidebarVisible');

    if (savedState === null) {
      return true;
    }

    return JSON.parse(savedState) !== false;
  } catch {
    return true;
  }
};

// Module panels are downloaded only inside their own workspace.
const TravelRightPanel = lazy(() => import('../components/travel/layout/TravelRightPanel'));
const TravelReminderCenter = lazy(() => import('../components/travel/reminders/TravelReminderCenter'));
const WeavingRightPanel = lazy(() => import('../components/weaving/layout/WeavingRightPanel'));
const ProfitSummaryModal = lazy(() => import('../components/profit/ProfitSummaryModal'));
const Optional = ({ children }) => <ChunkBoundary><Suspense fallback={null}>{children}</Suspense></ChunkBoundary>;

const MainLayout = () => {
  const location = useLocation();
  const navigate = useNavigate();

  /*
   * Mobile sidebar state.
   * Existing mobile behavior remains unchanged.
   */
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  /*
   * Desktop sidebar preference.
   *
   * First use:
   * visible by default.
   *
   * After user hides/shows it:
   * preference is saved in localStorage.
   */
  const [isDesktopSidebarVisible, setIsDesktopSidebarVisible] = useState(
    getSavedDesktopSidebarVisibility
  );

  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);

  const [desktopRightPanelOpen, setDesktopRightPanelOpen] = useState(() => {
    const savedState = localStorage.getItem('rightPanelOpen');

    try {
      return savedState !== null ? JSON.parse(savedState) : true;
    } catch {
      return true;
    }
  });
  const [mobileRightPanelLocation, setMobileRightPanelLocation] = useState(null);
  const mobileCloseRef = useRef(null);
  const mobileTriggerRef = useRef(null);

  // One Profit Summary, shared by the sidebar Reports item and the Dashboard Net Profit card.
  const [isProfitSummaryOpen, setIsProfitSummaryOpen] = useState(false);
  const openProfitSummary = useCallback(() => setIsProfitSummaryOpen(true), []);

  const [dashboardAlerts, setDashboardAlerts] = useState({
    lowStock: 0,
    negativeStock: 0,
    overdueInvoices: 0,
    pendingPayments: 0,
  });

  const [dashboardSummary, setDashboardSummary] = useState(EMPTY_DASHBOARD_SUMMARY);

  const [travelDashboardSummary, setTravelDashboardSummary] = useState(
    EMPTY_TRAVEL_DASHBOARD_SUMMARY
  );

  const [dashboardSummaryLoading, setDashboardSummaryLoading] = useState(false);

  const [travelDashboardSummaryLoading, setTravelDashboardSummaryLoading] = useState(false);

  const [travelDashboardSummaryLoadedAt, setTravelDashboardSummaryLoadedAt] = useState(0);

  const [travelReminderSummary, setTravelReminderSummary] = useState(EMPTY_TRAVEL_REMINDER_SUMMARY);

  const [travelReminderSummaryLoading, setTravelReminderSummaryLoading] = useState(false);

  const [travelReminderSummaryLoadedAt, setTravelReminderSummaryLoadedAt] = useState(0);

  const [isTravelReminderCenterOpen, setIsTravelReminderCenterOpen] = useState(false);
  // Stays mounted after the first opening so its tab and draft survive closing, as before.
  const reminderCenterUsed = useRef(false);
  if (isTravelReminderCenterOpen) reminderCenterUsed.current = true;

  const [showTravelReminderBanner, setShowTravelReminderBanner] = useState(false);

  const rightPanelRef = useRef(null);

  const summaryCacheRef = useRef(readSessionCache());

  const activeRequestsRef = useRef(new Map());

  const activeTravelDashboardRequestRef = useRef(null);
  const travelDashboardRequestVersion = useRef(0);

  const activeTravelReminderRequestRef = useRef(null);

  const isLedgerPage =
    location.pathname.startsWith('/customer-ledger') ||
    location.pathname.startsWith('/supplier-ledger') ||
    location.pathname.startsWith('/party-ledger');

  const isTravelWorkspace = isTravelContext(location);
  const isWeavingWorkspace = isWeavingContext(location);
  const isInstallmentsWorkspace = isInstallmentsContext(location);
  const isTradingWorkspace = !isTravelWorkspace && !isWeavingWorkspace && !isInstallmentsWorkspace;
  const isWeavingPayrollWorkspace = location.pathname === '/weaving/payroll';
  const [isPayrollSidebarRevealed, setIsPayrollSidebarRevealed] = useState(false);

  const hideWorkspacePanels = isLedgerPage && !isTravelWorkspace && !isWeavingWorkspace;
  const hideRightPanel = hideWorkspacePanels || isInstallmentsWorkspace;
  const mobileRightPanelOpen = isMobile && !hideRightPanel && mobileRightPanelLocation === location.key;
  const isRightPanelOpen = isMobile ? mobileRightPanelOpen : desktopRightPanelOpen;
  const closeMobileRightPanel = useCallback(() => setMobileRightPanelLocation(null), []);
  const dismissMobilePanels = useCallback(() => {
    if (!isMobile) return;
    closeMobileRightPanel();
    setIsSidebarOpen(false);
  }, [isMobile, closeMobileRightPanel]);

  const toggleRightPanel = () => {
    if (!isMobile) {
      setDesktopRightPanelOpen(open => !open);
    } else if (!hideRightPanel) {
      if (!mobileRightPanelOpen) mobileTriggerRef.current = document.activeElement;
      setIsSidebarOpen(false);
      setMobileRightPanelLocation(mobileRightPanelOpen ? null : location.key);
    }
  };

  const navigateFromRightPanel = useCallback((destination, options) => {
    closeMobileRightPanel();
    navigate(destination, options);
  }, [closeMobileRightPanel, navigate]);
  const effectiveDesktopSidebarVisible = isWeavingPayrollWorkspace
    ? isPayrollSidebarRevealed
    : isDesktopSidebarVisible;

  /*
   * Actual desktop sidebar rendering state.
   *
   * Mobile ignores this preference because mobile
   * continues using the normal hamburger sidebar.
   */
  const showSidebar = !hideWorkspacePanels && (isMobile || effectiveDesktopSidebarVisible);

  const fetchDashboardSummary = useCallback(async (options = {}) => {
    const { refresh = false, params = {} } = options;

    const requestKey = buildSummaryKey(params);

    if (!refresh) {
      const cachedData = summaryCacheRef.current[requestKey];

      if (cachedData) {
        setDashboardSummary({
          ...EMPTY_DASHBOARD_SUMMARY,
          ...cachedData,
          receivableDetails: cachedData.receivableDetails || [],
          payableDetails: cachedData.payableDetails || [],
        });

        return cachedData;
      }

      const activeRequest = activeRequestsRef.current.get(requestKey);

      if (activeRequest) {
        return activeRequest;
      }
    }

    const requestPromise = (async () => {
      try {
        setDashboardSummaryLoading(true);

        const token = localStorage.getItem('token');

        const baseUrl = process.env.REACT_APP_API_BASE_URL;

        if (!token) {
          return null;
        }

        const response = await axios.get(`${baseUrl}/api/dashboard-summary`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },

          params: {
            ...params,
            ...(refresh ? { refresh: 'true' } : {}),
          },
        });

        const data = response.data || {};

        const normalizedData = {
          ...EMPTY_DASHBOARD_SUMMARY,
          ...data,
          receivableDetails: data.receivableDetails || [],
          payableDetails: data.payableDetails || [],
        };

        summaryCacheRef.current = {
          ...summaryCacheRef.current,
          [requestKey]: normalizedData,
        };

        saveSessionCache(summaryCacheRef.current);

        setDashboardSummary(normalizedData);

        return normalizedData;
      } catch (error) {
        console.error('Dashboard summary fetch failed:', error);

        return null;
      } finally {
        setDashboardSummaryLoading(false);

        activeRequestsRef.current.delete(requestKey);
      }
    })();

    activeRequestsRef.current.set(requestKey, requestPromise);

    return requestPromise;
  }, []);

  const fetchDashboardAlerts = useCallback(async () => {
    try {
      const token = localStorage.getItem('token');

      const baseUrl = process.env.REACT_APP_API_BASE_URL;

      if (!token) {
        return null;
      }

      const response = await axios.get(`${baseUrl}/api/dashboard-alerts`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const summary = response.data?.summary || {};

      setDashboardAlerts({
        lowStock: Number(summary.lowStock || 0),

        negativeStock: Number(summary.negativeStock || 0),

        overdueInvoices: Number(summary.overdueInvoices || 0),

        pendingPayments: Number(summary.pendingPayments || 0),
      });

      return summary;
    } catch (error) {
      console.error('Dashboard alerts fetch failed:', error);

      return null;
    }
  }, []);

  const fetchTravelDashboardSummary = useCallback(async (options = {}) => {
    const forceRefresh = Boolean(options.forceRefresh || options.refresh);

    if (!forceRefresh && activeTravelDashboardRequestRef.current) {
      return activeTravelDashboardRequestRef.current;
    }
    const token = localStorage.getItem('token');
    if (!token) return null;
    const version = ++travelDashboardRequestVersion.current;

    const requestPromise = (async () => {
      try {
        setTravelDashboardSummaryLoading(true);

        const data = await fetchTravelDashboardWorkspaceSummary({
          forceRefresh,
        });

        const normalizedData = {
          ...EMPTY_TRAVEL_DASHBOARD_SUMMARY,
          ...(data || {}),

          cashAccounts: Array.isArray(data?.cashAccounts) ? data.cashAccounts : [],

          bankAccounts: Array.isArray(data?.bankAccounts) ? data.bankAccounts : [],

          upcomingBookings: Array.isArray(data?.upcomingBookings) ? data.upcomingBookings : [],
        };

        if (version === travelDashboardRequestVersion.current && token === localStorage.getItem('token')) {
          setTravelDashboardSummary(normalizedData);
          setTravelDashboardSummaryLoadedAt(Date.now());
        }

        return normalizedData;
      } catch (error) {
        console.error('Travel dashboard summary fetch failed:', error);

        return null;
      } finally {
        if (version === travelDashboardRequestVersion.current) {
          setTravelDashboardSummaryLoading(false);
          activeTravelDashboardRequestRef.current = null;
        }
      }
    })();

    activeTravelDashboardRequestRef.current = requestPromise;

    return requestPromise;
  }, []);

  const fetchTravelReminderSummary = useCallback(async (options = {}) => {
    const forceRefresh = Boolean(options.forceRefresh || options.refresh);

    if (!forceRefresh && activeTravelReminderRequestRef.current) {
      return activeTravelReminderRequestRef.current;
    }

    const requestPromise = (async () => {
      try {
        setTravelReminderSummaryLoading(true);

        const token = localStorage.getItem('token');

        if (!token) {
          return null;
        }

        const data = await fetchTravelReminderWorkspaceSummary({
          forceRefresh,
        });

        const normalizedData = {
          ...EMPTY_TRAVEL_REMINDER_SUMMARY,
          ...(data || {}),
        };

        setTravelReminderSummary(normalizedData);
        setTravelReminderSummaryLoadedAt(Date.now());

        return normalizedData;
      } catch (error) {
        console.error('Travel reminder summary fetch failed:', error);

        return null;
      } finally {
        setTravelReminderSummaryLoading(false);

        activeTravelReminderRequestRef.current = null;
      }
    })();

    activeTravelReminderRequestRef.current = requestPromise;

    return requestPromise;
  }, []);

  const refreshDashboard = useCallback(
    async (options = {}) => {
      const { params = {} } = options;

      const [summaryResult] = await Promise.all([
        fetchDashboardSummary({
          refresh: true,
          params,
        }),

        fetchDashboardAlerts(),
      ]);

      return summaryResult;
    },
    [fetchDashboardSummary, fetchDashboardAlerts]
  );

  /*
   * Device authorization check.
   */
  useEffect(() => {
    fetch(`${process.env.REACT_APP_API_BASE_URL}/api/auth/check-device`)
      .then(async (res) => {
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) await endOfflineSession();
          clearInstallmentsMasterCache();
          clearTradingLedgerCache();
          localStorage.removeItem('token');

          localStorage.removeItem('userId');

          localStorage.removeItem('user');

          localStorage.removeItem('mode');

          /*
           * desktopSidebarVisible intentionally
           * remains untouched.
           */

          alert('Unauthorized device. Please login again.');

          window.location.href = '/#/login';
        }
      })
      .catch(() => {});
  }, []);

  /*
   * Responsive state.
   */
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (!mobile) closeMobileRightPanel();
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [closeMobileRightPanel]);

  /*
   * Persist Right Panel preference.
   */
  useEffect(() => {
    localStorage.setItem('rightPanelOpen', JSON.stringify(desktopRightPanelOpen));
  }, [desktopRightPanelOpen]);

  /*
   * Persist Desktop Sidebar preference.
   */
  useEffect(() => {
    localStorage.setItem('desktopSidebarVisible', JSON.stringify(isDesktopSidebarVisible));
  }, [isDesktopSidebarVisible]);

  useEffect(() => {
    setIsPayrollSidebarRevealed(false);
    setIsProfitSummaryOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    // Clear the old location as well so Back cannot reopen a dismissed drawer.
    setMobileRightPanelLocation(openAt => openAt === location.key ? openAt : null);
  }, [location.key]);

  useEffect(() => {
    if (!mobileRightPanelOpen) return undefined;
    const previous = mobileTriggerRef.current;
    mobileCloseRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected && document.activeElement === document.body) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [mobileRightPanelOpen]);

  /*
   * Load correct dashboard data according
   * to active workspace.
   */
  useEffect(() => {
    if (isTravelWorkspace) {
      fetchTravelDashboardSummary();
      fetchTravelReminderSummary();
      return;
    }

    if (isWeavingWorkspace) {
      return;
    }

    if (isInstallmentsWorkspace) {
      return;
    }

    fetchDashboardAlerts();
  }, [
    fetchDashboardAlerts,
    fetchTravelDashboardSummary,
    fetchTravelReminderSummary,
    isTravelWorkspace,
    isWeavingWorkspace,
    isInstallmentsWorkspace,
  ]);

  useEffect(() => {
    if (!isTravelWorkspace || Number(travelReminderSummary.attentionCount || 0) <= 0) {
      setShowTravelReminderBanner(false);
      return;
    }

    const seen = sessionStorage.getItem('travelReminderAttentionSeen');

    if (!seen) {
      setShowTravelReminderBanner(true);
    }
  }, [isTravelWorkspace, travelReminderSummary.attentionCount]);

  const openTravelReminderCenter = useCallback(() => {
    dismissMobilePanels();
    sessionStorage.setItem('travelReminderAttentionSeen', 'true');
    setShowTravelReminderBanner(false);
    setIsTravelReminderCenterOpen(true);
  }, [dismissMobilePanels]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (isMobile) {
        return;
      }

      if (event.target.closest?.('[data-right-panel-toggle="true"], [data-right-panel-dialog]')) {
        return;
      }

      if (
        desktopRightPanelOpen &&
        rightPanelRef.current &&
        !rightPanelRef.current.contains(event.target)
      ) {
        setDesktopRightPanelOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [desktopRightPanelOpen, isMobile]);

  const offlineFallback = React.useContext(OfflineFallback);
  const outletContext = {
    dashboardSummary,
    dashboardSummaryLoading,
    fetchDashboardSummary,
    refreshDashboard,
    openProfitSummary,

    dashboardAlerts,
    fetchDashboardAlerts,

    travelDashboardSummary,
    travelDashboardSummaryLoading,
    travelDashboardSummaryLoadedAt,
    fetchTravelDashboardSummary,

    travelReminderSummary,
    travelReminderSummaryLoading,
    travelReminderSummaryLoadedAt,
    fetchTravelReminderSummary,
    openTravelReminderCenter,
  };

  const visibleDashboardAlerts =
    isTravelWorkspace || isWeavingWorkspace || isInstallmentsWorkspace
      ? EMPTY_DASHBOARD_ALERTS
      : dashboardAlerts;

  const rightPanelWidthClass =
    isTravelWorkspace || isWeavingWorkspace ? 'w-80 max-w-[86vw]' : 'w-64';

  const rightPanelDesktopWidthClass = isTravelWorkspace || isWeavingWorkspace ? 'w-72' : 'w-64';

  const renderRightPanel = () => {
    if (isTravelWorkspace) {
      return (
        <Optional><TravelRightPanel
          onNavigate={navigateFromRightPanel}
          summary={travelDashboardSummary}
          loading={travelDashboardSummaryLoading}
          reminderSummary={travelReminderSummary}
          onOpenReminderCenter={openTravelReminderCenter}
          onRefresh={() =>
            fetchTravelDashboardSummary({
              forceRefresh: true,
            })
          }
        /></Optional>
      );
    }

    if (isWeavingWorkspace) {
      return <Optional><WeavingRightPanel onNavigate={navigateFromRightPanel} /></Optional>;
    }

    return (
      <RightPanel
        onNavigate={navigateFromRightPanel}
        dashboardAlerts={dashboardAlerts}
        dashboardSummary={dashboardSummary}
        dashboardSummaryLoading={dashboardSummaryLoading}
        refreshDashboard={refreshDashboard}
      />
    );
  };

  return (
    <div inert={mobileRightPanelOpen || undefined} className={`flex h-screen flex-col bg-gray-100 ${isTradingWorkspace ? 'trading-mobile-layout' : ''}`}>
      {/* ================= TOP HEADER ================= */}
      <div className="z-50 flex-shrink-0">
        <TopHeader
          isRightPanelOpen={isRightPanelOpen}
          onToggleRightPanel={toggleRightPanel}
          onDismissMobilePanels={dismissMobilePanels}
          isMobile={isMobile}
          isSidebarOpen={isSidebarOpen}
          setIsSidebarOpen={setIsSidebarOpen}
          dashboardAlerts={visibleDashboardAlerts}
          travelReminderSummary={travelReminderSummary}
          onOpenTravelReminderCenter={openTravelReminderCenter}
        />
      </div>

      {showTravelReminderBanner && (
        <div className="fixed right-4 top-16 z-[70] max-w-[320px] rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800 shadow-lg">
          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={openTravelReminderCenter}
              className="min-w-0 flex-1 text-left"
            >
              {t('travel.reminders.banner').replace(
                '{{count}}',
                Number(travelReminderSummary.attentionCount || 0).toLocaleString('en-GB')
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                sessionStorage.setItem('travelReminderAttentionSeen', 'true');
                setShowTravelReminderBanner(false);
              }}
              className="text-amber-700"
              aria-label={t('travel.common.close')}
              title={t('travel.common.close')}
            >
              x
            </button>
          </div>
        </div>
      )}

      {reminderCenterUsed.current && <Optional><TravelReminderCenter
        isOpen={isTravelReminderCenterOpen}
        onClose={() => setIsTravelReminderCenterOpen(false)}
        summary={travelReminderSummary}
        onSummaryRefresh={fetchTravelReminderSummary}
      /></Optional>}

      {/* ================= WORKSPACE ================= */}
      <div className="relative flex flex-1 overflow-hidden">
        {isSidebarOpen && isMobile && (
          <div
            className="fixed inset-0 z-30 bg-black bg-opacity-40 md:hidden"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}

        {showSidebar && (
          <Sidebar
            isSidebarOpen={isSidebarOpen}
            setIsSidebarOpen={setIsSidebarOpen}
            onOpenProfitSummary={openProfitSummary}
            isDesktopSidebarVisible={isDesktopSidebarVisible}
            setIsDesktopSidebarVisible={(visible) => {
              if (isWeavingPayrollWorkspace && !isMobile) {
                setIsPayrollSidebarRevealed(Boolean(visible));
              } else {
                setIsDesktopSidebarVisible(Boolean(visible));
              }
            }}
          />
        )}

        {/* ================= DESKTOP SIDEBAR SHOW BUTTON ================= */}
        {!hideWorkspacePanels && !isMobile && !effectiveDesktopSidebarVisible && (
          <button
            type="button"
            onClick={() => {
              if (isWeavingPayrollWorkspace) {
                setIsPayrollSidebarRevealed(true);
              } else {
                setIsDesktopSidebarVisible(true);
              }
            }}
            title="Show Sidebar"
            aria-label="Show Sidebar"
            className="
              absolute top-2 z-40 hidden
              h-9 w-7 items-center justify-center
              border border-slate-300
              bg-gradient-to-b from-white to-slate-100
              text-slate-600 shadow-md
              transition-all duration-300
              hover:bg-white hover:text-cyan-700
              focus:outline-none focus:ring-2 focus:ring-cyan-300
              md:flex
            "
            style={{
              ...(document.documentElement.dir === 'rtl'
                ? {
                    right: 0,
                    borderRightWidth: 0,
                    borderRadius: '0.5rem 0 0 0.5rem',
                  }
                : {
                    left: 0,
                    borderLeftWidth: 0,
                    borderRadius: '0 0.5rem 0.5rem 0',
                  }),
            }}
          >
            {document.documentElement.dir === 'rtl' ? (
              <FaChevronLeft aria-hidden="true" className="text-xs" />
            ) : (
              <FaChevronRight aria-hidden="true" className="text-xs" />
            )}
          </button>
        )}

        {/* ================= MAIN CONTENT ================= */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className={isWeavingWorkspace ? "weaving-screen min-w-0 flex-1 overflow-y-auto" : "min-w-0 flex-1 overflow-y-auto"}>
            {offlineFallback ?? <Outlet context={outletContext} />}
          </div>
        </div>

        {/* ================= RIGHT PANEL ================= */}
        {!hideRightPanel && !isMobile && (
          <div ref={rightPanelRef} id="smart-right-panel"
            className={`hidden overflow-hidden transition-all duration-300 md:block ${
              desktopRightPanelOpen ? rightPanelDesktopWidthClass : 'w-0'
            }`}>
            {desktopRightPanelOpen && renderRightPanel()}
          </div>
        )}
      </div>
      {mobileRightPanelOpen && createPortal(
        <div className="fixed inset-0 z-[65] md:hidden">
          <div aria-hidden="true" className="absolute inset-0 touch-none bg-black/40"
            onClick={closeMobileRightPanel} />
          <section id="smart-right-panel" role="dialog" aria-modal="true" aria-label={t('dashboard.smartPanel')}
            className={`absolute inset-y-0 right-0 flex max-w-[86vw] flex-col bg-white shadow-lg ${rightPanelWidthClass}`}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.target.closest?.('[data-right-panel-dialog]')) {
                event.preventDefault();
                closeMobileRightPanel();
              }
            }}>
            <div className="flex shrink-0 justify-end border-b border-slate-100 px-2 py-1">
              <button type="button" ref={mobileCloseRef} onClick={closeMobileRightPanel}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-cyan-600"
                title={t('common.close')} aria-label={t('dashboard.closePanel')}>
                <FaTimes aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden [&>*]:overscroll-contain">
              {renderRightPanel()}
            </div>
          </section>
        </div>,
        document.body
      )}
      {isProfitSummaryOpen && (
        <Optional>
          <ProfitSummaryModal isOpen onClose={() => setIsProfitSummaryOpen(false)} />
        </Optional>
      )}
      {isWeavingWorkspace && <WeavingFeedbackModal />}
    </div>
  );
};

export default MainLayout;
