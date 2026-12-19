import { localInvoiceOptions, saveLocalParty, tradingLocal, useTradingLocal } from '../offline/tradingData';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { formatMoneyDisplay } from '../utils/money';
import {
  fetchSuppliers,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  restoreSupplier,
  confirmMergeSupplier,
  convertSupplierToParty,
} from '../services/supplierService';

import SupplierForm from '../components/SupplierForm';
import PageLayout from '../components/PageLayout';
import { fetchSupplierLedger } from '../services/supplierService';
import LedgerTable from '../components/LedgerTable';
import SupplierLedgerHeader from '../components/SupplierLedgerHeader';
import { useNavigate } from 'react-router-dom';
import { useLocation } from 'react-router-dom';
import { t, getCurrentLanguage } from '../i18n/i18n';
import WhatsAppShareModal from '../components/WhatsAppShareModal';
import { sendPdfToWhatsApp } from '../utils/whatsappPdf';
import { FaEdit, FaTrash } from 'react-icons/fa';
import usePageMemory from '../hooks/usePageMemory';
import { hasPermission } from '../utils/permissionHelper';
import useTradingLedgerDelete from '../hooks/useTradingLedgerDelete';

const SUPPLIER_PAGE_DEFAULTS = {
  searchTerm: '',
  activeTab: 'active',
  balanceFilter: 'all',
  nameSort: 'none',
  balanceSort: 'none',

  selectedSupplierId: '',
  supplierName: '',

  ledgerStartDate: '',
  ledgerEndDate: '',
  ledgerSearch: '',
};

const SuppliersPage = () => {
  const [suppliers, setSuppliers] = useState([]);
  const [editingSupplier, setEditingSupplier] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  const [filterType] = useState('all');

  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [ledgerData, setLedgerData] = useState(null);

  const [selectedIndex, setSelectedIndex] = useState(-1);

  const [showMergeConfirm, setShowMergeConfirm] = useState(false);
  const [mergeData, setMergeData] = useState(null);

  const [showSuggestions, setShowSuggestions] = useState(false);

  const [printSize] = useState('A5');
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  const {
    state: pageMemory,
    updateField: updatePageField,
    resetFields: resetPageFields,
  } = usePageMemory('suppliers_page_state', SUPPLIER_PAGE_DEFAULTS, {
    expiryHours: 24,
    delay: 350,
  });

  const {
    searchTerm,
    activeTab,
    balanceFilter,
    nameSort,
    balanceSort,

    selectedSupplierId,
    supplierName,

    ledgerStartDate,
    ledgerEndDate,
    ledgerSearch,
  } = pageMemory;

  const setSearchTerm = useCallback(
    (value) => updatePageField('searchTerm', value),
    [updatePageField]
  );

  const setActiveTab = useCallback(
    (value) => updatePageField('activeTab', value),
    [updatePageField]
  );

  const setBalanceFilter = useCallback(
    (value) => updatePageField('balanceFilter', value),
    [updatePageField]
  );

  const setNameSort = useCallback((value) => updatePageField('nameSort', value), [updatePageField]);

  const setBalanceSort = useCallback(
    (value) => updatePageField('balanceSort', value),
    [updatePageField]
  );

  const setSelectedSupplierId = useCallback(
    (value) => updatePageField('selectedSupplierId', value || ''),
    [updatePageField]
  );

  const setSupplierName = useCallback(
    (value) => updatePageField('supplierName', value),
    [updatePageField]
  );

  const setLedgerStartDate = useCallback(
    (value) => updatePageField('ledgerStartDate', value),
    [updatePageField]
  );

  const setLedgerEndDate = useCallback(
    (value) => updatePageField('ledgerEndDate', value),
    [updatePageField]
  );

  const setLedgerSearch = useCallback(
    (value) => updatePageField('ledgerSearch', value),
    [updatePageField]
  );

  const navigate = useNavigate();
  const location = useLocation();

  const token = localStorage.getItem('token');
  const local = useTradingLocal();
  const localPartyTicket = useRef(null);
  const savingParty = useRef(false);

  const canViewSuppliers = hasPermission('suppliers.view');
  const canCreateSuppliers = hasPermission('suppliers.create');
  const canEditSuppliers = hasPermission('suppliers.edit');
  const canDeleteSuppliers = !local && hasPermission('suppliers.delete');
  const canRestoreSuppliers = hasPermission('suppliers.restore');
  const canMergeSuppliers = hasPermission('suppliers.merge');
  const canConvertSuppliers = !local && hasPermission('suppliers.convert');
  const canViewSupplierLedger = hasPermission('suppliers.view_ledger');

  const ledgerRestoreRef = useRef(false);

  useEffect(() => {
    if (!canViewSuppliers) {
      navigate('/dashboard');
    }
  }, [canViewSuppliers, navigate]);

  const loadSuppliers = useCallback(async () => {
    if (!canViewSuppliers) {
      return;
    }

    try {
      const data = local ? (await localInvoiceOptions()).suppliers : await fetchSuppliers({
        search: '',
        type: '',
        status: activeTab === 'hidden' ? 'hidden' : 'active',
      });

      setSuppliers(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error(t('alerts.loadSuppliersError'), error);
      setSuppliers([]);
    }
  }, [local, canViewSuppliers, activeTab]);

  useEffect(() => {
    loadSuppliers();
  }, [loadSuppliers]);

  // 📱 HANDLE RESPONSIVE
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 👇 Auto open Supplier Form if ?new=true
  useEffect(() => {
    const params = new URLSearchParams(location.search);

    if (params.get('new') === 'true' && canCreateSuppliers) {
      setEditingSupplier(null);
      setShowForm(true);
    }
  }, [location.search, canCreateSuppliers]);
  const loadSupplierLedger = useCallback(
    async (supplierId, startDate = ledgerStartDate, endDate = ledgerEndDate) => {
      if (!supplierId) {
        setLedgerData(null);
        return;
      }

      if (!canViewSupplierLedger) {
        alert('You do not have permission to view supplier ledger');
        return;
      }

      setLedgerLoading(true);

      try {
        const data = local ? await tradingLocal('partyLedger', 'supplier', supplierId, { from: startDate || '', through: endDate || '' }) : await fetchSupplierLedger(supplierId, {
          start: startDate || '',
          end: endDate || '',
        });

        setLedgerData(data || null);
      } catch (error) {
        console.error(t('alerts.loadLedgerFailed'), error);
        // An offline ledger that cannot be verified is explained, never left blank.
        if (local) alert(error?.message || t('alerts.loadLedgerFailed'));

        setLedgerData(null);
      } finally {
        setLedgerLoading(false);
      }
    },
    [local, ledgerStartDate, ledgerEndDate, canViewSupplierLedger]
  );

  const handleLedgerDeleted = useCallback(async () => {
    await Promise.all([
      loadSupplierLedger(selectedSupplierId, ledgerStartDate, ledgerEndDate),
      loadSuppliers(),
    ]);
  }, [
    selectedSupplierId,
    ledgerStartDate,
    ledgerEndDate,
    loadSupplierLedger,
    loadSuppliers,
  ]);
  const ledgerDelete = useTradingLedgerDelete({ onDeleted: handleLedgerDeleted });

  useEffect(() => {
    if (ledgerRestoreRef.current) return;
    if (!selectedSupplierId) return;
    if (suppliers.length === 0) return;

    const selectedSupplier = suppliers.find(
      (supplier) => String(supplier._id) === String(selectedSupplierId)
    );

    if (!selectedSupplier) {
      setSelectedSupplierId('');
      setSupplierName('');
      setLedgerData(null);

      ledgerRestoreRef.current = true;

      return;
    }

    const restoreLedger = async () => {
      await loadSupplierLedger(selectedSupplierId, ledgerStartDate, ledgerEndDate);

      ledgerRestoreRef.current = true;
    };

    restoreLedger();
  }, [
    suppliers,
    selectedSupplierId,
    ledgerStartDate,
    ledgerEndDate,
    loadSupplierLedger,
    setSelectedSupplierId,
    setSupplierName,
  ]);

  useEffect(() => {
    if (!selectedSupplierId || suppliers.length === 0) {
      return;
    }

    const timer = setTimeout(() => {
      const selectedElement = document.getElementById(`supplier-${selectedSupplierId}`);

      selectedElement?.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'auto',
      });
    }, 100);

    return () => clearTimeout(timer);
  }, [selectedSupplierId, suppliers]);

  const handleAddClick = () => {
    if (!canCreateSuppliers) {
      alert('You do not have permission to create suppliers');
      return;
    }

    setEditingSupplier(null);
    setShowSuggestions(false);
    setShowForm(true);
  };

  const handleEditClick = (e, supplier) => {
    e.stopPropagation();

    if (!canEditSuppliers) {
      alert('You do not have permission to edit suppliers');
      return;
    }

    setEditingSupplier(supplier);
    setShowSuggestions(false);
    setShowForm(true);
  };

  const handleDeleteClick = (e, id) => {
    e.stopPropagation();

    if (!canDeleteSuppliers) {
      alert('You do not have permission to delete suppliers');
      return;
    }

    setDeleteId(id);
    setShowSuggestions(false);
    setShowConfirm(true);
  };
  const confirmDelete = async () => {
    if (!canDeleteSuppliers) {
      alert('You do not have permission to delete suppliers');
      return;
    }

    try {
      if (deleteId) {
        await deleteSupplier(deleteId);

        setDeleteId(null);
        setShowConfirm(false);

        setSelectedSupplierId(null);
        setSupplierName('');
        setLedgerData(null);

        setActiveTab('hidden');
      }
    } catch (err) {
      console.error(t('alerts.deleteSupplierError'), err);
      alert(t('alerts.deleteSupplierFailed'));
    }
  };

  const handleConvertToParty = async (e, supplier) => {
    e.stopPropagation();

    if (!canConvertSuppliers) {
      alert('You do not have permission to convert suppliers');
      return;
    }

    if (!window.confirm(`${supplier.name} کو Party میں convert کرنا ہے؟`)) {
      return;
    }

    try {
      await convertSupplierToParty(supplier._id);

      if (selectedSupplierId === supplier._id) {
        setSelectedSupplierId(null);
        setSupplierName('');
        setLedgerData(null);
      }

      setActiveTab('hidden');

      alert('Supplier party میں convert ہو گیا');
    } catch (err) {
      alert(err?.response?.data?.message || 'Convert failed');
    }
  };

  const handleRestoreSupplier = async (e, supplier) => {
    e.stopPropagation();

    if (!canRestoreSuppliers) {
      alert('You do not have permission to restore suppliers');
      return;
    }

    if (supplier.hiddenReason !== 'deleted') {
      alert('صرف Delete کیا ہوا Supplier restore ہو سکتا ہے');
      return;
    }

    if (!window.confirm(`${supplier.name} کو دوبارہ Active کرنا ہے؟`)) {
      return;
    }

    try {
      await restoreSupplier(supplier._id);

      if (selectedSupplierId === supplier._id) {
        setSelectedSupplierId(null);
        setSupplierName('');
        setLedgerData(null);
      }

      setActiveTab('active');

      alert('Supplier restore ہو گیا');
    } catch (err) {
      alert(err?.response?.data?.message || 'Supplier restore failed');
    }
  };

  const cancelDelete = () => {
    setDeleteId(null);
    setShowConfirm(false);
  };

  const handleFormSubmit = async (formData) => {
    if (editingSupplier && !canEditSuppliers) {
      alert('You do not have permission to edit suppliers');
      return;
    }

    if (!editingSupplier && !canCreateSuppliers) {
      alert('You do not have permission to create suppliers');
      return;
    }

    if (local) {
      if (savingParty.current) return;
      savingParty.current = true;
      try {
        await saveLocalParty(localPartyTicket, 'supplier', formData, editingSupplier);
        setShowForm(false);
        setEditingSupplier(null);
        await loadSuppliers();
      } catch (error) {
        alert(error.message || t('offline.partyProfileScope'));
      } finally {
        savingParty.current = false;
      }
      return;
    }
    try {
      if (editingSupplier) {
        const res = await updateSupplier(editingSupplier._id, formData);

        if (res?.mergeRequired) {
          setMergeData({
            sourceSupplierId: res.sourceSupplierId,
            targetSupplierId: res.targetSupplierId,
          });

          setShowMergeConfirm(true);
          return;
        }
      } else {
        try {
          await createSupplier(formData);
        } catch (err) {
          if (err?.response?.data?.message?.includes('exists')) {
            alert(t('alerts.supplierExists'));
            return;
          }
          throw err;
        }
      }

      setShowForm(false);
      setEditingSupplier(null);
      await loadSuppliers();
    } catch (error) {
      console.error('Supplier form submission failed:', error);
      alert(error.response?.data?.message || t('alerts.saveSupplierFailed'));
    }
  };

  const filteredSuppliers = suppliers
    .filter((supplier) => {
      const term = searchTerm.toLowerCase();
      return (
        supplier.name.toLowerCase().includes(term) ||
        (supplier.email && supplier.email.toLowerCase().includes(term)) ||
        (supplier.phone && supplier.phone.includes(term))
      );
    })
    .filter((supplier) => {
      const balance = Number(supplier.balance ?? supplier.openingBalance) || 0;

      if (filterType === 'receivable') return balance < 0;
      if (filterType === 'payable') return balance > 0;
      if (filterType === 'settled') return balance === 0;
      return true;
    });

  const activeSuppliers = filteredSuppliers
    .filter((s) => s.isDeleted !== true)
    .filter((s) => {
      const bal = Number(s.balance) || 0;

      if (balanceFilter === 'payable') return bal > 0;
      if (balanceFilter === 'receivable') return bal < 0;
      if (balanceFilter === 'settled') return bal === 0;

      return true;
    })

    .sort((a, b) => {
      const balA = Number(a.balance) || 0;
      const balB = Number(b.balance) || 0;

      // Name sort first if selected
      if (nameSort !== 'none') {
        return nameSort === 'a-z' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      }

      // Balance sort next
      if (balanceSort !== 'none') {
        return balanceSort === 'highest' ? balB - balA : balA - balB;
      }

      // Default sort
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

  const hiddenSuppliers = filteredSuppliers.filter((s) => s.isDeleted === true);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const list = activeTab === 'active' ? activeSuppliers : hiddenSuppliers;

      if (!list.length) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();

        setSelectedIndex((prev) => {
          const next = prev < 0 ? 0 : Math.min(prev + 1, list.length - 1);

          const supplier = list[next];

          setSelectedSupplierId(supplier._id);

          setTimeout(() => {
            const selectedEl = document.getElementById(`supplier-${supplier._id}`);

            selectedEl?.scrollIntoView({
              block: 'nearest',
              behavior: 'smooth',
            });
          }, 0);

          return next;
        });
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();

        setSelectedIndex((prev) => {
          const next = prev <= 0 ? 0 : prev - 1;

          const supplier = list[next];

          setSelectedSupplierId(supplier._id);

          setTimeout(() => {
            const selectedEl = document.getElementById(`supplier-${supplier._id}`);

            selectedEl?.scrollIntoView({
              block: 'nearest',
              behavior: 'smooth',
            });
          }, 0);

          return next;
        });
      }

      if (e.key === 'Enter') {
        if (selectedIndex >= 0) {
          const supplier = list[selectedIndex];
          loadSupplierLedger(supplier._id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTab,
    selectedIndex,
    loadSupplierLedger,
    activeSuppliers,
    hiddenSuppliers,
    setSelectedSupplierId,
  ]);

  const closing = ledgerData?.ledger?.length
    ? Number(ledgerData.ledger[ledgerData.ledger.length - 1].balance || 0)
    : Number(ledgerData?.openingBalance || 0);

  const closingColor = closing > 0 ? '#dc2626' : closing < 0 ? '#16a34a' : '#6b7280';

  const handleRowClick = (entry) => {
    if (!entry || entry.isOpening) return;

    const type = entry.sourceType?.toLowerCase();

    // ✅ Purchase Invoice
    if (type === 'purchase_invoice') {
      navigate(`/purchase-invoice/${entry.referenceId || entry._id}`);
    }

    // ✅ Pay Bill
    else if (type === 'pay_bill') {
      navigate(`/pay-bills/edit/${entry.referenceId || entry._id}`);
    }

    // ✅ Purchase Return
    else if (type === 'purchase_return') {
      navigate(`/purchase-returns/edit/${entry.referenceId || entry._id}`);
    }

    // ❌ Unknown
    else {
      console.log('UNKNOWN TYPE =>', type);
    }
  };

  return (
    <PageLayout>
      {showForm && (
        <SupplierForm
          localProfileOnly={local}
          initialData={editingSupplier}
          onSubmit={handleFormSubmit}
          onCancel={() => {
            setShowForm(false);
            setEditingSupplier(null);
          }}
        />
      )}

      <div
        style={{
          display: 'flex',
          height: '100%',
          flexDirection: isMobile ? 'column' : 'row',
        }}
      >
        <div
          style={{
            width: isMobile ? '100%' : '20%',
            minWidth: isMobile ? '100%' : 260,
            borderRight: isMobile ? 'none' : '1px solid #e5e7eb',
            padding: 12,

            overflow: 'hidden',

            display: isMobile && selectedSupplierId ? 'none' : 'flex',
            flexDirection: 'column',
          }}
        >
          {/* 🟣 ACTION BUTTONS MOVED FROM HEADER */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 10,
            }}
          >
            {canCreateSuppliers && (
              <button
                onClick={handleAddClick}
                style={{
                  height: 30,
                  padding: '0 10px',
                  borderRadius: 6,
                  border: '1px solid #7c3aed',
                  background: '#7c3aed',
                  color: '#ffffff',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t('add')}
              </button>
            )}
            <button
              onClick={() => setActiveTab('active')}
              style={{
                height: 30,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                background: activeTab === 'active' ? '#f3e8ff' : '#ffffff',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {t('status.active')}
            </button>

            <button
              onClick={() => setActiveTab('hidden')}
              style={{
                height: 30,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                background: activeTab === 'hidden' ? '#f3e8ff' : '#ffffff',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {t('status.blocked')}
            </button>
            <button
              onClick={() => {
                resetPageFields([
                  'searchTerm',
                  'activeTab',
                  'balanceFilter',
                  'nameSort',
                  'balanceSort',
                ]);

                setSelectedIndex(-1);
              }}
              style={{
                height: 30,
                padding: '0 10px',
                borderRadius: 6,
                border: '1px solid #dc2626',
                background: '#fef2f2',
                color: '#dc2626',
                fontSize: 12,
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Clear
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 6,
              marginBottom: 8,
            }}
          >
            <select
              value={balanceFilter}
              onChange={(e) => setBalanceFilter(e.target.value)}
              style={{
                height: 30,
                padding: '0 6px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                fontSize: 12,
                width: 90,
              }}
            >
              <option value="all">{t('all')}</option>
              <option value="receivable">{t('ledger.advance')}</option>
              <option value="payable">{t('ledger.payable')}</option>
              <option value="settled">{t('ledger.settled')}</option>
            </select>

            <select
              value={nameSort}
              onChange={(e) => setNameSort(e.target.value)}
              style={{
                height: 30,
                padding: '0 6px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                fontSize: 12,
                width: 80,
              }}
            >
              <option value="none">{t('name')}</option>
              <option value="a-z">{t('sort.az')}</option>
              <option value="z-a">{t('sort.za')}</option>
            </select>

            <select
              value={balanceSort}
              onChange={(e) => setBalanceSort(e.target.value)}
              style={{
                height: 30,
                padding: '0 6px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                fontSize: 12,
                width: 90,
              }}
            >
              <option value="none">{t('balance')}</option>
              <option value="highest">{t('sort.highLow')}</option>
              <option value="lowest">{t('sort.lowHigh')}</option>
            </select>
          </div>

          <input
            type="text"
            placeholder={t('supplier.search')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: '100%',
              height: 34,
              padding: '0 10px',
              borderRadius: 8,
              border: '1px solid #ddd6fe',
              marginBottom: 10,
            }}
          />

          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
            }}
          >
            {(activeTab === 'active' ? activeSuppliers : hiddenSuppliers).map((supplier) => {
              const balance = Number(supplier.balance ?? supplier.openingBalance) || 0;
              const balanceColor = balance > 0 ? '#dc2626' : balance < 0 ? '#16a34a' : '#6b7280';

              return (
                <div
                  key={supplier._id}
                  id={`supplier-${supplier._id}`}
                  onClick={() => {
                    setSelectedSupplierId(supplier._id);

                    setSupplierName(supplier.name);

                    const list = activeTab === 'active' ? activeSuppliers : hiddenSuppliers;

                    setSelectedIndex(list.findIndex((s) => s._id === supplier._id));

                    loadSupplierLedger(supplier._id);
                  }}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 10,
                    marginBottom: 6,
                    cursor: 'pointer',
                    position: 'relative',
                    background: selectedSupplierId === supplier._id ? '#f3e8ff' : '#ffffff',
                    border:
                      selectedSupplierId === supplier._id
                        ? '1px solid #7c3aed'
                        : '1px solid #e5e7eb',
                  }}
                >
                  {/* LEFT */}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      {supplier.name}

                      {supplier.isDeleted === true && (
                        <div
                          style={{
                            marginTop: 2,
                            fontSize: 10,
                            fontWeight: 700,
                            color:
                              supplier.hiddenReason === 'deleted'
                                ? '#dc2626'
                                : supplier.hiddenReason === 'converted'
                                  ? '#7c3aed'
                                  : '#6b7280',
                          }}
                        >
                          {supplier.hiddenReason === 'deleted'
                            ? 'Deleted'
                            : supplier.hiddenReason === 'converted'
                              ? 'Converted to Party'
                              : supplier.hiddenReason === 'merged'
                                ? 'Merged'
                                : 'Hidden'}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 800,
                        color: balanceColor,
                        marginTop: 2,
                      }}
                    >
                      {formatMoneyDisplay(balance)}
                    </div>
                  </div>

                  {/* RIGHT ACTIONS */}
                  {(selectedSupplierId === supplier._id || isMobile) && (
                    <div
                      style={{
                        display: 'flex',
                        gap: 6,
                        position: 'absolute',
                        insetInlineEnd: 8,
                        bottom: 6,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {supplier.isDeleted !== true && (
                        <>
                          {canEditSuppliers && (
                            <button
                              onClick={(e) => handleEditClick(e, supplier)}
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: 6,
                                border: '1px solid #7c3aed',
                                background: '#f3e8ff',
                                color: '#6b21a8',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                              }}
                              title="Edit"
                            >
                              <FaEdit size={12} />
                            </button>
                          )}
                          {canDeleteSuppliers && (
                            <button
                              onClick={(e) => handleDeleteClick(e, supplier._id)}
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: 6,
                                border: '1px solid #ef4444',
                                background: '#fef2f2',
                                color: '#b91c1c',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                              }}
                              title="Delete"
                            >
                              <FaTrash size={12} />
                            </button>
                          )}
                          {canConvertSuppliers && (
                            <button
                              onClick={(e) => handleConvertToParty(e, supplier)}
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: 6,
                                border: '1px solid #7c3aed',
                                background: '#f5f3ff',
                                color: '#6d28d9',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                fontWeight: 800,
                                fontSize: 12,
                              }}
                              title="Convert to Party"
                            >
                              P
                            </button>
                          )}
                        </>
                      )}

                      {/* ✅ RESTORE ONLY DELETED SUPPLIER */}
                      {canRestoreSuppliers &&
                        supplier.isDeleted === true &&
                        supplier.hiddenReason === 'deleted' && (
                          <button
                            onClick={(e) => handleRestoreSupplier(e, supplier)}
                            style={{
                              height: 26,
                              padding: '0 8px',
                              borderRadius: 6,
                              border: '1px solid #16a34a',
                              background: '#f0fdf4',
                              color: '#15803d',
                              cursor: 'pointer',
                              fontSize: 11,
                              fontWeight: 700,
                            }}
                            title="Restore Supplier"
                          >
                            Restore
                          </button>
                        )}
                    </div>
                  )}
                </div>
              );
            })}

            {canCreateSuppliers &&
              activeTab === 'active' &&
              searchTerm.trim() !== '' &&
              activeSuppliers.length === 0 && (
                <div
                  style={{
                    marginTop: 12,
                    padding: '10px',
                    borderRadius: 8,
                    border: '1px dashed #a78bfa',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: '#faf5ff',
                    fontSize: 13,
                    fontWeight: 600,
                    color: '#7c3aed',
                  }}
                  onClick={() => {
                    setEditingSupplier(null);

                    setShowForm(true);

                    setTimeout(() => {
                      const event = new CustomEvent('quick-supplier-fill', {
                        detail: {
                          name: searchTerm,
                          supplierType: 'vendor',
                          openingBalance: 0,
                        },
                      });

                      window.dispatchEvent(event);
                    }, 50);
                  }}
                >
                  + {t('supplier.addNew')} “{searchTerm}”
                </div>
              )}
          </div>
        </div>

        <div
          style={{
            flex: 1,
            padding: 16,
            display: isMobile && !selectedSupplierId ? 'none' : 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minHeight: 0,
          }}
        >
          {!selectedSupplierId && (
            <div style={{ textAlign: 'center', marginTop: 40 }}>
              {t('supplier.selectToViewLedger')}
            </div>
          )}

          {ledgerLoading && (
            <div style={{ textAlign: 'center', marginTop: 40 }}>{t('common.loadingLedger')}</div>
          )}

          {canViewSupplierLedger && !ledgerLoading && ledgerData && (
            <>
              <SupplierLedgerHeader
                suppliers={activeTab === 'active' ? activeSuppliers : hiddenSuppliers}
                sid={selectedSupplierId}
                setSid={setSelectedSupplierId}
                pageSize={10}
                setPageSize={() => {}}
                print={() => window.print()}
                name={ledgerData?.supplierName || ''}
                token={token}
                printSize={printSize}
                start={ledgerStartDate}
                end={ledgerEndDate}
                setStart={setLedgerStartDate}
                setEnd={setLedgerEndDate}
                supplierName={supplierName}
                setSupplierName={setSupplierName}
                showSuggestions={showSuggestions}
                setShowSuggestions={setShowSuggestions}
                load={(id, s, e) => loadSupplierLedger(id)}
                setSearch={setLedgerSearch}
                setPage={() => {}}
                navigate={navigate}
                isMobile={isMobile}
                onBack={() => setSelectedSupplierId(null)}
                opening={ledgerData?.openingBalance || 0}
                dateFilteredLedger={ledgerData?.ledger || []}
                totalDebit={(ledgerData?.ledger || []).reduce((sum, e) => sum + (e.debit || 0), 0)}
                totalCredit={(ledgerData?.ledger || []).reduce(
                  (sum, e) => sum + (e.credit || 0),
                  0
                )}
                closingBalance={closing}
                balanceStatus={closing > 0 ? 'Payable' : closing < 0 ? 'Advance' : 'Settled'}
                balanceColor={closingColor}
              />

              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflow: 'hidden',
                }}
              >
                {local && ledgerData?.coverageFrom && (
                  <div style={{ fontSize: 11, color: '#92400e', padding: '4px 2px' }}>
                    {t('offline.ledgerCoverage').replace('{date}', ledgerData.coverageFrom)}
                  </div>
                )}
                <LedgerTable
                  ledgerData={ledgerData?.ledger || []}
                  search={ledgerSearch}
                  openingBalance={ledgerData?.openingBalance || 0}
                  onRowClick={handleRowClick}
                  onEdit={handleRowClick}
                  onDeleteEntry={local ? undefined : ledgerDelete.deleteEntry}
                  canDeleteEntry={ledgerDelete.canDeleteEntry}
                  deletingEntryId={ledgerDelete.deletingEntryId}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {showConfirm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 3000,
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: 16,
              padding: 24,
              width: 420,
              boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
              animation: 'fadeIn 0.2s ease',
            }}
          >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: '50%',
                  background: '#fee2e2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 18,
                }}
              >
                ⚠️
              </div>

              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{t('confirm.deleteTitle')}</div>
                <div style={{ fontSize: 13, color: '#6b7280' }}>
                  {t('confirm.actionIrreversible')}
                </div>
              </div>
            </div>

            {/* Body */}
            <div style={{ fontSize: 14, color: '#374151', lineHeight: 1.6 }}>
              {t('confirm.deleteSupplier')}
              <br />
              <br />• {t('supplier.deleteHasHistory')}{' '}
              <b style={{ color: '#b91c1c' }}>{t('supplier.blocked')}</b>.
              <br />• {t('supplier.deleteNoHistory')}{' '}
              <b style={{ color: '#dc2626' }}>{t('supplier.permanentlyDeleted')}</b>.
            </div>

            {/* Footer Buttons */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 24,
              }}
            >
              <button
                onClick={cancelDelete}
                style={{
                  padding: '8px 16px',
                  borderRadius: 8,
                  border: '1px solid #d1d5db',
                  background: '#ffffff',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                {t('cancel')}
              </button>

              <button
                onClick={confirmDelete}
                style={{
                  padding: '8px 16px',
                  borderRadius: 8,
                  border: 'none',
                  background: '#dc2626',
                  color: '#ffffff',
                  cursor: 'pointer',
                  fontWeight: 600,
                  boxShadow: '0 4px 12px rgba(220,38,38,0.3)',
                }}
              >
                {t('confirm.yesDelete')}
              </button>
            </div>
          </div>
        </div>
      )}
      {showMergeConfirm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 4000,
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: 16,
              padding: 26,
              width: 450,
              boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
            }}
          >
            {/* Header */}
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 14 }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  background: '#ede9fe',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 18,
                }}
              >
                🔄
              </div>

              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{t('supplier.merge')}</div>
                <div style={{ fontSize: 13, color: '#6b7280' }}>{t('supplier.mergeDesc')}</div>
              </div>
            </div>

            {/* Body */}
            <div style={{ fontSize: 14, color: '#374151', lineHeight: 1.6 }}>
              {t('supplier.mergeWarning')}
              <br />
              <br />
              {t('supplier.mergeContinue')}
              <br />• {t('supplier.mergeMoveTransactions')}
              <br />• {t('supplier.mergeSourceHidden')}
              <br />• {t('confirm.actionIrreversible')}
            </div>

            {/* Buttons */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 24,
              }}
            >
              <button
                onClick={() => {
                  setShowMergeConfirm(false);
                  setMergeData(null);
                }}
                style={{
                  padding: '8px 16px',
                  borderRadius: 8,
                  border: '1px solid #d1d5db',
                  background: '#ffffff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t('common.cancel')}
              </button>

              <button
                onClick={async () => {
                  if (!canMergeSuppliers) {
                    alert('You do not have permission to merge suppliers');
                    return;
                  }

                  try {
                    await confirmMergeSupplier(mergeData, token);

                    setShowMergeConfirm(false);
                    setMergeData(null);
                    setShowForm(false);
                    setEditingSupplier(null);

                    await loadSuppliers();

                    alert(t('alerts.suppliersMerged'));
                  } catch (err) {
                    console.error(err);
                    alert(t('alerts.mergeFailed'));
                  }
                }}
                style={{
                  padding: '8px 16px',
                  borderRadius: 8,
                  border: 'none',
                  background: '#7c3aed',
                  color: '#ffffff',
                  fontWeight: 600,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(124,58,237,0.3)',
                }}
              >
                {t('supplier.yesMerge')}
              </button>
            </div>
          </div>
        </div>
      )}
      <WhatsAppShareModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        onSelect={(type) => {
          setShowShareModal(false);

          if (!selectedSupplierId) return;

          const selectedSupplier = suppliers.find((s) => s._id === selectedSupplierId);

          const query = new URLSearchParams({
            startDate: ledgerStartDate || '',
            endDate: ledgerEndDate || '',
            size: printSize,
            lang: getCurrentLanguage(),
          }).toString();

          const pdfUrl = `${process.env.REACT_APP_API_BASE_URL}/api/print/supplier-ledger/${selectedSupplierId}/pdf?${query}`;

          sendPdfToWhatsApp({
            phone: selectedSupplier?.phone || selectedSupplier?.mobile,
            customerName: selectedSupplier?.name,
            balance: closing,
            businessName: 'Your Business',
            mobile: '',
            lang: getCurrentLanguage(),
            pdfUrl,
            token,
            preferredApp: type,
          });
        }}
      />
    </PageLayout>
  );
};

export default SuppliersPage;
