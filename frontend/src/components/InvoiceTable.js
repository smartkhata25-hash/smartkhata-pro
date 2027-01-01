import React, { useRef, useEffect } from 'react';
import ProductDropdown from './ProductDropdown';
import { t } from '../i18n/i18n';
import { formatMoneyDisplay, getPurchaseLineAmount, roundMoney } from '../utils/money';

const blankRow = () => ({
  search: '',
  name: '',
  productId: '',
  description: '',
  cost: 0,
  quantity: '',
  rate: 0,
  amount: 0,
});

const isInvoiceItemRowUsed = (row = {}) =>
  Boolean(
    row.productId ||
      String(row.search || '').trim() ||
      String(row.name || '').trim()
  );

const ensureTrailingBlankInvoiceRow = (rows = []) => {
  const safeRows = Array.isArray(rows) ? rows : [];
  const lastUsedIndex = safeRows.reduce(
    (lastIndex, row, index) => (isInvoiceItemRowUsed(row) ? index : lastIndex),
    -1
  );
  const hasBlankAfterLastUsed = safeRows
    .slice(lastUsedIndex + 1)
    .some((row) => !isInvoiceItemRowUsed(row));

  return hasBlankAfterLastUsed ? safeRows : [...safeRows, blankRow()];
};

// Shows money formatted while idle and the plain number while being edited.
// Only the rendered text is formatted; the item's stored amount is untouched.
const AmountInput = ({ amount, onChange, onFocus, ...props }) => {
  const [draft, setDraft] = React.useState(null);
  const editing = draft !== null;

  return (
    <input
      {...props}
      type={editing ? 'number' : 'text'}
      inputMode="decimal"
      value={editing ? draft : amount ? formatMoneyDisplay(roundMoney(amount)) : ''}
      onFocus={(e) => {
        setDraft(amount ? String(roundMoney(amount)) : '');
        onFocus && onFocus(e);
      }}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        if (editing) setDraft(e.target.value);
        onChange(e);
      }}
    />
  );
};

const InvoiceTable = ({
  items,
  setItems,
  products,
  handleQtyRateChange,
  clearOnFocus,
  onProductChange,
  onEmptyRowExit,
  historyAutoMode,
  hideCost,
  mode = 'sale',
}) => {
  const qtyRefs = useRef([]);
  const rateRefs = useRef([]);
  const itemRefs = useRef([]);

  useEffect(() => {
    const createdProductId = localStorage.getItem('lastCreatedProductId');
    const createdProductRow = localStorage.getItem('lastCreatedProductRow');

    if (!createdProductId || createdProductRow === null) return;
    if (!products || products.length === 0) return;

    const rowIndex = Number(createdProductRow);

    if (Number.isNaN(rowIndex)) return;
    if (!items[rowIndex]) return;

    const product = products.find((p) => p._id === createdProductId);

    if (!product) return;

    const updated = [...items];

    const qty = Number(updated[rowIndex].quantity) || 1;

    updated[rowIndex] = {
      ...updated[rowIndex],

      search: product.name,
      name: product.name,
      productId: product._id,
      description: product.description || '',

      ...(mode !== 'purchase' && {
        cost: product.unitCost || 0,
        rate: product.salePrice || 0,
        amount: qty * (product.salePrice || 0),
      }),

      ...(mode === 'purchase' && {
        cost: product.salePrice || 0,
        rate: product.unitCost || 0,
        amount: getPurchaseLineAmount(qty, product.unitCost || 0),
        purchaseAmountPending: false,
      }),

      quantity: qty,
    };

    setItems(ensureTrailingBlankInvoiceRow(updated));

    onProductChange && onProductChange(product._id, rowIndex);

    localStorage.removeItem('lastCreatedProductId');
    localStorage.removeItem('lastCreatedProductRow');
    localStorage.removeItem('lastCreatedProductQuery');

    setTimeout(() => {
      qtyRefs.current[rowIndex]?.focus();
    }, 100);
  }, [products, items, mode, setItems, onProductChange]);

  useEffect(() => {
    const normalizedItems = ensureTrailingBlankInvoiceRow(items);

    if (normalizedItems !== items) {
      setItems(normalizedItems);
    }
  }, [items, setItems]);

  const clearItemRow = (index) => {
    const updated = [...items];

    updated[index] = blankRow();

    setItems(ensureTrailingBlankInvoiceRow(updated));

    onProductChange && onProductChange('', index);
  };

  // ✅ Keyboard Arrow Navigation
  const handleArrowNavigation = (e, rowIndex, field) => {
    // ⬇️ DOWN
    if (e.key === 'ArrowDown') {
      e.preventDefault();

      if (field === 'item') {
        itemRefs.current[rowIndex + 1]?.focus();
      }

      if (field === 'qty') {
        qtyRefs.current[rowIndex + 1]?.focus();
      }

      if (field === 'rate') {
        rateRefs.current[rowIndex + 1]?.focus();
      }
    }

    // ⬆️ UP
    if (e.key === 'ArrowUp') {
      e.preventDefault();

      if (field === 'item') {
        itemRefs.current[rowIndex - 1]?.focus();
      }

      if (field === 'qty') {
        qtyRefs.current[rowIndex - 1]?.focus();
      }

      if (field === 'rate') {
        rateRefs.current[rowIndex - 1]?.focus();
      }
    }

    // ➡️ RIGHT
    if (e.key === 'ArrowRight') {
      e.preventDefault();

      if (field === 'item') {
        qtyRefs.current[rowIndex]?.focus();
      }

      if (field === 'qty') {
        rateRefs.current[rowIndex]?.focus();
      }
    }

    // ⬅️ LEFT
    if (e.key === 'ArrowLeft') {
      e.preventDefault();

      if (field === 'qty') {
        itemRefs.current[rowIndex]?.focus();
      }

      if (field === 'rate') {
        qtyRefs.current[rowIndex]?.focus();
      }
    }
  };

  // Lets the mobile invoice layouts widen numeric columns so that no digit is clipped.
  const longest = format => Math.max(1, ...items.map(row => String(format(row)).length));
  const columnSizes = {
    '--qty-ch': longest(row => row.quantity || ''),
    '--cost-ch': longest(row =>
      mode === 'purchase' ? (row.rate ? roundMoney(row.rate) : '') : formatMoneyDisplay(row.cost)
    ),
    '--rate-ch': longest(row => row.rate || ''),
    '--amount-ch': longest(row => (row.amount ? formatMoneyDisplay(roundMoney(row.amount)) : '')),
  };

  return (
    <div className="overflow-x-auto mt-2" style={{ WebkitOverflowScrolling: 'touch' }}>
      {/* isolate keeps the header's z-index local to this scroll box */}
      <div className="isolate max-h-[35vh] md:max-h-[50vh] overflow-y-auto border rounded">
        <table className={`pi-items${hideCost ? ' pi-no-cost' : ''} w-full border text-xs md:text-sm leading-none`} style={columnSizes}>
          {/* Above the positioned item-search wrappers in the rows, which would otherwise paint over it */}
          <thead className="bg-gray-100 sticky top-0 z-10">
            <tr>
              <th className="pi-index border px-2 py-1 md:p-1">#</th>

              <th className="pi-item border px-2 py-1 md:p-1 w-[35%]">{t('item')}</th>

              <th className="border px-2 py-1 md:p-1 hidden md:table-cell">{t('description')}</th>

              {/* 🔥 PURCHASE MODE */}
              {mode === 'purchase' ? (
                <>
                  <th className="pi-qty border px-2 py-1 md:p-1">{t('qty')}</th>

                  {!hideCost && <th className="pi-cost border px-2 py-1 md:p-1">Cost</th>}

                  <th className="pi-amount border px-2 py-1 md:p-1">{t('amount')}</th>

                  <th className="pi-sale-price border px-2 py-1 md:p-1">Sale Price</th>
                </>
              ) : (
                <>
                  {!hideCost && <th className="pi-cost border px-2 py-1 md:p-1">{t('cost')}</th>}

                  <th className="pi-qty border px-2 py-1 md:p-1">{t('qty')}</th>

                  <th className="pi-rate border px-2 py-1 md:p-1">{t('rate')}</th>

                  <th className="pi-amount border px-2 py-1 md:p-1">
                    <div className="flex items-center justify-between">
                      <span>{t('amount')}</span>
                    </div>
                  </th>
                </>
              )}
            </tr>
          </thead>

          <tbody>
            {items.map((item, index) => (
              <tr key={index} className="text-xs md:text-sm h-5">
                <td className="border px-1 py-0 md:p-0 text-center">{index + 1}</td>

                {/* ✅ Item */}
                <td className="pi-item border px-1 py-0 md:p-0">
                  <ProductDropdown
                    inputRef={(el) => (itemRefs.current[index] = el)}
                    onGridKeyDown={(e) => handleArrowNavigation(e, index, 'item')}
                    productList={products}
                    value={item.search}
                    rowIndex={index}
                    onClear={() => clearItemRow(index)}
                    onSelect={(product) => {
                      console.log('📦 Product SELECTED:', product._id, product.name);
                      const updated = [...items];
                      const qty = Number(updated[index].quantity) || 1;

                      updated[index] = {
                        ...updated[index],
                        search: product.name,
                        name: product.name,
                        productId: product._id,
                        description: product.description || '',

                        // ✅ SALE MODE
                        ...(mode !== 'purchase' && {
                          cost: product.unitCost || 0,
                          rate: product.salePrice || 0,
                          amount: qty * (product.salePrice || 0),
                        }),

                        // ✅ PURCHASE MODE
                        ...(mode === 'purchase' && {
                          // Sale Price
                          cost: product.salePrice || 0,

                          // Purchase Cost
                          rate: product.unitCost || 0,

                          // Qty × Cost
                          amount: getPurchaseLineAmount(qty, product.unitCost || 0),
                          purchaseAmountPending: false,
                        }),

                        quantity: qty,
                      };

                      onProductChange && onProductChange(product._id, index);

                      setItems(ensureTrailingBlankInvoiceRow(updated));

                      window.dispatchEvent(new CustomEvent('show-history'));

                      setTimeout(() => qtyRefs.current[index]?.focus(), 50);
                    }}
                  />
                </td>

                {/* Description */}
                <td className="border p-1 hidden md:table-cell">
                  <input
                    value={item.description || ''}
                    onChange={(e) => {
                      const updated = [...items];
                      updated[index].description = e.target.value;
                      setItems(updated);
                    }}
                    onKeyDown={(e) => {
                      const rowIsEmpty = !item.productId && !item.search;

                      if (e.key === 'Tab' && !e.shiftKey && rowIsEmpty) {
                        e.preventDefault();

                        onEmptyRowExit && onEmptyRowExit();
                      }
                    }}
                    className="w-full border-0 px-1 py-0.5 md:p-1"
                  />
                </td>

                {/* 🔥 PURCHASE MODE ROW */}
                {mode === 'purchase' ? (
                  <>
                    {/* Qty */}
                    <td className="border p-0">
                      <input
                        ref={(el) => (qtyRefs.current[index] = el)}
                        onKeyDown={(e) => handleArrowNavigation(e, index, 'qty')}
                        type="number"
                        step="any"
                        value={item.quantity || ''}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          handleQtyRateChange(index, 'quantity', e.target.value);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center h-6 no-spinner"
                      />
                    </td>

                    {/* Cost */}
                    <td className="border p-0">
                      <input
                        ref={(el) => (rateRefs.current[index] = el)}
                        onKeyDown={(e) => handleArrowNavigation(e, index, 'rate')}
                        type="number"
                        step="any"
                        value={item.rate ? roundMoney(item.rate) : ''}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          handleQtyRateChange(index, 'rate', e.target.value);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center h-6 no-spinner"
                      />
                    </td>

                    {/* Amount */}
                    <td className="border p-0">
                      <AmountInput
                        step="any"
                        amount={item.amount}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          handleQtyRateChange(index, 'amount', e.target.value);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center h-6 no-spinner"
                      />
                    </td>

                    {/* Sale Price */}
                    <td className="pi-sale-price border p-0">
                      <input
                        ref={(el) => (rateRefs.current[index] = el)}
                        onKeyDown={(e) => handleArrowNavigation(e, index, 'rate')}
                        type="number"
                        step="any"
                        value={item.cost || ''}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          handleQtyRateChange(index, 'cost', e.target.value);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center h-6 no-spinner"
                      />
                    </td>
                  </>
                ) : (
                  <>
                    {/* Cost */}
                    {!hideCost && (
                      <td className="pi-cost border px-2 py-1 md:p-1 text-center">
                        {formatMoneyDisplay(item.cost)}
                      </td>
                    )}

                    {/* Qty */}
                    <td className="border p-0">
                      <input
                        ref={(el) => (qtyRefs.current[index] = el)}
                        onKeyDown={(e) => handleArrowNavigation(e, index, 'qty')}
                        type="number"
                        value={item.quantity || ''}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          handleQtyRateChange(index, 'quantity', e.target.value);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center h-6 no-spinner"
                      />
                    </td>

                    {/* Rate */}
                    <td className="border p-0">
                      <input
                        ref={(el) => (rateRefs.current[index] = el)}
                        onKeyDown={(e) => handleArrowNavigation(e, index, 'rate')}
                        type="number"
                        value={item.rate || ''}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          handleQtyRateChange(index, 'rate', e.target.value);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center no-spinner"
                      />
                    </td>

                    {/* Amount */}
                    <td className="border p-0">
                      <AmountInput
                        amount={item.amount}
                        onChange={(e) => {
                          if (!item.productId && !item.search) return;

                          const updated = [...items];

                          const amount = Number(e.target.value) || 0;
                          const qty = Number(updated[index].quantity) || 0;

                          updated[index].amount = amount;

                          if (qty > 0) {
                            updated[index].rate = roundMoney(amount / qty);
                          } else {
                            updated[index].rate = 0;
                          }

                          setItems(updated);
                        }}
                        onFocus={clearOnFocus}
                        className="w-full border-0 p-0 text-center h-6 no-spinner"
                      />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default InvoiceTable;
