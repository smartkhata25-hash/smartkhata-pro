import { weavingSettingsAccess } from '../utils/weavingSettingsAccess';
import { clearTradingLedgerCache } from '../services/tradingLedgerCache';
import React, { lazy, Suspense, useState, useEffect, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocation } from 'react-router-dom';
import { navigationService } from '../utils/navigationService';
import MegaMenu from './MegaMenu';
import { buildPrintQuery, downloadBackendPdf } from '../utils/backendPrintDocument';

import menuConfig from './menuConfig';
import { filterMenuConfigByModules } from '../utils/moduleNavigation';
import { isModuleEnabled, MODULE_KEYS } from '../utils/moduleConfig';
import { canAccess, hasPermission } from '../utils/permissionHelper';
import { isTravelContext, buildTravelRouteState } from '../utils/travelContext';
import {
  weavingSearchConfig,
  weavingTopMenuConfig,
} from '../components/weaving/layout/weavingNavigationConfig';
import { isWeavingContext, buildWeavingRouteState } from '../utils/weavingContext';
import { isInstallmentsContext } from '../utils/installmentsContext';
import { clearInstallmentsMasterCache } from '../utils/installmentsMasterCache';
import { installmentsTopMenuConfig } from '../components/installments/layout/installmentsNavigationConfig';
import InstallmentsHeaderMenu from '../components/installments/layout/InstallmentsHeaderMenu';
import { getCurrentLanguage, setLanguage } from '../i18n/i18n';
import { t } from '../i18n/i18n';
import axios from 'axios';
import { FaBars, FaBell, FaBook, FaCalculator, FaChevronDown, FaEllipsisV, FaSyncAlt, FaUserCircle } from 'react-icons/fa';
import UniversalCalculator from '../components/shared/UniversalCalculator';
import { useTradingLocal } from '../offline/tradingData';
import { OfflineMenuLink } from '../offline/OfflineReadPage';
import { clearOfflineRead, getOfflineSessionKey, subscribeOfflineEntitlement } from '../offline/client';
import './TradingMobile.css';

const PersonalNotepad = lazy(() => import('../components/shared/PersonalNotepad'));

const travelTopMenuConfig = [
  {
    label: 'travel.sidebar.dashboard',
    path: '/travel/dashboard',
    module: MODULE_KEYS.TRAVEL,
    anyPermissions: ['travel.view', 'travel.bookings.view'],
  },
  {
    label: 'travel.sidebar.customers',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.nav.create',
        items: [
          {
            label: 'travel.customers.add',
            path: '/travel/customers?new=details',
            permission: 'travel.bookings.create',
          },
          {
            label: 'travel.payments.receiveAction',
            path: '/travel/payments?mode=receive',
            anyPermissions: ['travel.bookings.view', 'travel.bookings.edit', 'travel.payments'],
          },
        ],
      },
      {
        title: 'travel.nav.manage',
        items: [
          {
            label: 'travel.customers.allCustomers',
            path: '/travel/customers',
            anyPermissions: ['travel.bookings.view', 'travel.customers', 'travel.payments'],
          },
          {
            label: 'travel.customers.dueCustomers',
            path: '/travel/customers?balance=due&sort=balance_desc',
            anyPermissions: ['travel.bookings.view', 'travel.customers', 'travel.payments'],
          },
          {
            label: 'travel.payments.receivedHistory.title',
            path: '/travel/payments/received',
            anyPermissions: ['travel.bookings.view', 'travel.payments'],
          },
        ],
      },
    ],
  },
  {
    label: 'travel.sidebar.vendors',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.nav.create',
        items: [
          {
            label: 'travel.vendors.add',
            path: '/travel/vendors?new=details',
            permission: 'travel.vendors.manage',
          },
          {
            label: 'travel.payments.vendorActionShort',
            path: '/travel/payments?mode=vendor',
            anyPermissions: ['travel.vendors.view', 'travel.vendors.manage', 'travel.payments'],
          },
        ],
      },
      {
        title: 'travel.nav.manage',
        items: [
          {
            label: 'travel.vendors.allVendors',
            path: '/travel/vendors',
            permission: 'travel.vendors.view',
          },
          {
            label: 'travel.payments.vendorHistory.title',
            path: '/travel/payments/vendors',
            anyPermissions: ['travel.vendors.view', 'travel.payments'],
          },
        ],
      },
    ],
  },
  {
    label: 'travel.sidebar.bookings',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.nav.create',
        items: [
          {
            label: 'travel.booking.actions.new',
            path: '/travel/bookings/new',
            permission: 'travel.bookings.create',
          },
        ],
      },
      {
        title: 'travel.nav.manage',
        items: [
          {
            label: 'travel.booking.filters.allInvoices',
            path: '/travel/bookings',
            permission: 'travel.bookings.view',
          },
          {
            label: 'travel.purchaseInvoices.title',
            path: '/travel/purchase-invoices',
            allPermissions: ['travel.bookings.view', 'travel.vendors.view'],
          },
          {
            label: 'travel.booking.serviceTypes.air_ticket',
            path: '/travel/bookings?serviceType=air_ticket',
            permission: 'travel.bookings.view',
          },
          {
            label: 'travel.booking.serviceTypes.visit_visa',
            path: '/travel/bookings?serviceType=visit_visa',
            permission: 'travel.bookings.view',
          },
          {
            label: 'travel.booking.serviceTypes.hotel',
            path: '/travel/bookings?serviceType=hotel',
            permission: 'travel.bookings.view',
          },
          {
            label: 'travel.booking.serviceTypes.umrah_package',
            path: '/travel/bookings?serviceType=umrah_package',
            permission: 'travel.bookings.view',
          },
        ],
      },
    ],
  },
  {
    label: 'travel.sidebar.reports',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.nav.reports',
        items: [
          {
            label: 'reports.trialBalance',
            path: '/travel/trial-balance',
            permission: 'reports.trial_balance',
          },
          {
            label: 'travel.reports.tabs.overview',
            path: '/travel/reports?view=overview',
            permission: 'travel.reports',
          },
          {
            label: 'travel.reports.tabs.profit',
            path: '/travel/reports?view=profit',
            permission: 'travel.reports',
          },
          {
            label: 'travel.reports.tabs.sales',
            path: '/travel/reports?view=sales',
            permission: 'travel.reports',
          },
          {
            label: 'travel.reports.tabs.receivables',
            path: '/travel/reports?view=receivables',
            permission: 'travel.reports',
          },
          {
            label: 'travel.reports.tabs.payables',
            path: '/travel/reports?view=payables',
            permission: 'travel.reports',
          },
          {
            label: 'travel.reports.tabs.refunds',
            path: '/travel/reports?view=refunds',
            permission: 'travel.reports',
          },
          {
            label: 'travel.reports.tabs.payments',
            path: '/travel/reports?view=payments',
            permission: 'travel.reports',
          },
        ],
      },
    ],
  },
  {
    label: 'travel.returns.title',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.returns.title',
        items: [
          {
            label: 'travel.returns.return',
            path: '/travel/returns',
            anyPermissions: ['travel.bookings.edit', 'travel.vendors.manage'],
          },
          {
            label: 'travel.returns.customerList',
            path: '/travel/refunds',
            permission: 'travel.bookings.view',
          },
          {
            label: 'travel.returns.vendorList',
            path: '/travel/vendor-returns',
            anyPermissions: ['travel.vendors.view', 'travel.vendors.manage'],
          },
        ],
      },
    ],
  },
  {
    label: 'travel.nav.masters',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.nav.manage',
        items: [
          {
            label: 'travel.sidebar.hotels',
            path: '/travel/hotels',
            permission: 'travel.hotels.view',
          },
          {
            label: 'travel.sidebar.cities',
            path: '/travel/cities',
            permission: 'travel.hotels.view',
          },
          {
            label: 'travel.sidebar.airlines',
            path: '/travel/airlines',
            permission: 'travel.airlines.view',
          },
          {
            label: 'travel.sidebar.airports',
            path: '/travel/airports',
            permission: 'travel.airports.view',
          },
        ],
      },
    ],
  },
  {
    label: 'travel.sidebar.expenses',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'travel.nav.create',
        items: [
          {
            label: 'travel.expenses.add',
            path: '/travel/expenses/new',
            permission: 'expenses.create',
          },
        ],
      },
      {
        title: 'travel.nav.manage',
        items: [
          {
            label: 'travel.expenses.title',
            path: '/travel/expenses',
            permission: 'expenses.view',
          },
        ],
      },
    ],
  },
  {
    label: 'banking',
    module: MODULE_KEYS.TRAVEL,
    sections: [
      {
        title: 'payment.payments',
        items: [
          {
            label: 'payment.payments',
            path: '/travel/payments',
            anyPermissions: [
              'travel.bookings.view',
              'travel.bookings.edit',
              'travel.vendors.view',
              'travel.vendors.manage',
              'travel.payments',
            ],
          },
          {
            label: 'travel.payments.receivedHistory.listTitle',
            path: '/travel/payments/received',
            anyPermissions: ['travel.bookings.view', 'travel.payments'],
          },
          {
            label: 'travel.payments.vendorHistory.listTitle',
            path: '/travel/payments/vendors',
            anyPermissions: ['travel.vendors.view', 'travel.payments'],
          },
        ],
      },
    ],
  },
];

const TopHeader = ({
  isRightPanelOpen,
  onToggleRightPanel,
  onDismissMobilePanels,
  isMobile,
  isSidebarOpen,
  setIsSidebarOpen,
  dashboardAlerts,
  travelReminderSummary,
  onOpenTravelReminderCenter,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isTravelWorkspace = isTravelContext(location);
  const isWeavingWorkspace = isWeavingContext(location);
  const isInstallmentsWorkspace = isInstallmentsContext(location);
  const isTradingWorkspace = !isTravelWorkspace && !isWeavingWorkspace && !isInstallmentsWorkspace;
  const calculatorModule = isInstallmentsWorkspace
    ? 'installments'
    : isTravelWorkspace
      ? 'travel'
      : isWeavingWorkspace
        ? 'weaving'
        : 'trading';
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const notebookSessionKey = useSyncExternalStore(subscribeOfflineEntitlement, getOfflineSessionKey);
  const [openNotebookSession, setOpenNotebookSession] = useState('');
  const [loadedNotebookSession, setLoadedNotebookSession] = useState('');
  useEffect(() => setCalculatorOpen(false), [calculatorModule]);
  const workspaceDashboardPath = isInstallmentsWorkspace
    ? '/installments/dashboard'
    : isWeavingWorkspace
    ? '/weaving/dashboard'
    : isTravelWorkspace
      ? '/travel/dashboard'
      : '/dashboard';

  const navigateFromHeader = (path, travelPath = null, weavingPath = null) => {
    if (isWeavingWorkspace) {
      navigate(weavingPath || path, {
        state: buildWeavingRouteState('/weaving/dashboard'),
      });
      return;
    }

    if (isTravelWorkspace) {
      navigate(travelPath || path, {
        state: buildTravelRouteState('/travel/dashboard'),
      });
      return;
    }

    navigate(path);
  };

  const handleBack = () => {
    if (isInstallmentsWorkspace && !navigationService.canGoBack()) {
      navigate('/installments/dashboard');
      return;
    }

    if (isWeavingWorkspace && location.state?.returnTo) {
      navigate(location.state.returnTo);
      return;
    }

    if (isWeavingWorkspace && !navigationService.canGoBack()) {
      navigate('/weaving/dashboard');
      return;
    }

    if (isTravelWorkspace && location.state?.returnTo) {
      navigate(location.state.returnTo);
      return;
    }

    if (isTravelWorkspace && !navigationService.canGoBack()) {
      navigate('/travel/dashboard');
      return;
    }

    navigationService.goBack(navigate);
  };

  const [searchTerm, setSearchTerm] = useState('');
  const [lang, setLang] = useState(getCurrentLanguage());
  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = React.useRef(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const toggleRightPanel = () => {
    if (isMobile) {
      setShowMobileMenu(false);
      setCalculatorOpen(false);
      setOpenNotebookSession('');
    }
    onToggleRightPanel();
  };
  const [openWeavingMobileMenu, setOpenWeavingMobileMenu] = useState('');
  const [openInstallmentsMobileMenu, setOpenInstallmentsMobileMenu] = useState('');
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  useEffect(() => {
    if (!isInstallmentsWorkspace) return;
    setShowMobileMenu(false);
    setOpenInstallmentsMobileMenu('');
  }, [isInstallmentsWorkspace, location.pathname, location.search]);
  useEffect(() => {
    if (!isInstallmentsWorkspace || !showMobileMenu) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') setShowMobileMenu(false); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [isInstallmentsWorkspace, showMobileMenu]);

  const alertCount =
    (dashboardAlerts?.lowStock || 0) +
    (dashboardAlerts?.overdueInvoices || 0) +
    (dashboardAlerts?.pendingPayments || 0);

  const travelReminderAlertCount = Number(travelReminderSummary?.attentionCount || 0);
  const visibleAlertCount = isTravelWorkspace
    ? travelReminderAlertCount
    : isWeavingWorkspace || isInstallmentsWorkspace
      ? 0
      : alertCount;

  const [isInstalled, setIsInstalled] = useState(false);
  const [notificationMsg, setNotificationMsg] = useState('');
  const [invoiceNotice, setInvoiceNotice] = useState(null);
  const [noticeError, setNoticeError] = useState('');
  const [noticeDownloading, setNoticeDownloading] = useState(false);
  const [showMessagePopup, setShowMessagePopup] = useState(false);

  const localTrading = useTradingLocal();
  const token = localStorage.getItem('token');
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const weavingAccess = isWeavingWorkspace && weavingSettingsAccess(user);
  const hasResolvedModuleConfig = Boolean(
    user?.enabledModules && typeof user.enabledModules === 'object'
  );
  const visibleMenuConfig = filterMenuConfigByModules(menuConfig, user);

  const activeMenuConfig = isInstallmentsWorkspace
    ? filterMenuConfigByModules(installmentsTopMenuConfig, user)
    : isWeavingWorkspace
    ? filterMenuConfigByModules(weavingTopMenuConfig, user)
    : isTravelWorkspace
      ? filterMenuConfigByModules(travelTopMenuConfig, user)
      : visibleMenuConfig;
  const visibleWeavingSearchConfig = isWeavingWorkspace
    ? filterMenuConfigByModules(weavingSearchConfig, user)
    : [];

  const isOwner = (user.accountRole || 'owner') === 'owner';
  const workspaceOptions = hasResolvedModuleConfig ? [
    {
      key: MODULE_KEYS.TRADING,
      label: t('business.modules.trading'),
      path: '/dashboard',
      allowed:
        isModuleEnabled(user, MODULE_KEYS.TRADING) &&
        (isOwner || visibleMenuConfig.some((item) => item.module === MODULE_KEYS.TRADING)),
    },
    {
      key: MODULE_KEYS.TRAVEL,
      label: t('business.modules.travel'),
      path: '/travel/dashboard',
      allowed: canAccess({ permission: 'travel.view', moduleKey: MODULE_KEYS.TRAVEL, user }),
    },
    {
      key: MODULE_KEYS.WEAVING,
      label: t('business.modules.weaving'),
      path: '/weaving/dashboard',
      allowed: canAccess({ permission: 'weaving.view', moduleKey: MODULE_KEYS.WEAVING, user }),
    },
    {
      key: MODULE_KEYS.INSTALLMENTS,
      label: t('business.modules.installments'),
      path: '/installments/dashboard',
      allowed: canAccess({
        permission: 'installments.view',
        moduleKey: MODULE_KEYS.INSTALLMENTS,
        user,
      }),
    },
  ].filter((workspace) => workspace.allowed) : [];
  const activeWorkspace = isInstallmentsWorkspace
    ? MODULE_KEYS.INSTALLMENTS
    : isWeavingWorkspace
      ? MODULE_KEYS.WEAVING
      : isTravelWorkspace
        ? MODULE_KEYS.TRAVEL
        : MODULE_KEYS.TRADING;
  const baseUrl = process.env.REACT_APP_API_BASE_URL;

  useEffect(() => {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
    setIsInstalled(isStandalone);
  }, []);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handler);

    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target)) {
        setShowUserMenu(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  useEffect(() => {
    const fetchNotifications = async () => {
      try {
        const notifRes = await axios.get(`${baseUrl}/api/notifications/my`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const notifications = notifRes.data;

        if (notifications.length > 0) {
          const latestMsg = notifications[0].message;
          const savedMsg = localStorage.getItem('seenNotification');

          if (latestMsg && latestMsg !== savedMsg) {
            setNotificationMsg(latestMsg);
            setInvoiceNotice(notifications[0].tradingInvoice || null);
            setShowMessagePopup(true);
          }
        }
      } catch (err) {
        console.error(t('alerts.notificationError'), err);
      }
    };

    fetchNotifications();
  }, [token, baseUrl]);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    deferredPrompt.prompt();

    const { outcome } = await deferredPrompt.userChoice;

    if (outcome === 'accepted') {
    }

    setDeferredPrompt(null);
  };

  const handleSearch = (e) => {
    if (e.key === 'Enter' && searchTerm.trim() !== '') {
      const term = searchTerm.toLowerCase();

      if (isWeavingWorkspace) {
        const destination = visibleWeavingSearchConfig.find((item) =>
          item.terms.some((keyword) => term.includes(keyword))
        );
        navigate(destination?.path || '/weaving/dashboard');
      } else if (isInstallmentsWorkspace) {
        navigate('/installments/dashboard');
      } else if (isTravelWorkspace) {
        if (term.includes('balance') && hasPermission('reports.trial_balance', user)) {
          navigate('/travel/trial-balance');
        } else if (term.includes('customer')) {
          navigate('/travel/customers');
        } else if (term.includes('vendor') || term.includes('supplier')) {
          navigate('/travel/vendors');
        } else if (term.includes('refund')) {
          navigate('/travel/refunds');
        } else if (term.includes('expense')) {
          navigate('/travel/expenses');
        } else if (term.includes('payment') || term.includes('receive')) {
          navigate('/travel/payments?mode=receive');
        } else if (term.includes('return') || term.includes('credit')) {
          navigate('/travel/vendor-returns');
        } else if (term.includes('purchase')) {
          navigate('/travel/purchase-invoices');
        } else if (term.includes('invoice') || term.includes('booking') || term.includes('sale')) {
          navigate('/travel/bookings');
        } else {
          navigate('/travel/dashboard');
        }
      } else if (term.includes('balance')) {
        navigate('/trial-balance');
      } else if (term.includes('customer')) {
        navigate('/customers');
      } else if (term.includes('supplier')) {
        navigate('/suppliers');
      } else if (term.includes('invoice') || term.includes('sale')) {
        navigate('/sales-invoices');
      } else if (term.includes('purchase')) {
        navigate('/purchase-invoices');
      } else if (term.includes('product') || term.includes('item')) {
        navigate('/inventory');
      } else if (term.includes('stock')) {
        navigate('/stock-history');
      } else if (term.includes('expense')) {
        navigate('/expenses');
      } else if (term.includes('account')) {
        navigate('/accounts');
      } else if (term.includes('ledger')) {
        navigate('/ledger');
      } else if (term.includes('report')) {
        navigate('/trial-balance');
      } else {
        navigate('/dashboard');
      }

      setSearchTerm('');
    }
  };

  const changeLanguage = (newLang) => {
    setLanguage(newLang);
    setLang(newLang);
    window.location.reload();
  };

  const handleMobileMenuPath = (path) => {
    if (!path) return;

    setShowMobileMenu(false);
    navigate(path);
  };

  return (
    <div className={`relative bg-white border-b shadow-sm px-3 sm:px-6 h-14 flex items-center justify-between ${isTradingWorkspace ? 'trading-mobile-header' : ''}`}>
      {/* LEFT SIDE */}
      <div className="trading-mobile-header__left flex items-center gap-3 md:gap-6">
        {!['/dashboard', '/weaving/dashboard', '/travel/dashboard', '/installments/dashboard', '/login', '/', '/personal-info', '/business-info'].includes(
          location.pathname
        ) && (
          <button
            onClick={handleBack}
            className="trading-mobile-header__back"
            style={{
              fontSize: 13,
              cursor: 'pointer',
              padding: '2px 4px',
              borderRadius: 4,
              border: 'none',
              background: 'transparent',
              lineHeight: 1,
            }}
            onMouseOver={(e) => (e.target.style.background = '#f3f4f6')}
            onMouseOut={(e) => (e.target.style.background = 'transparent')}
            title={t('common.back')}
          >
            {lang === 'ur' ? '→' : '←'}
          </button>
        )}

        <div className="trading-mobile-header__primary flex items-center gap-3">
          {/* Sidebar button */}
          <button
            className={`inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-700 transition hover:bg-slate-100 hover:text-blue-700 ${isInstallmentsWorkspace ? 'lg:hidden' : 'md:hidden'}`}
            type="button"
            aria-label={t(isInstallmentsWorkspace ? 'travel.layout.toggleMenu' : 'travel.layout.toggleSidebar')}
            aria-controls={isInstallmentsWorkspace ? 'installments-mobile-navigation' : undefined}
            aria-expanded={isInstallmentsWorkspace ? showMobileMenu : undefined}
            title={t(isInstallmentsWorkspace ? 'travel.layout.toggleMenu' : 'travel.layout.toggleSidebar')}
            onClick={() => {
              if (isInstallmentsWorkspace) {
                setIsSidebarOpen(false);
                setShowMobileMenu((prev) => !prev);
                return;
              }
              setShowMobileMenu(false);
              setIsSidebarOpen((prev) => !prev);
            }}
          >
            <FaBars aria-hidden="true" />
          </button>

          {/* Mobile menu */}
          {!isInstallmentsWorkspace && <button
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-700 transition hover:bg-slate-100 hover:text-blue-700 xl:hidden"
            type="button"
            aria-label={t('travel.layout.toggleMenu')}
            title={t('travel.layout.toggleMenu')}
            onClick={() => {
              setIsSidebarOpen(false);
              setShowMobileMenu((prev) => !prev);
            }}
          >
            <FaEllipsisV aria-hidden="true" />
          </button>}

          {/* Logo */}
          <div
            className="hidden md:flex items-center cursor-pointer"
            onClick={() => navigate(workspaceDashboardPath)}
          >
            <img src="/logo.png" alt="logo" style={{ height: '35px' }} />
          </div>

          {workspaceOptions.length > 0 && (
            <label className="trading-mobile-header__workspace relative min-w-0">
              <span className="sr-only">{t('business.modules.switchWorkspace')}</span>
              <select
                value={activeWorkspace}
                onChange={(event) => {
                  const destination = workspaceOptions.find(
                    (workspace) => workspace.key === event.target.value
                  );
                  if (destination) navigate(destination.path);
                }}
                className="h-9 max-w-[92px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-bold text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 min-[390px]:max-w-[132px] sm:max-w-[190px] sm:text-sm"
              >
                {workspaceOptions.map((workspace) => (
                  <option key={workspace.key} value={workspace.key}>
                    {workspace.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* DESKTOP MENU */}
        <div className={`${isInstallmentsWorkspace ? 'hidden lg:flex' : 'hidden xl:flex'} items-center gap-1`}>
          {isInstallmentsWorkspace
            ? activeMenuConfig.map((item) => (
                <InstallmentsHeaderMenu key={item.key} menu={item} />
              ))
            : activeMenuConfig.map((menu) => (
                <MegaMenu
                  key={menu.label}
                  label={menu.label}
                  sections={menu.sections}
                  path={menu.path}
                />
              ))}
        </div>
      </div>

      {/* MOBILE MENU */}
      {showMobileMenu && (
        <div id={isInstallmentsWorkspace ? 'installments-mobile-navigation' : undefined} className={`absolute inset-x-0 top-14 w-full max-w-full bg-white border-b shadow-md ${isInstallmentsWorkspace ? 'lg:hidden' : 'xl:hidden'} z-40 max-h-[calc(100vh-56px)] overflow-x-hidden overflow-y-auto`}>
          {activeMenuConfig.map((menu, index) => (
            <div key={index} className="border-b">
              <div
                className={`flex min-h-12 items-center justify-between gap-3 bg-gray-50 px-4 py-3 font-semibold ${
                  menu.path || isWeavingWorkspace || isInstallmentsWorkspace ? 'cursor-pointer hover:bg-gray-100' : ''
                }`}
                role={menu.path || isWeavingWorkspace || isInstallmentsWorkspace ? 'button' : undefined}
                tabIndex={menu.path || isWeavingWorkspace || isInstallmentsWorkspace ? 0 : undefined}
                aria-expanded={!menu.path && (isWeavingWorkspace || isInstallmentsWorkspace) ? (isInstallmentsWorkspace ? openInstallmentsMobileMenu : openWeavingMobileMenu) === menu.label : undefined}
                onClick={() => {
                  if (menu.path) {
                    handleMobileMenuPath(menu.path);
                  } else if (isWeavingWorkspace || isInstallmentsWorkspace) {
                    const setter = isInstallmentsWorkspace ? setOpenInstallmentsMobileMenu : setOpenWeavingMobileMenu;
                    setter((current) => current === menu.label ? '' : menu.label);
                  }
                }}
                onKeyDown={(event) => {
                  if ((menu.path || isWeavingWorkspace || isInstallmentsWorkspace) && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    if (menu.path) {
                      handleMobileMenuPath(menu.path);
                    } else {
                      const setter = isInstallmentsWorkspace ? setOpenInstallmentsMobileMenu : setOpenWeavingMobileMenu;
                      setter((current) => current === menu.label ? '' : menu.label);
                    }
                  }
                }}
              >
                <span>{t(menu.label)}</span>
                {!menu.path && (isWeavingWorkspace || isInstallmentsWorkspace) && (
                  <FaChevronDown
                    aria-hidden="true"
                    className={`flex-shrink-0 text-xs transition-transform ${
                      (isInstallmentsWorkspace ? openInstallmentsMobileMenu : openWeavingMobileMenu) === menu.label ? 'rotate-180' : ''
                    }`}
                  />
                )}
              </div>

              {!menu.path &&
                (!(isWeavingWorkspace || isInstallmentsWorkspace) || (isInstallmentsWorkspace ? openInstallmentsMobileMenu : openWeavingMobileMenu) === menu.label) &&
                menu.sections?.map((section, sIndex) => (
                  <div key={sIndex} className="border-t border-slate-100 py-1">
                    {(isWeavingWorkspace || isInstallmentsWorkspace) && (
                      <div className="px-6 pb-1 pt-2 text-[11px] font-extrabold uppercase text-slate-400">
                        {t(section.title)}
                      </div>
                    )}
                    {section.items?.map((item, iIndex) => (
                      <div
                        key={iIndex}
                        className="min-h-10 cursor-pointer px-6 py-2 text-sm hover:bg-gray-100"
                        role={isInstallmentsWorkspace ? 'button' : undefined}
                        tabIndex={isInstallmentsWorkspace ? 0 : undefined}
                        onClick={() => {
                          setShowMobileMenu(false);
                          if (isInstallmentsWorkspace) setOpenInstallmentsMobileMenu('');
                          navigate(item.path);
                        }}
                        onKeyDown={isInstallmentsWorkspace ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setShowMobileMenu(false);
                            setOpenInstallmentsMobileMenu('');
                            navigate(item.path);
                          }
                        } : undefined}
                      >
                        {t(item.label)}
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}

      {/* SEARCH */}
      <div className={`${isInstallmentsWorkspace ? 'hidden' : 'hidden xl:flex'} flex-1 justify-center px-8`}>
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onKeyDown={handleSearch}
          placeholder={t('common.searchEnter')}
          className="w-full max-w-md px-4 py-1.5 rounded-full border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
        />
      </div>

      {/* RIGHT SIDE */}
      <div className="trading-mobile-header__right flex items-center gap-2 sm:gap-4">
        <button
          type="button"
          onClick={() => {
            onDismissMobilePanels();
            if (isMobile) setShowMobileMenu(false);
            setOpenNotebookSession('');
            setCalculatorOpen(true);
          }}
          title="Calculator"
          aria-label="Open calculator"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-700 transition hover:bg-cyan-50 hover:text-cyan-700"
        >
          <FaCalculator aria-hidden="true" />
        </button>
        {notebookSessionKey && <button type="button"
          onClick={() => {
            onDismissMobilePanels();
            if (isMobile) setShowMobileMenu(false);
            setCalculatorOpen(false);
            setLoadedNotebookSession(notebookSessionKey);
            setOpenNotebookSession(notebookSessionKey);
          }}
          title={t('notepad.title')} aria-label={t('notepad.title')} aria-haspopup="dialog"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-700 transition hover:bg-cyan-50 hover:text-cyan-700">
          <FaBook aria-hidden="true" />
        </button>}
        {/* Install */}
        {deferredPrompt && !isInstalled && (
          <button
            onClick={handleInstallClick}
            className="trading-mobile-header__install bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-3 py-1.5 rounded text-sm shadow hover:scale-105 transition"
          >
            {t('common.installApp')}
          </button>
        )}

        {/* Notification + Refresh */}
        <div className="trading-mobile-header__quick-actions flex items-center gap-2 sm:gap-3">
          {/* Refresh */}
          <button
            type="button"
            onClick={() => {
              if (location.pathname.replace(/\/$/, '') === '/travel/dashboard') {
                navigate(location.pathname + location.search + location.hash, {
                  replace: true, state: { ...location.state, refreshTravelDashboard: Date.now() },
                });
              } else window.location.reload();
            }}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-slate-700 transition hover:bg-slate-100 hover:text-green-600"
            title={t('travel.common.refresh')}
            aria-label={t('travel.common.refresh')}
          >
            <FaSyncAlt aria-hidden="true" />
          </button>

          {/* Notification */}
          {!isInstallmentsWorkspace && <button
            type="button"
            data-right-panel-toggle="true"
            onClick={() => {
              if (isTravelWorkspace && onOpenTravelReminderCenter) {
                onOpenTravelReminderCenter();
                return;
              }

              toggleRightPanel();
            }}
            title={
              isTravelWorkspace
                ? t('travel.reminders.openCenter')
                : isWeavingWorkspace
                  ? t('weaving.layout.toggleRightPanel')
                  : t('dashboard.togglePanel')
            }
            aria-label={
              isTravelWorkspace
                ? t('travel.reminders.openCenter')
                : isWeavingWorkspace
                  ? t('weaving.layout.toggleRightPanel')
                  : t('dashboard.togglePanel')
            }
            aria-expanded={isTravelWorkspace ? undefined : isRightPanelOpen}
            aria-controls={!isTravelWorkspace && isRightPanelOpen ? 'smart-right-panel' : undefined}
            className={`relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition hover:bg-slate-100 ${
              isTravelWorkspace && travelReminderAlertCount > 0
                ? 'text-amber-600 hover:text-amber-700'
                : 'text-slate-700 hover:text-blue-600'
            }`}
          >
            <FaBell aria-hidden="true" />

            {visibleAlertCount > 0 && (
              <span
                className={`absolute -right-1 -top-1 min-w-[16px] rounded-full px-1.5 py-[0px] text-center text-[9px] text-white shadow ${
                  isTravelWorkspace
                    ? 'bg-gradient-to-r from-amber-500 to-orange-500'
                    : 'bg-gradient-to-r from-red-500 to-pink-500'
                }`}
              >
                {visibleAlertCount}
              </span>
            )}
          </button>}
        </div>

        {/* Travel Right Panel */}
        {isTravelWorkspace && (
          <button
            type="button"
            data-right-panel-toggle="true"
            onClick={toggleRightPanel}
            aria-expanded={isRightPanelOpen}
            aria-controls={isRightPanelOpen ? 'smart-right-panel' : undefined}
            title={t('dashboard.togglePanel')}
            aria-label={t('dashboard.togglePanel')}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-md transition ${
              isRightPanelOpen
                ? 'bg-cyan-50 text-cyan-700'
                : 'text-slate-700 hover:bg-slate-100 hover:text-cyan-700'
            }`}
          >
            <FaBars aria-hidden="true" />
          </button>
        )}

        {/* USER MENU */}
        <div className="trading-mobile-header__user relative" ref={userMenuRef}>
          <div
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-slate-700 transition hover:bg-slate-100 hover:text-blue-600"
          >
            <FaUserCircle aria-hidden="true" />
          </div>

          {showUserMenu && (
            <div
              dir={lang === 'ur' ? 'rtl' : 'ltr'}
              className={`trading-mobile-header__user-menu absolute mt-2 w-52 bg-white border rounded shadow-lg z-50 ${
                lang === 'ur' ? 'left-0 text-right' : 'right-0 text-left'
              }`}
            >
              <div
                onClick={() => {
                  navigateFromHeader('/personal-info');
                  setShowUserMenu(false);
                }}
                className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer"
              >
                👤 {t('auth.personalInfo')}
              </div>

              <div
                onClick={() => {
                  navigateFromHeader('/business-info');
                  setShowUserMenu(false);
                }}
                className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer"
              >
                🏢 {t('business.title')}
              </div>

              <div
                onClick={() => {
                  navigateFromHeader('/backup');
                  setShowUserMenu(false);
                }}
                className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer"
              >
                {t('backup.title')}
              </div>

              {(hasPermission('settings.print', user) || weavingAccess.packing || weavingAccess.manage || (isOwner && !localTrading && activeWorkspace === MODULE_KEYS.TRADING)) && (
                <button type="button" className="block w-full text-start px-4 py-2 text-sm hover:bg-gray-100"
                  onClick={() => {
                    navigateFromHeader(activeWorkspace === MODULE_KEYS.TRADING ? '/settings' : '/settings?workspace=' + activeWorkspace + (isWeavingWorkspace ? '&moduleScope=weaving' : ''));
                    setShowUserMenu(false);
                  }}>
                  {t('book.settings')}
                </button>
              )}
              <OfflineMenuLink
                onOpen={() => {
                  navigate('/offline');
                  setShowUserMenu(false);
                }}
              />

              {isOwner && (
                <>
                  <div className="border-t my-1"></div>

                  <div
                    onClick={() => {
                      navigateFromHeader('/staff');
                      setShowUserMenu(false);
                    }}
                    className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer"
                  >
                    👥 Staff Management
                  </div>

                  <div
                    onClick={() => {
                      navigateFromHeader(
                        '/activity-log',
                        '/travel/activity-log',
                        '/weaving/activity-log'
                      );
                      setShowUserMenu(false);
                    }}
                    className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer"
                  >
                    📋 Activity Log
                  </div>
                </>
              )}
              <div className="border-t"></div>

              {/* Language */}
              <button
                onClick={() => changeLanguage(lang === 'en' ? 'ur' : 'en')}
                className="flex items-center gap-1 text-sm px-3 py-1.5 rounded-xl bg-gradient-to-r from-purple-500 via-indigo-500 to-blue-600 text-white shadow-md hover:shadow-xl hover:scale-105 transition-all duration-200 border border-white/20 backdrop-blur-sm"
              >
                {lang === 'en' ? '🌐 اردو' : '🌐 EN'}
              </button>

              <div
                onClick={async () => {
                  setOpenNotebookSession('');
                  await clearOfflineRead();
                  clearInstallmentsMasterCache();
                  clearTradingLedgerCache();
                  localStorage.removeItem('token');
                  localStorage.removeItem('userId');
                  localStorage.removeItem('user');

                  navigate('/');
                }}
                className="px-4 py-2 text-sm text-red-600 hover:bg-gray-100 cursor-pointer"
              >
                {t('auth.logout')}
              </div>
            </div>
          )}
        </div>
      </div>
      <UniversalCalculator
        key={calculatorModule}
        open={calculatorOpen}
        onClose={() => setCalculatorOpen(false)}
        moduleName={calculatorModule.charAt(0).toUpperCase() + calculatorModule.slice(1)}
      />
      {notebookSessionKey && loadedNotebookSession === notebookSessionKey && <Suspense fallback={null}>
        <PersonalNotepad key={notebookSessionKey} sessionKey={notebookSessionKey}
          open={openNotebookSession === notebookSessionKey} onClose={() => setOpenNotebookSession('')} />
      </Suspense>}

      {showMessagePopup && (
        <div className="fixed top-5 right-5 z-50 max-w-[300px]">
          <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-4 py-3 rounded-xl shadow-xl flex items-start gap-3 backdrop-blur-sm border border-white/20">
            <div className="flex-1 text-sm leading-relaxed">
              {notificationMsg}
              {invoiceNotice && /^[a-f0-9]{24}$/.test(invoiceNotice.documentId || '') &&
                ['sale', 'purchase', 'receipt', 'payment'].includes(invoiceNotice.kind) && <div className="mt-2 flex flex-wrap gap-2">
                  {hasPermission({ sale: 'sales.view', purchase: 'purchases.view', receipt: 'receive_payments.view',
                    payment: 'pay_bills.view' }[invoiceNotice.kind]) &&
                    <button className="rounded bg-white/20 px-2 py-1" type="button" onClick={() => {
                      const { kind, documentId } = invoiceNotice;
                      setShowMessagePopup(false);
                      navigate({ sale: '/create-sale?invoiceId=', purchase: '/purchase-invoice/', receipt: '/receive-payments/edit/',
                        payment: '/pay-bills/edit/' }[kind] + documentId);
                    }}>{t('view')}</button>}
                  {['sale', 'purchase'].includes(invoiceNotice.kind) && hasPermission(invoiceNotice.kind === 'sale' ? 'sales.print' : 'purchases.view') &&
                    <button className="rounded bg-white/20 px-2 py-1" type="button" disabled={noticeDownloading} onClick={async () => {
                      setNoticeDownloading(true);
                      setNoticeError('');
                      try {
                        const { kind, documentId, finalNumber } = invoiceNotice;
                        await downloadBackendPdf({ url: baseUrl + '/api/print/' + kind + '-pdf/' + documentId + '?' + buildPrintQuery(),
                          fileName: 'Invoice-' + finalNumber + '.pdf' });
                      } catch { setNoticeError(t('alerts.pdfFailed')); }
                      finally { setNoticeDownloading(false); }
                    }}>PDF</button>}
                </div>}
              {noticeError && <p role="alert">{noticeError}</p>}
            </div>

            <button
              onClick={() => {
                localStorage.setItem('seenNotification', notificationMsg);
                setShowMessagePopup(false);
              }}
              className="text-white/80 hover:text-white text-sm font-bold"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TopHeader;
