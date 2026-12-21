import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import { t } from '../i18n/i18n';
import { matchesProduct, prioritizeItemCode } from '../utils/productSearch';

const ProductDropdown = ({
  productList,
  value = '',
  onSelect,
  onChange,
  onClear,
  rowIndex,
  showAddOption = true,
  inputStyle = {},
  inputProps = {},
  inputRef: externalInputRef,
  onGridKeyDown,
}) => {
  const [query, setQuery] = useState(value);

  // 🔁 Sync value from parent (Edit / Refund case)
  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  const [filtered, setFiltered] = useState([]);
  const [showList, setShowList] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [dropdownStyle, setDropdownStyle] = useState({});

  const inputRef = useRef();
  const wrapperRef = useRef();
  const listRef = useRef();
  const navigate = useNavigate();
  const location = useLocation();

  const assignInputRef = (node) => {
    inputRef.current = node;

    if (typeof externalInputRef === 'function') {
      externalInputRef(node);
    } else if (externalInputRef) {
      externalInputRef.current = node;
    }
  };

  // 🔍 Filter + Sort
  useEffect(() => {
    const matches = productList
      .filter((p) => query.trim() === '' || matchesProduct(p, query))
      .sort((a, b) => prioritizeItemCode(query)(a, b) || a.name.localeCompare(b.name))
      .slice(0, 100);
    setFiltered(matches);
  }, [query, productList]);

  // 📤 Click outside to close
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setShowList(false);
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);

    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, []);

  // 📐 Dropdown Positioning + Scroll Support
  useEffect(() => {
    if (!showList || !inputRef.current) return undefined;

    const updateDropdownPosition = () => {
      const rect = inputRef.current.getBoundingClientRect();
      const dropdownHeight = 300;

      if (window.innerWidth < 768) {
        const viewport = window.visualViewport;
        const viewportLeft = viewport?.offsetLeft || 0;
        const viewportTop = viewport?.offsetTop || 0;
        const viewportWidth = viewport?.width || window.innerWidth;
        const viewportHeight = viewport?.height || window.innerHeight;
        const edgeGap = 8;
        const width = Math.max(0, viewportWidth - edgeGap * 2);
        const left = Math.min(
          Math.max(rect.left, viewportLeft + edgeGap),
          viewportLeft + viewportWidth - width - edgeGap
        );
        const spaceBelow = viewportTop + viewportHeight - rect.bottom - edgeGap;
        const spaceAbove = rect.top - viewportTop - edgeGap;
        const shouldOpenUpward = spaceBelow < dropdownHeight && spaceAbove > spaceBelow;
        const availableHeight = Math.max(0, shouldOpenUpward ? spaceAbove : spaceBelow);
        const maxHeight = Math.min(dropdownHeight, availableHeight);
        const top = shouldOpenUpward
          ? Math.max(viewportTop + edgeGap, rect.top - maxHeight)
          : rect.bottom;

        setDropdownStyle({
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${width}px`,
          zIndex: 9999,
          background: 'white',
          border: '1px solid #ccc',
          borderRadius: '4px',
          maxHeight: `${maxHeight}px`,
          overflowX: 'hidden',
          overflowY: 'auto',
          boxShadow: '0px 4px 8px rgba(0,0,0,0.1)',
        });
        return;
      }

      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const shouldOpenUpward = spaceBelow < dropdownHeight && spaceAbove > dropdownHeight;
      const top = shouldOpenUpward
        ? rect.top + window.scrollY - dropdownHeight
        : rect.bottom + window.scrollY;

      setDropdownStyle({
        position: 'absolute',
        top: `${top}px`,
        left: `${rect.left + window.scrollX}px`,
        width: `${Math.max(rect.width + 80, 280)}px`,
        zIndex: 9999,
        background: 'white',
        border: '1px solid #ccc',
        borderRadius: '4px',
        maxHeight: `${dropdownHeight}px`,
        overflowY: 'auto',
        boxShadow: '0px 4px 8px rgba(0,0,0,0.1)',
      });
    };

    updateDropdownPosition();
    window.addEventListener('resize', updateDropdownPosition);
    window.addEventListener('scroll', updateDropdownPosition, true);
    window.visualViewport?.addEventListener('resize', updateDropdownPosition);
    window.visualViewport?.addEventListener('scroll', updateDropdownPosition);

    return () => {
      window.removeEventListener('resize', updateDropdownPosition);
      window.removeEventListener('scroll', updateDropdownPosition, true);
      window.visualViewport?.removeEventListener('resize', updateDropdownPosition);
      window.visualViewport?.removeEventListener('scroll', updateDropdownPosition);
    };
  }, [showList, query]);

  useEffect(() => {
    if (!showList || highlightIndex < 0) return;

    const listElement = listRef.current;

    if (!listElement) return;

    const highlightedItem = listElement.children[highlightIndex];

    if (highlightedItem) {
      highlightedItem.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [highlightIndex, showList]);

  // ⌨️ Keyboard Navigation
  const handleKeyDown = (e) => {
    if (!showList) {
      onGridKeyDown && onGridKeyDown(e);
      return;
    }

    if (filtered.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((prev) => (prev <= 0 ? filtered.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[highlightIndex]) {
        selectProduct(filtered[highlightIndex]);
      }
    } else if (e.key === 'Tab') {
      if (highlightIndex >= 0 && filtered[highlightIndex]) {
        e.preventDefault();
        selectProduct(filtered[highlightIndex]);
      }
    }
  };

  const selectProduct = (product) => {
    console.log('🧾 Dropdown SELECT:', product._id, product.name);
    setQuery(product.name);
    onSelect(product);
    setShowList(false);
    setHighlightIndex(-1);
  };

  // ➕ Navigate to new product form
  const handleAddNewProduct = () => {
    const name = encodeURIComponent(query);
    const returnTo = encodeURIComponent(location.pathname);

    localStorage.setItem('lastCreatedProductQuery', query);
    localStorage.setItem('lastCreatedProductRow', rowIndex);

    navigate(`/inventory?new=true&name=${name}&return=${returnTo}`);
  };

  return (
    <>
      <div className="relative w-full" ref={wrapperRef}>
        <input
          ref={assignInputRef}
          type="text"
          value={query}
          onChange={(e) => {
            const newValue = e.target.value;

            setQuery(newValue);

            onChange && onChange(newValue);

            if (newValue.trim() === '') {
              onClear && onClear();
            }

            setShowList(true);
            setHighlightIndex(-1);
          }}
          onFocus={() => {
            if (filtered.length > 0) {
              setShowList(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={t('product.search')}
          className="w-full border p-1 text-sm"
          style={inputStyle}
          autoComplete="off"
          {...inputProps}
          onBlur={() => {
            setTimeout(() => {
              setShowList(false);
            }, 150);
          }}
        />
      </div>

      {showList &&
        createPortal(
          <ul ref={listRef} style={dropdownStyle} className="text-sm">
            {filtered.map((p, i) => (
              <li
                key={p._id}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  selectProduct(p);
                }}
                className={`px-3 py-2 cursor-pointer whitespace-normal md:whitespace-nowrap hover:bg-blue-100 ${
                  i === highlightIndex ? 'bg-blue-100 font-medium' : ''
                }`}
              >
                <div className="flex min-w-0 justify-between items-center gap-3">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium break-words md:break-normal">{p.name}</span>{p.itemCode && <span className="text-xs ml-2">Code: {p.itemCode}</span>}

                    <span className="text-gray-500 text-xs">
                      {p.categoryId?.name || p.category || t('product.inventory')}
                    </span>
                  </div>

                  <div
                    className={`shrink-0 text-xs px-2 py-1 rounded font-semibold ${
                      Number(p.stock || 0) <= 0
                        ? 'bg-red-100 text-red-600'
                        : Number(p.stock || 0) <= Number(p.lowStockThreshold || 0)
                          ? 'bg-yellow-100 text-yellow-700'
                          : 'bg-green-100 text-green-700'
                    }`}
                  >
                    Stock: {Number(p.stock || 0)}
                  </div>
                </div>
              </li>
            ))}

            {/* ➕ Show Add Option */}
            {showAddOption && filtered.length === 0 && query.trim() !== '' && (
              <li
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleAddNewProduct();
                }}
                className="px-3 py-2 cursor-pointer hover:bg-green-100 text-green-600 font-semibold"
              >
                ➕ {t('product.addNew')} "{query}"
              </li>
            )}
          </ul>,
          document.body
        )}
    </>
  );
};

export default ProductDropdown;
