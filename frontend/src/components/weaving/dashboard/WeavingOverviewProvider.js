import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import axios from 'axios';
import { getAccounts } from '../../../services/accountService';
import { getEmployeeSummary } from '../../../services/employeeService';
import { getWeavingAttendanceSummary } from '../../../services/weavingAttendanceService';
import { getOutstanding, getSizingStock } from '../../../services/weavingCommercialService';
import { getFabricStock } from '../../../services/weavingFoldingService';
import { listWeavingLooms } from '../../../services/weavingOperationsService';
import { getWeavingDashboardSummary } from '../../../services/weavingReportService';
import { getYarnStockSummary } from '../../../services/weavingYarnStockService';
import { hasPermission } from '../../../utils/permissionHelper';
import { WEAVING_MODULE_SCOPE } from '../../../utils/weavingContext';
import { createWeavingOverviewStore, weavingMutationSources } from './weavingOverviewData';

const emptySnapshot = {};
const noop = () => {};
const inactiveStore = {
  getSnapshot: () => emptySnapshot,
  subscribe: () => noop,
  observe: () => noop,
  invalidate: noop,
};
const OverviewContext = createContext(inactiveStore);

const overviewLoaders = {
  accounts: () => getAccounts({ forceRefresh: true, moduleScope: WEAVING_MODULE_SCOPE, requireValidResponse: true }),
  employee: () => getEmployeeSummary({
    moduleScope: WEAVING_MODULE_SCOPE,
    params: { includeSalaryDue: hasPermission('payroll.view') },
  }),
  attendance: getWeavingAttendanceSummary,
  outstanding: getOutstanding,
  sizing: getSizingStock,
  fabric: getFabricStock,
  looms: listWeavingLooms,
  operations: getWeavingDashboardSummary,
  yarn: getYarnStockSummary,
};

export function WeavingOverviewProvider({ children, active }) {
  const token = active ? localStorage.getItem('token') : null;
  const store = useMemo(() => token ? createWeavingOverviewStore(overviewLoaders) : null, [token]);

  useEffect(() => {
    if (!store) return undefined;
    const interceptor = axios.interceptors.response.use((response) => {
      const config = response.config;
      const authorization = config?.headers?.Authorization || config?.headers?.authorization;
      if (authorization === `Bearer ${token}` && localStorage.getItem('token') === token) {
        const keys = weavingMutationSources(config);
        if (keys.length) store.invalidate(keys);
      }
      return response;
    });
    return () => axios.interceptors.response.eject(interceptor);
  }, [store, token]);

  return <OverviewContext.Provider value={store || inactiveStore}>{children}</OverviewContext.Provider>;
}

export function useWeavingOverview(sources) {
  const store = useContext(OverviewContext);
  const data = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => store.observe(sources), [store, sources]);
  return { data, loading: sources.some((key) => !(key in data)), refresh: store.invalidate };
}
