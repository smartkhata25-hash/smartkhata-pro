import React, { useState, useEffect, useRef } from 'react';
import { bulkCreateProducts, fetchProducts } from '../services/inventoryService';
import { getCategories } from '../services/categoryService';
import { t } from '../i18n/i18n';

import CategoryDropdown from '../components/CategoryDropdown';
import HighlightWrapper from '../components/HighlightWrapper';
import ProductDropdown from '../components/ProductDropdown';
import useFormPersist from '../hooks/useFormPersist';
import { inventoryChanged } from '../utils/inventorySync';

const blankProduct = () => ({
  name: '',
  rackNo: '',
  categoryId: '',
  unit: 'piece',
  unitCost: '',
  salePrice: '',
  stock: '',
  lowStockThreshold: '',
  description: '',
});

const createDefaultRows = () => Array.from({ length: 20 }, () => blankProduct());

const BULK_PRODUCT_FIELDS = [
  'name',
  'categoryId',
  'rackNo',
  'unit',
  'unitCost',
  'salePrice',
  'stock',
  'lowStockThreshold',
  'description',
];

const hasMeaningfulProductDraft = (product = {}) =>
  Boolean(
    String(product.name || '').trim() ||
      String(product.rackNo || '').trim() ||
      String(product.categoryId || '').trim() ||
      (String(product.unit || '').trim() && String(product.unit || '').trim() !== 'piece') ||
      String(product.unitCost || '').trim() ||
      String(product.salePrice || '').trim() ||
      String(product.stock || '').trim() ||
      String(product.lowStockThreshold || '').trim() ||
      String(product.description || '').trim()
  );

const shouldSaveBulkProductDraft = (rows) =>
  Array.isArray(rows) && rows.some(hasMeaningfulProductDraft);

const MultipleProductForm = ({ codeSettings, inventoryProducts, onBulkAdd, onClose }) => {
  const [products, setProducts] = useState(() => createDefaultRows());
  const [categories, setCategories] = useState([]);
  const [loadedProducts, setAllProducts] = useState([]);
  const allProducts = inventoryProducts || loadedProducts;
  const [activeCell, setActiveCell] = useState(null);
  const userId = localStorage.getItem('userId') || 'default';
  const businessOwnerId = localStorage.getItem('businessOwnerId') || '';
  const bulkDraftKey = `bulk_products_draft_${businessOwnerId || userId}`;

  const scrollRef = useRef();
  // 📱 Mobile detection
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const { clear: clearBulkDraft } = useFormPersist(bulkDraftKey, products, setProducts, {
    expiryHours: 24,
    delay: 600,
    shouldSave: shouldSaveBulkProductDraft,
  });

  useEffect(() => {
    loadCategories();
    if (!inventoryProducts) loadAllProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const loadCategories = async () => {
    const data = await getCategories();
    setCategories(data);
  };

  const loadAllProducts = async () => {
    try {
      const data = await fetchProducts();
      setAllProducts(data || []);
    } catch (err) {
      console.error('Failed to load products');
    }
  };

  const handleChange = (index, e) => {
    const updated = [...products];
    updated[index][e.target.name] = e.target.value;
    setProducts(updated);

    if (index === products.length - 1 && e.target.name === 'name' && e.target.value.trim() !== '') {
      setProducts([...products, blankProduct()]);
      setTimeout(() => {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }, 100);
    }
  };

  const removeRow = (index) => {
    const updated = products.filter((_, i) => i !== index);
    setProducts(updated);
  };

  const handleSubmit = async (action) => {
    try {
      const cleaned = products.filter((p) => p.name && p.unitCost);
      if (cleaned.length === 0) return alert(t('alerts.noValidProducts'));

      const created = await bulkCreateProducts(cleaned);

      if (created) {
        clearBulkDraft();

        const newProducts = Array.isArray(created) ? created : [created];

        inventoryChanged();
        if (onBulkAdd) onBulkAdd(inventoryProducts ? null : await fetchProducts());

        // 🔥 NEW: categories بھی update کرو
        setCategories((prev) => {
          const newCats = newProducts
            .map((p) => p.categoryId)
            .filter((c) => c && !prev.find((x) => x._id === c._id));

          return [...prev, ...newCats];
        });

        if (action === 'close') {
          onClose();
        } else if (action === 'new') {
          setProducts(createDefaultRows());
          scrollRef.current.scrollTop = 0;
        }
      } else {
        alert(t('alerts.emptyServerResponse'));
      }
    } catch (err) {
      alert(err?.response?.data?.error || t('alerts.productSaveError'));
    }
  };

  const handleClear = () => {
    clearBulkDraft();
    setProducts(createDefaultRows());
    scrollRef.current.scrollTop = 0;
  };

  const focusGridCell = (rowIndex, colIndex) => {
    const target = scrollRef.current?.querySelector(
      `[data-bulk-product-row="${rowIndex}"][data-bulk-product-col="${colIndex}"]`
    );

    target?.focus();
  };

  const handleKeyNavigation = (e, rowIndex, colIndex) => {
    const key = e.key;
    let nextRow = rowIndex;
    let nextCol = colIndex;

    if (key === 'ArrowDown') {
      nextRow = rowIndex + 1;
    } else if (key === 'ArrowUp') {
      nextRow = rowIndex - 1;
    } else if (key === 'ArrowRight') {
      nextCol = colIndex + 1;
    } else if (key === 'ArrowLeft') {
      nextCol = colIndex - 1;
    } else {
      return;
    }

    if (
      nextRow < 0 ||
      nextRow >= products.length ||
      nextCol < 0 ||
      nextCol >= BULK_PRODUCT_FIELDS.length
    ) {
      return;
    }

    e.preventDefault();
    focusGridCell(nextRow, nextCol);
  };

  return (
    <div style={{ padding: isMobile ? '2px' : '10px' }}>
      <h3 style={{ fontWeight: '700', marginBottom: '10px' }}>
        📥 {t('inventory.addMultipleProducts')}
      </h3>

      <div
        ref={scrollRef}
        style={{
          maxHeight: '70vh',
          overflowY: 'auto',
          overflowX: 'auto',
          borderRadius: isMobile ? '8px' : '12px',
          background: '#ffffff',
          boxShadow: isMobile ? 'none' : '0 4px 20px rgba(0,0,0,0.08)',
          border: '1px solid #e5e7eb',
        }}
      >
        <table
          style={{
            width: isMobile ? '650px' : '100%',
            borderCollapse: 'collapse',
            tableLayout: 'auto',
            fontSize: isMobile ? '11px' : '13px',
          }}
        >
          <thead style={{ position: 'sticky', top: 0, zIndex: 5 }}>
            <tr style={{ background: '#f1f5f9' }}>
              {codeSettings?.enabled && <th className="border p-2">Code</th>}
              <th
                style={{
                  width: isMobile ? '50px' : '20%',
                  border: '1px solid #d1d5db',
                  padding: '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.product')}
              </th>

              <th
                style={{
                  width: '15%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.category')}
              </th>

              <th
                style={{
                  width: '9%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.rack')}
              </th>

              <th
                style={{
                  width: '8%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.unit')}
              </th>

              <th
                style={{
                  width: '8%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.cost')}
              </th>

              <th
                style={{
                  width: '8%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.salePrice')}
              </th>

              <th
                style={{
                  width: '8%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.stock')}
              </th>

              <th
                style={{
                  width: '8%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('inventory.lowThreshold')}
              </th>

              <th
                style={{
                  width: isMobile ? '50px' : '20%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('common.description')}
              </th>

              <th
                style={{
                  width: '5%',
                  border: '1px solid #d1d5db',
                  padding: isMobile ? '3px' : '6px',
                  textAlign: 'center',
                }}
              >
                {t('common.actions')}
              </th>
            </tr>
          </thead>

          <tbody>
            {products.map((p, rowIndex) => (
              <tr key={rowIndex}>
                {codeSettings?.enabled && <td className="border p-2">{codeSettings.lastUsed + rowIndex + 1}</td>}
                {BULK_PRODUCT_FIELDS.map((field, colIndex) => (
                  <td key={colIndex}>
                    <HighlightWrapper
                      active={activeCell?.row === rowIndex && activeCell?.col === colIndex}
                      onFocus={() => setActiveCell({ row: rowIndex, col: colIndex })}
                    >
                      {field === 'categoryId' ? (
                        <CategoryDropdown
                          categories={categories}
                          onFocus={() => setActiveCell({ row: rowIndex, col: colIndex })}
                          value={categories.find((c) => c._id === p.categoryId)?.name || ''}
                          onSelect={(cat) => {
                            const updated = [...products];
                            updated[rowIndex].categoryId = cat._id;
                            setProducts(updated);
                          }}
                          onAddCategory={(newCat) => {
                            setCategories((prev) => [...prev, newCat]);
                          }}
                          inputProps={{
                            'data-bulk-product-row': rowIndex,
                            'data-bulk-product-col': colIndex,
                          }}
                          onGridKeyDown={(e) => handleKeyNavigation(e, rowIndex, colIndex)}
                        />
                      ) : field === 'unit' ? (
                        <select
                          name="unit"
                          value={p.unit}
                          onChange={(e) => handleChange(rowIndex, e)}
                          onKeyDown={(e) => handleKeyNavigation(e, rowIndex, colIndex)}
                          data-bulk-product-row={rowIndex}
                          data-bulk-product-col={colIndex}
                          style={inputStyle(isMobile)}
                        >
                          <option value="piece">{t('units.piece')}</option>
                          <option value="pcs">{t('units.pcs')}</option>
                          <option value="pair">{t('units.pair')}</option>
                          <option value="set">{t('units.set')}</option>
                          <option value="dozen">{t('units.dozen')}</option>
                          <option value="gross">{t('units.gross')}</option>

                          <option value="kg">{t('units.kg')}</option>
                          <option value="gram">{t('units.gram')}</option>
                          <option value="mg">{t('units.mg')}</option>
                          <option value="ton">{t('units.ton')}</option>

                          <option value="liter">{t('units.liter')}</option>
                          <option value="ml">{t('units.ml')}</option>

                          <option value="meter">{t('units.meter')}</option>
                          <option value="cm">{t('units.cm')}</option>
                          <option value="mm">{t('units.mm')}</option>
                          <option value="inch">{t('units.inch')}</option>
                          <option value="foot">{t('units.foot')}</option>
                          <option value="yard">{t('units.yard')}</option>

                          <option value="sqft">{t('units.sqft')}</option>
                          <option value="sqm">{t('units.sqm')}</option>

                          <option value="box">{t('units.box')}</option>
                          <option value="carton">{t('units.carton')}</option>
                          <option value="packet">{t('units.packet')}</option>
                          <option value="bag">{t('units.bag')}</option>
                          <option value="bundle">{t('units.bundle')}</option>
                          <option value="roll">{t('units.roll')}</option>
                          <option value="sheet">{t('units.sheet')}</option>
                          <option value="coil">{t('units.coil')}</option>

                          <option value="bottle">{t('units.bottle')}</option>
                          <option value="can">{t('units.can')}</option>
                          <option value="jar">{t('units.jar')}</option>
                          <option value="drum">{t('units.drum')}</option>

                          <option value="tube">{t('units.tube')}</option>
                          <option value="rod">{t('units.rod')}</option>
                          <option value="pipe">{t('units.pipe')}</option>
                          <option value="wire">{t('units.wire')}</option>

                          <option value="kit">{t('units.kit')}</option>
                          <option value="pack">{t('units.pack')}</option>
                          <option value="ream">{t('units.ream')}</option>
                        </select>
                      ) : field === 'name' ? (
                        <div>
                          <ProductDropdown
                            productList={allProducts}
                            value={p.name}
                            showAddOption={false}
                            inputStyle={inputStyle(isMobile)}
                            inputProps={{
                              'data-bulk-product-row': rowIndex,
                              'data-bulk-product-col': colIndex,
                            }}
                            onGridKeyDown={(e) => handleKeyNavigation(e, rowIndex, colIndex)}
                            onChange={(value) => {
                              const updated = [...products];
                              updated[rowIndex].name = value;

                              if (rowIndex === products.length - 1 && value.trim() !== '') {
                                updated.push(blankProduct());

                                setTimeout(() => {
                                  scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
                                }, 100);
                              }

                              setProducts(updated);
                            }}
                            onSelect={(product) => {
                              const updated = [...products];
                              updated[rowIndex].name = product.name;
                              setProducts(updated);
                            }}
                          />

                          {allProducts.some(
                            (x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase()
                          ) &&
                            p.name.trim() !== '' && (
                              <div
                                style={{
                                  color: '#dc2626',
                                  fontSize: '10px',
                                  marginTop: '2px',
                                  fontWeight: 600,
                                  textAlign: 'center',
                                }}
                              >
                                Exists
                              </div>
                            )}
                        </div>
                      ) : (
                        <input
                          name={field}
                          type="text"
                          inputMode={
                            field === 'unitCost' ||
                            field === 'salePrice' ||
                            field === 'stock' ||
                            field === 'lowStockThreshold'
                              ? 'numeric'
                              : 'text'
                          }
                          value={p[field]}
                          onChange={(e) => handleChange(rowIndex, e)}
                          onKeyDown={(e) => handleKeyNavigation(e, rowIndex, colIndex)}
                          data-bulk-product-row={rowIndex}
                          data-bulk-product-col={colIndex}
                          style={inputStyle(isMobile)}
                        />
                      )}
                    </HighlightWrapper>
                  </td>
                ))}

                <td style={{ textAlign: 'center', border: '1px solid #e5e7eb' }}>
                  {products.length > 1 && (
                    <button
                      onClick={() => removeRow(rowIndex)}
                      style={{
                        background: '#ef4444',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '2px',
                        padding: '2px 6px',
                        cursor: 'pointer',
                      }}
                    >
                      ❌
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        style={{
          display: 'flex',
          gap: '10px',
          justifyContent: 'flex-end',
          marginTop: '10px',
          flexWrap: 'wrap',
        }}
      >
        <button onClick={() => handleSubmit('close')} style={btnGreen(isMobile)}>
          ✅ {t('common.saveClose')}
        </button>

        <button onClick={() => handleSubmit('new')} style={btnBlue(isMobile)}>
          💾 {t('common.saveNew')}
        </button>

        <button onClick={handleClear} style={btnOrange(isMobile)}>
          🧹 {t('common.clear')}
        </button>
      </div>
    </div>
  );
};

const inputStyle = (isMobile) => ({
  width: '100%',
  padding: isMobile ? '2px' : '4px',
  border: 'none',
  outline: 'none',
  textAlign: 'center',
  fontSize: isMobile ? '11px' : '13px',
  background: 'transparent',
});

const btnGreen = (isMobile) => ({
  background: 'linear-gradient(135deg,#22c55e,#15803d)',
  color: '#fff',
  border: 'none',
  padding: isMobile ? '5px 8px' : '8px 14px',
  borderRadius: '8px',
  cursor: 'pointer',
  fontSize: isMobile ? '12px' : '14px',
});
const btnBlue = (isMobile) => ({
  background: 'linear-gradient(135deg,#3b82f6,#1e3a8a)',
  color: '#fff',
  border: 'none',
  padding: isMobile ? '5px 8px' : '8px 14px',
  borderRadius: '8px',
  cursor: 'pointer',
  fontSize: isMobile ? '12px' : '14px',
});

const btnOrange = (isMobile) => ({
  background: 'linear-gradient(135deg,#f59e0b,#b45309)',
  color: '#fff',
  border: 'none',
  padding: isMobile ? '5px 8px' : '8px 14px',
  borderRadius: '8px',
  cursor: 'pointer',
  fontSize: isMobile ? '12px' : '14px',
});

export default MultipleProductForm;
