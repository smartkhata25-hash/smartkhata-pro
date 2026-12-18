import React, { useEffect, useState } from 'react';

import ProductModal from '../components/ProductModal';
import { t } from '../i18n/i18n';
import { localInvoiceOptions, useTradingLocal } from '../offline/tradingData';
import ProductTable from '../components/ProductTable';
import LowStockModal from '../components/LowStockModal';
import MultipleProductForm from '../components/MultipleProductForm';
import DeletedProductsTable from '../components/DeletedProductsTable';

import { useLocation, useNavigate } from 'react-router-dom';
import { fetchProducts, fetchDeletedProducts, fetchInventoryVersion } from '../services/inventoryService';
import { hasPermission } from '../utils/permissionHelper';

import {
  getCachedProducts,
  setCachedProducts,
  hasInventoryCache,
  getInventoryVersion,
  setInventoryVersion,
  isInventoryVersionChanged,
  removeCachedProduct,
} from '../utils/inventoryCache';

const InventoryPage = () => {
  const local = useTradingLocal();
  const [localProducts, setLocalProducts] = useState(null);
  const [products, setProducts] = useState(() => {
    return getCachedProducts();
  });
  const [showModal, setShowModal] = useState(false);
  const [editProduct, setEditProduct] = useState(null);
  const [showLowStock, setShowLowStock] = useState(false);
  const [showMultipleForm, setShowMultipleForm] = useState(false);
  const [deletedProducts, setDeletedProducts] = useState([]);
  const isMobile = window.innerWidth <= 768;

  const location = useLocation();
  const navigate = useNavigate();
  const showDeletedItems = new URLSearchParams(location.search).get('deleted') === 'true';

  const canViewInventory = hasPermission('inventory.view');

  const canCreateProducts = hasPermission('products.create');
  const canEditProducts = hasPermission('products.edit');
  const canBulkCreateProducts = !local && hasPermission('products.bulk_create');

  const loadOfflineInventory = async () => {
    try {
      const { categories, products } = await localInvoiceOptions();
      const byId = new Map(categories.map((category) => [category._id, category]));
      setLocalProducts(products.map((product) => ({ ...product, categoryId: byId.get(product.categoryId) || null })));
    } catch {
      setLocalProducts(null);
    }
  };

  const loadProducts = async (inventoryVersion = null) => {
    const data = await fetchProducts();

    setProducts(data);
    setCachedProducts(data);

    if (inventoryVersion !== null && inventoryVersion !== undefined) {
      setInventoryVersion(inventoryVersion);
    }

    return data;
  };

  useEffect(() => {
    const prepareInventory = async () => {
      try {
        const cacheExists = hasInventoryCache();

        if (cacheExists) {
          setProducts(getCachedProducts());
        }

        const versionData = await fetchInventoryVersion();

        const serverVersion = versionData?.version ?? versionData?.inventoryVersion ?? null;

        if (!cacheExists) {
          await loadProducts(serverVersion);
          return;
        }

        if (isInventoryVersionChanged(serverVersion)) {
          await loadProducts(serverVersion);
          return;
        }

        if (
          serverVersion !== null &&
          serverVersion !== undefined &&
          getInventoryVersion() === null
        ) {
          setInventoryVersion(serverVersion);
        }
      } catch (error) {
        console.error('Inventory preparation failed:', error);

        if (!hasInventoryCache()) {
          try {
            await loadProducts();
          } catch (loadError) {
            console.error('Inventory load failed:', loadError);
          }
        }
      }
    };

    if (local) void loadOfflineInventory();
    else if (showDeletedItems) {
      fetchDeletedProducts().then(setDeletedProducts).catch((error) => alert(error.response?.data?.message || 'Could not load Deleted Items.'));
    } else prepareInventory();

    const query = new URLSearchParams(location.search);

    if (query.get('bulk') === 'true' && canBulkCreateProducts) {
      setShowMultipleForm(true);
    }

    if (query.get('new') === 'true' && canCreateProducts) {
      setEditProduct(null);
      setShowModal(true);
    }

    if (query.get('lowstock') === 'true' && canViewInventory) {
      setShowLowStock(true);
    }
  }, [local, location, canBulkCreateProducts, canCreateProducts, canViewInventory, showDeletedItems]);

  // ➕ Add Product
  const handleAdd = async (closeModal = true) => {
    if (local) await loadOfflineInventory();
    else await loadProducts();

    if (closeModal) {
      setShowModal(false);
    }
  };
  // ✏️ Update Product
  const handleUpdate = (updatedProducts) => {
    setProducts(updatedProducts);

    setCachedProducts(updatedProducts);

    setShowModal(false);
  };

  // ❌ Delete Product
  const handleDelete = (id) => {
    const updatedProducts = products.filter((p) => p._id !== id);

    setProducts(updatedProducts);

    removeCachedProduct(id);
  };

  // ✏️ Edit Product
  const handleEdit = (product) => {
    if (!canEditProducts) {
      alert('You do not have permission to edit products');
      return;
    }

    setEditProduct(product);
    setShowModal(true);
  };

  return (
    <div
      style={{
        padding: isMobile ? '4px 5px' : '4px 20px 20px 20px',

        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {local && <p className="text-sm" role="status">{t(localProducts ? 'inventory.offlineStockScope' : 'inventory.offlineStockUnavailable')}</p>}
      {!showMultipleForm && (
        <>
          {showDeletedItems ? <DeletedProductsTable products={deletedProducts} onRestored={(id) => setDeletedProducts((current) => current.filter((product) => product._id !== id))} /> : <>
          {/* ⚠️ Low Stock Modal */}
          <LowStockModal
            open={showLowStock}
            onClose={() => setShowLowStock(false)}
            products={local ? localProducts || [] : products}
          />

          {/* 🟢 Product Modal */}
          <ProductModal
            open={showModal}
            onClose={() => {
              setShowModal(false);
              setEditProduct(null);
            }}
            onAdd={handleAdd}
            editProduct={editProduct}
            onUpdate={handleUpdate}
            clearEdit={() => setEditProduct(null)}
          />

          {/* 📋 Product Table */}
          <ProductTable
            localInventory={local}
            products={local ? localProducts || [] : products}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onAddClick={() => {
              if (!canCreateProducts) return;

              setEditProduct(null);
              setShowModal(true);
            }}
            onLowStockClick={() => {
              if (!canViewInventory) return;

              setShowLowStock(true);
            }}
            onBulkClick={() => {
              if (!canBulkCreateProducts) return;

              setShowMultipleForm((prev) => !prev);
            }}
            onDeletedItemsClick={() => navigate('/inventory?deleted=true')}
          />
          </>}
        </>
      )}

      {/* 🧾 Bulk Add Products */}
      {canBulkCreateProducts && showMultipleForm && (
        <MultipleProductForm
          onBulkAdd={(updatedProducts) => {
            setProducts(updatedProducts);

            setCachedProducts(updatedProducts);
          }}
          onClose={() => setShowMultipleForm(false)}
        />
      )}
    </div>
  );
};

export default InventoryPage;
