import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { deleteProduct } from '../services/inventoryService';
import { t } from '../i18n/i18n';
import { FaTrash, FaEdit } from 'react-icons/fa';
import AttachmentViewerModal from './AttachmentViewerModal';
import { hasPermission } from '../utils/permissionHelper';
import {
  buildPrintQuery,
  downloadBackendPdf,
  openBackendPrintWindow,
} from '../utils/backendPrintDocument';

const API = process.env.REACT_APP_API_BASE_URL;

const ProductTable = ({ codeSettings, products, localInventory = false, onDelete, onEdit, onAddClick, onLowStockClick, onBulkClick, onDeletedItemsClick }) => {
  const [filters, setFilters] = useState({
    search: '',
    categoryId: '',
    stockFilter: '',
  });
  const [selectedRowIndex, setSelectedRowIndex] = useState(0);
  const [previewAttachment, setPreviewAttachment] = useState(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const navigate = useNavigate();
  const canViewProducts = hasPermission('products.view');
  const canCreateProducts = hasPermission('products.create');
  const canEditProducts = !localInventory && hasPermission('products.edit');
  const canDeleteProducts = !localInventory && hasPermission('products.delete');
  const canViewProductCost = hasPermission('products.view_cost');
  const canBulkCreateProducts = !localInventory && hasPermission('products.bulk_create');
  const searchRef = useRef();

  useEffect(() => {
    if (!canViewProducts) {
      navigate('/dashboard');
    }
  }, [canViewProducts, navigate]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // 🔽 Categories from products (unique, safe)
  const categories = [
    ...new Map(
      (products || [])
        .filter((p) => p && p.categoryId && typeof p.categoryId === 'object' && p.categoryId._id)
        .map((p) => [p.categoryId._id, p.categoryId])
    ).values(),
  ];

  const filteredProducts = (products || []).filter((p) => {
    const nameMatch = (p.name || '').toLowerCase().includes(filters.search.toLowerCase()) || (!localInventory && codeSettings?.enabled && String(p.itemCode || '').includes(filters.search));

    const categoryMatch = filters.categoryId
      ? p.categoryId && typeof p.categoryId === 'object' && p.categoryId._id === filters.categoryId
      : true;

    const stockMatch =
      filters.stockFilter === 'low'
        ? (p.stock || 0) <= (p.lowStockThreshold || 0)
        : filters.stockFilter === 'zero'
          ? (p.stock || 0) === 0
          : true;

    return nameMatch && categoryMatch && stockMatch;
  });

  const handleDelete = async (product) => {
    if (!canDeleteProducts) {
      alert('You do not have permission to delete products');
      return;
    }

    if (Number(product.stock || 0) !== 0) {
      const openAdjust = window.confirm('Stock must be zero before deleting this item. Please use Inventory Adjust first.\n\nOpen Inventory Adjust now?');
      if (openAdjust) navigate('/inventory-adjust');
      return;
    }

    const confirm = window.confirm('Delete Item?\n\nThis item will be hidden from new Sales, Purchases and active Item lists.\nHistorical invoices and stock history will remain محفوظ.\nYou can restore it later from Deleted Items.');
    if (!confirm) return;

    try {
      await deleteProduct(product._id);
      onDelete(product._id);
    } catch (error) {
      const msg =
        error.response?.data?.message ||
        error.response?.data?.error ||
        t('alerts.cannotDeleteProduct');

      alert(msg);
    }
  };

  const buildProductReportQuery = () =>
    buildPrintQuery({
      search: filters.search,
      categoryId: filters.categoryId,
      stockFilter: filters.stockFilter,
    });

  const handlePrint = async () => {
    try {
      await openBackendPrintWindow({
        url: `${API}/api/print/products/html?${buildProductReportQuery()}`,
      });
    } catch (error) {
      alert(error.message || t('alerts.printFailed'));
    }
  };

  const handlePDF = async () => {
    try {
      await downloadBackendPdf({
        url: `${API}/api/print/products/pdf?${buildProductReportQuery()}`,
        fileName: 'Inventory-Report.pdf',
      });
    } catch (error) {
      alert(error.message || t('alerts.pdfFailed'));
    }
  };

  return (
    <div
      className="trading-product-table"
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        minHeight: 0,
      }}
    >
      {/* 🚀 Unified Toolbar */}
      <div
        className="trading-product-table__toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 14px',
          background: '#ffffff',
          border: '1px solid #e5e7eb',
          borderRadius: '12px',
          marginBottom: '8px',
          flexWrap: 'wrap',
          flexShrink: 0,
          boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
        }}
      >
        {/* 🔍 Search */}
        <input
          type="text"
          ref={searchRef}
          placeholder={t('inventory.searchProduct')}
          value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          style={{
            padding: '6px 8px',
            borderRadius: '8px',
            border: '1px solid #d1d5db',
            minWidth: isMobile ? '100px' : '220px',
            flex: '1',
            maxWidth: isMobile ? '130px' : '320px',
            outline: 'none',
            fontSize: isMobile ? 12 : 14,
            fontWeight: isMobile ? 700 : 600,
          }}
        />

        {/* 📂 Category */}
        <div style={{ position: 'relative', width: isMobile ? '90px' : '140px' }}>
          <select
            value={filters.categoryId}
            onChange={(e) => setFilters({ ...filters, categoryId: e.target.value })}
            style={{
              padding: isMobile ? '5px 6px' : '6px 10px',
              height: isMobile ? 'auto' : '34px',
              width: '100%',
              fontSize: isMobile ? 12 : 14,
              borderRadius: '8px',
              border: '1px solid #d1d5db',
              fontWeight: isMobile ? 700 : 600,

              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            <option value="">{t('common.all')}</option>
            {categories.map((cat) => (
              <option key={cat._id} value={cat._id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        {/* 📦 Stock */}
        <select
          value={filters.stockFilter}
          onChange={(e) => setFilters({ ...filters, stockFilter: e.target.value })}
          style={{
            padding: isMobile ? '5px 6px' : '6px 10px',
            height: isMobile ? 'auto' : '34px',
            borderRadius: '8px',
            border: '1px solid #d1d5db',
            width: isMobile ? '90px' : 'auto',
            fontSize: isMobile ? 12 : 14,
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          <option value="">{t('inventory.stock')}</option>
          <option value="low">{t('inventory.lowStock')}</option>
          <option value="zero">{t('inventory.outOfStock')}</option>
        </select>

        {/* 🔵 Add New Product */}
        {canCreateProducts && (
          <button
            onClick={onAddClick}
            style={{
              background: 'linear-gradient(135deg,#2563eb,#1e3a8a)',
              color: '#fff',
              padding: isMobile ? '5px 6px' : '7px 14px',
              fontSize: isMobile ? 12 : 14,
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: isMobile ? 700 : 600,
            }}
          >
            {isMobile ? 'Add' : t('inventory.addProduct')}
          </button>
        )}
        {canDeleteProducts && (
          <button
            hidden={localInventory}
          onClick={onDeletedItemsClick}
            style={{ background: 'linear-gradient(135deg,#475569,#1e293b)', color: '#fff', padding: isMobile ? '5px 6px' : '7px 14px', fontSize: isMobile ? 12 : 14, borderRadius: '8px', border: 'none', cursor: 'pointer', fontWeight: isMobile ? 700 : 600 }}
          >
            {isMobile ? 'Deleted' : 'Deleted Items'}
          </button>
        )}
        {/* 🔴 Low Stock Alerts */}
        <button
          onClick={onLowStockClick}
          style={{
            background: 'linear-gradient(135deg,#dc2626,#7f1d1d)',
            color: '#fff',
            padding: isMobile ? '5px 6px' : '7px 14px',
            fontSize: isMobile ? 12 : 14,
            borderRadius: '8px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          {t('inventory.lowStock')}
        </button>

        {/* 🟢 Bulk Add Products */}
        {canBulkCreateProducts && (
          <button
            onClick={onBulkClick}
            style={{
              background: 'linear-gradient(135deg,#16a34a,#14532d)',
              color: '#fff',
              padding: isMobile ? '5px 6px' : '7px 14px',
              fontSize: isMobile ? 12 : 14,
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: isMobile ? 700 : 600,
            }}
          >
            {isMobile ? 'Bulk' : t('inventory.bulkProducts')}
          </button>
        )}
        {/* 🔧 Inventory Adjust */}
        <button
          onClick={() => navigate('/inventory-adjust')}
          style={{
            background: 'linear-gradient(135deg,#0ea5e9,#075985)',
            color: '#fff',
            padding: isMobile ? '6px 8px' : '7px 14px',
            fontSize: isMobile ? 12 : 14,
            borderRadius: '8px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          {isMobile ? 'Adjust' : t('inventory.adjust')}
        </button>

        {/* 📜 Stock History */}
        <button
          onClick={() => navigate('/stock-history')}
          style={{
            background: 'linear-gradient(135deg,#7c3aed,#4c1d95)',
            color: '#fff',
            padding: isMobile ? '5px 6px' : '7px 14px',
            fontSize: isMobile ? 12 : 14,
            borderRadius: '8px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          {isMobile ? 'History' : t('inventory.stockHistory')}
        </button>
        <button
          onClick={() => navigate('/inventory-adjust-list')}
          style={{
            background: 'linear-gradient(135deg,#0891b2,#164e63)',
            color: '#fff',
            padding: isMobile ? '5px 6px' : '7px 14px',
            fontSize: isMobile ? 12 : 14,
            borderRadius: '8px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          {isMobile ? 'Adj List' : 'Adjust List'}
        </button>

        {/* 🖨 Print */}
        <button
          hidden={localInventory}
          onClick={handlePrint}
          style={{
            background: 'linear-gradient(135deg,#6b7280,#374151)',
            color: '#fff',
            padding: isMobile ? '5px 6px' : '7px 14px',
            fontSize: isMobile ? 12 : 14,
            borderRadius: '8px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          {isMobile ? '🖨' : t('print')}
        </button>

        {/* 📄 PDF */}
        <button
          onClick={handlePDF}
          style={{
            background: 'linear-gradient(135deg,#0284c7,#075985)',
            color: '#fff',
            padding: isMobile ? '5px 6px' : '7px 14px',
            fontSize: isMobile ? 12 : 14,
            borderRadius: '8px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: isMobile ? 700 : 600,
          }}
        >
          {isMobile ? '📄' : t('pdf')}
        </button>
      </div>

      {/* 📊 Table */}
      <div
        id="print-section"
        className="trading-product-table__scroll"
        style={{
          outline: 'none',
          flex: 1,
          overflowY: 'auto',
          minHeight: 0,
        }}
      >
        <table className="trading-product-table__table w-full border text-sm">
          <thead
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 10,
              background: '#f3f4f6',
            }}
          >
            <tr className="bg-gray-100 text-center">
              {!localInventory && codeSettings?.enabled && <th className="border p-2 no-print">Code</th>}
              <th className="border p-2 w-[380px]">{t('inventory.product')}</th>

              {!isMobile && <th className="border p-2 w-36">{t('inventory.category')}</th>}
              {!isMobile && <th className="border p-2 w-24">{t('inventory.rack')}</th>}
              {!isMobile && <th className="border p-2">{t('common.description')}</th>}
              {!isMobile && <th className="border p-2">{t('inventory.unit')}</th>}
              {canViewProductCost && <th className="border p-2">{t('inventory.cost')}</th>}

              <th className="border p-2">{t('price')}</th>

              <th className={`border p-2 ${isMobile ? 'w-12' : 'w-24'}`}>{t('inventory.stock')}</th>

              <th className="border p-2 no-print w-20">{t('common.actions')}</th>
            </tr>
          </thead>

          <tbody>
            {filteredProducts.map((p, index) => (
              <tr
                key={p._id}
                className={`text-center cursor-pointer odd:bg-white even:bg-gray-50 hover:bg-blue-50 ${
                  selectedRowIndex === index ? 'bg-blue-200' : ''
                }`}
                onClick={() => {
                  setSelectedRowIndex(index);
                  if (isMobile) {
                    navigate(`/product-ledger/${p._id}`);
                  }
                }}
                onDoubleClick={() => {
                  if (!isMobile) {
                    navigate(`/product-ledger/${p._id}`);
                  }
                }}
              >
                {!localInventory && codeSettings?.enabled && <td className="border p-2 no-print">{p.itemCode}</td>}
                <td className={`border p-2 ${isMobile ? 'w-2/4' : 'w-[340px]'}`}>
                  <div className="flex items-center gap-2">
                    {p.image?.url ? (
                      <img
                        src={p.image.url}
                        alt={p.name}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewAttachment({
                            url: p.image.url,
                            type: p.image.mimeType || 'image/webp',
                          });
                        }}
                        style={{
                          width: isMobile ? '28px' : '34px',
                          height: isMobile ? '28px' : '34px',
                          objectFit: 'cover',
                          borderRadius: '6px',
                          border: '1px solid #d1d5db',
                          cursor: 'pointer',
                        }}
                      />
                    ) : (
                      <span
                        style={{
                          width: isMobile ? '28px' : '34px',
                          height: isMobile ? '28px' : '34px',
                          borderRadius: '6px',
                          border: '1px solid #d1d5db',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: isMobile ? '12px' : '14px',
                          background: '#f3f4f6',
                          color: '#9ca3af',
                        }}
                      >
                        📦
                      </span>
                    )}

                    <span>{p.name}</span>
                  </div>
                </td>

                {!isMobile && <td className="border p-2 w-36">{p.categoryId?.name || '-'}</td>}
                {!isMobile && <td className="border p-2 w-24">{p.rackNo || '-'}</td>}
                {!isMobile && <td className="border p-2">{p.description || '-'}</td>}
                {!isMobile && <td className="border p-2">{p.unit}</td>}
                {canViewProductCost && <td className="border p-2">{p.unitCost}</td>}
                <td className="border p-2">{p.salePrice}</td>
                <td className={`border p-2 ${isMobile ? 'w-12' : 'w-24'}`}>{p.stock}</td>
                <td className="border p-2 no-print w-20">
                  <div className="flex justify-center gap-2">
                    {isMobile ? (
                      <>
                        {canEditProducts && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onEdit(p);
                            }}
                          >
                            <FaEdit />
                          </button>
                        )}
                        {canDeleteProducts && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(p);
                            }}
                          >
                            <FaTrash color="red" />
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {canEditProducts && (
                          <button
                            className="bg-yellow-400 px-2 py-1 rounded"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEdit(p);
                            }}
                          >
                            {t('common.edit')}
                          </button>
                        )}
                        {canDeleteProducts && (
                          <button
                            className="bg-red-600 text-white px-2 py-1 rounded"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(p);
                            }}
                          >
                            {t('common.delete')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <AttachmentViewerModal
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
};

export default ProductTable;
