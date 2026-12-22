export const matchesProduct = (product, query) =>
  (product.name || '').toLowerCase().includes(query.toLowerCase()) ||
  Boolean(product.itemCode && String(product.itemCode).includes(query.trim()));

export const prioritizeItemCode = (query) => (a, b) =>
  Number(Boolean(b.itemCode && String(b.itemCode) === query.trim())) -
  Number(Boolean(a.itemCode && String(a.itemCode) === query.trim()));
