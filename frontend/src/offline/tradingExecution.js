const routeOperations = {
  '/create-sale': ['sale.create'],
  '/purchase-invoice': ['purchase.create'],
  '/receive-payments/new': ['receipt.create'],
  '/pay-bills/new': ['pay-bill.create'],
  '/refunds/new': ['sale-return.create'],
  '/purchase-returns/new': ['purchase-return.create'],
  '/add-expense': ['expense.post'],
  '/accounts': ['transfer.create', 'opening.post', 'opening.account'],
  '/accounts/cash': ['transfer.create', 'opening.post'],
  '/accounts/bank': ['transfer.create', 'opening.post'],
  '/inventory-adjust': ['stock.adjust', 'stock.opening'],
  '/journal-entries': ['journal.create'],
  '/business-value': ['asset.post', 'asset.sell'],
  '/customers': ['customer.create', 'customer.update'],
  '/suppliers': ['supplier.create', 'supplier.update'],
  '/parties': ['party.create', 'party.update'],
  '/add-product': ['product.create', 'product.update'],
};

// The Sale Invoice form is mounted on two routes (the Dashboard and the Sales menu open /sales); both are the same page.
const routeAliases = { '/sales': '/create-sale' };
export const canonicalTradingRoute = (pathname) => (Object.hasOwn(routeAliases, pathname) ? routeAliases[pathname] : pathname);

export function resolveTradingExecution(rawPathname, { online, writer }) {
  const pathname = canonicalTradingRoute(rawPathname);
  const operations = Object.hasOwn(routeOperations, pathname) ? routeOperations[pathname] : null;
  if (writer && operations) return { mode: 'windows-writer', operations };
  return { mode: online ? 'cloud' : 'read-only' };
}

export const offlineEntryRoutes = Object.entries(routeOperations)
  .filter(([path]) => !['/accounts/cash', '/accounts/bank', '/business-value'].includes(path))
  .map(([path, types]) => ({ path, type: types[0] }));

// Original pages that open with local data while this computer works offline (the menu marks the rest as online-only).
const localPages = new Set(['/dashboard', '/offline', '/create-sale', '/purchase-invoice', '/accounts', '/accounts/cash', '/accounts/bank',
  '/customers', '/suppliers', '/parties', '/add-product', '/inventory', '/receive-payments/new', '/pay-bills/new', '/inventory-adjust',
  '/add-expense', '/journal-entries', '/purchase-returns/new', '/refunds/new']);
export function worksOffline(rawPathname) {
  const pathname = canonicalTradingRoute(rawPathname);
  return localPages.has(pathname) || Object.hasOwn(routeOperations, pathname) || /^\/(product|customer|supplier)-ledger(?:\/[a-f0-9]{24})?$/.test(pathname);
}

export function correctionPath(type) {
  return Object.keys(routeOperations).find((path) => routeOperations[path].includes(type));
}
