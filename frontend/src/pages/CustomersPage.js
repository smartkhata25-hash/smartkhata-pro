import { localInvoiceOptions, saveLocalParty, tradingLocal, useTradingLocal } from '../offline/tradingData';
// 📁 src/pages/CustomersPage.js
import axios from 'axios';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { formatMoneyDisplay } from '../utils/money';
import {
  fetchCustomers,
  addCustomer,
  updateCustomer,
  deleteCustomer,
  restoreCustomer,
  convertCustomerToParty,
} from '../services/customerService';
import CustomerForm from '../components/CustomerForm';
import PageLayout from '../components/PageLayout';
import useTradingLedger from '../hooks/useTradingLedger';
import LedgerTable from '../components/LedgerTable';
import { confirmMergeCustomers } from '../services/customerService';

import CustomerLedgerHeader from '../components/CustomerLedgerHeader';
import { useLocation, useNavigate } from 'react-router-dom';
import { t } from '../i18n/i18n';
import { sendWhatsAppReminder } from '../utils/whatsapp';
import { fetchWhatsAppTemplate } from '../services/whatsAppTemplateService';
import { FaWhatsapp } from 'react-icons/fa';
import { FaEdit, FaTrash } from 'react-icons/fa';

import { getCurrentLanguage } from '../i18n/i18n';

import usePageMemory from '../hooks/usePageMemory';
import { hasPermission } from '../utils/permissionHelper';
import { getCachedCustomers } from '../utils/customerCache';
import useTradingLedgerDelete from '../hooks/useTradingLedgerDelete';

const CUSTOMER_PAGE_DEFAULTS = {
  searchTerm: '',
  activeTab: 'active',
  balanceFilter: 'all',
  nameSort: 'none',
  balanceSort: 'none',

  selectedCustomerId: '',
  customerName: '',

  ledgerStartDate: '',
  ledgerEndDate: '',
  ledgerSearch: '',
};

const CustomersPage = () => {
  const [customers, setCustomers] = useState(() => getCachedCustomers());
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  const [filterType] = useState('all');

  const [offlineLoading, setLedgerLoading] = useState(false);
  const [offlineData, setLedgerData] = useState(null);

  const [selectedIndex, setSelectedIndex] = useState(-1);

  const [showMergeConfirm, setShowMergeConfirm] = useState(false);
  const [mergeData, setMergeData] = useState(null);

  const [showSuggestions, setShowSuggestions] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [whatsAppTemplate, setWhatsAppTemplate] = useState(null);

  const {
    state: pageMemory,
    updateField: updatePageField,
    resetFields: resetPageFields,
    isHydrated: isPageMemoryReady,
  } = usePageMemory('customers_page_state', CUSTOMER_PAGE_DEFAULTS, {
    expiryHours: 24,
    delay: 350,
  });

  const {
    searchTerm,
    activeTab,
    balanceFilter,
    nameSort,
    balanceSort,

    selectedCustomerId,
    customerName,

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

  const setSelectedCustomerId = useCallback(
    (value) => updatePageField('selectedCustomerId', value),
    [updatePageField]
  );

  const setCustomerName = useCallback(
    (value) => updatePageField('customerName', value),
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
  // 📱 MOBILE VIEW STATE
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [printSize] = useState(localStorage.getItem('ledgerPrintSize') || 'A5');

  const location = useLocation();
  const navigate = useNavigate();
  const token = localStorage.getItem('token');
  const local = useTradingLocal();
  const localPartyTicket = useRef(null);
  const savingParty = useRef(false);
  const canViewCustomers = hasPermission('customers.view');
  const canCreateCustomers = hasPermission('customers.create');
  const canEditCustomers = hasPermission('customers.edit');
  const canDeleteCustomers = !local && hasPermission('customers.delete');
  const canRestoreCustomers = hasPermission('customers.restore');
  const canMergeCustomers = hasPermission('customers.merge');
  const canConvertCustomers = !local && hasPermission('customers.convert');
  const canViewCustomerLedger = hasPermission('customers.view_ledger');
  const ledgerRestoreRef = useRef(false);

  useEffect(() => {
    if (!canViewCustomers) {
      navigate('/dashboard');
    }
  }, [canViewCustomers, navigate]);
  const loadCustomers = useCallback(async () => {
    if (!canViewCustomers || !isPageMemoryReady) {
      return;
    }

    try {
      const data = local ? (await localInvoiceOptions()).customers : await fetchCustomers(token, { status: 'all' });

      setCustomers(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error(t('alerts.customersLoadFailed'), error);
    }
  }, [local, token, canViewCustomers, isPageMemoryReady]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    if (local) return;
    const fetchBusinessInfo = async () => {
      try {
        const res = await axios.get(`${process.env.REACT_APP_API_BASE_URL}/api/users/profile`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        setBusinessName(res.data?.businessName || '');
      } catch (err) {
        console.error('Business fetch failed', err);
      }
    };

    fetchBusinessInfo();
  }, [local, token]);

  useEffect(() => {
    if (local) return;
    fetchWhatsAppTemplate('trading')
      .then(setWhatsAppTemplate)
      .catch(() => {
        setWhatsAppTemplate(null);
      });
  }, [local]);

  // 📱 HANDLE RESPONSIVE
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);

    if (params.get('new') === 'true') {
      if (canCreateCustomers) {
        setEditingCustomer(null);
        setShowForm(true);
      }

      navigate('/customers', { replace: true });
    }
  }, [location.search, navigate, canCreateCustomers]);

  const online = !local && canViewCustomerLedger && canViewCustomers;
  const ledgerEntity = selectedCustomerId && isPageMemoryReady
    ? customers.find(item => String(item._id) === String(selectedCustomerId))
    : null;
  const trading = useTradingLedger('customer', ledgerEntity?._id, ledgerStartDate, ledgerEndDate, online);
  const { reload } = trading;
  const ledgerLoading = local ? offlineLoading : trading.loading;
  const verifiedLedger = online && ledgerEntity && !trading.status && !trading.loading;
  const ledgerData = local ? offlineData : verifiedLedger ? trading : null;
  const opening = local ? offlineData?.openingBalance || 0 : trading.opening;

  const loadCustomerLedger = useCallback(
    async (customerId, startDate = ledgerStartDate, endDate = ledgerEndDate) => {
      if (!customerId) {
        setLedgerData(null);
        return;
      }

      if (!canViewCustomerLedger) {
        alert('You do not have permission to view customer ledger');
        return;
      }

      // Online selection and date changes are driven by the shared hook.
      if (!local) {
        if (customerId === selectedCustomerId && startDate === ledgerStartDate && endDate === ledgerEndDate) {
          reload();
        }
        return;
      }

      setLedgerLoading(true);

      try {
        const customer = customers.find((item) => String(item._id) === String(customerId));

        if (!customer) {
          setLedgerData(null);
          return;
        }

        const data = await tradingLocal('partyLedger', 'customer', customer._id, {
          from: startDate || '',
          through: endDate || '',
        });

        setLedgerData(data || null);
      } catch (error) {
        console.error(t('alerts.ledgerLoadFailed'), error);
        // An offline ledger that cannot be verified is explained, never left blank.
        alert(error?.message || t('alerts.ledgerLoadFailed'));

        setLedgerData(null);
      } finally {
        setLedgerLoading(false);
      }
    },
    [local, customers, ledgerStartDate, ledgerEndDate, canViewCustomerLedger, selectedCustomerId, reload]
  );

  const handleLedgerDeleted = useCallback(async () => {
    await Promise.all([
      local ? loadCustomerLedger(selectedCustomerId, ledgerStartDate, ledgerEndDate) : reload(),
      loadCustomers(),
    ]);
  }, [
    local,
    reload,
    selectedCustomerId,
    ledgerStartDate,
    ledgerEndDate,
    loadCustomerLedger,
    loadCustomers,
  ]);
  const ledgerDelete = useTradingLedgerDelete({ onDeleted: handleLedgerDeleted });

  useEffect(() => {
    if (!isPageMemoryReady) return;
    if (ledgerRestoreRef.current) return;
    if (!selectedCustomerId) return;
    if (customers.length === 0) return;

    const selectedCustomer = ledgerEntity;

    if (!selectedCustomer) {
      setSelectedCustomerId('');
      setCustomerName('');
      setLedgerData(null);

      ledgerRestoreRef.current = true;

      return;
    }

    ledgerRestoreRef.current = true;
    if (local) loadCustomerLedger(selectedCustomerId, ledgerStartDate, ledgerEndDate);
  }, [
    isPageMemoryReady,
    customers,
    ledgerEntity,
    selectedCustomerId,
    ledgerStartDate,
    ledgerEndDate,
    loadCustomerLedger,
    local,
    setSelectedCustomerId,
    setCustomerName,
  ]);

  useEffect(() => {
    if (!selectedCustomerId || customers.length === 0) {
      return;
    }

    const timer = setTimeout(() => {
      const selectedElement = document.getElementById(`customer-${selectedCustomerId}`);

      selectedElement?.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'auto',
      });
    }, 100);

    return () => clearTimeout(timer);
  }, [selectedCustomerId, customers]);

  const handleAddClick = () => {
    if (!canCreateCustomers) {
      alert('You do not have permission to create customers');
      return;
    }

    setEditingCustomer(null);
    setShowForm(true);
  };

  const handleEditClick = (e, customer) => {
    e.stopPropagation();

    if (!canEditCustomers) {
      alert('You do not have permission to edit customers');
      return;
    }

    setEditingCustomer(customer);
    setShowForm(true);
  };

  const handleDeleteClick = async (e, id) => {
    e.stopPropagation();

    if (!canDeleteCustomers) {
      alert('You do not have permission to delete customers');
      return;
    }

    setDeleteId(id);
    setShowConfirm(true);
  };

  const confirmDelete = async () => {
    if (!canDeleteCustomers) {
      alert('You do not have permission to delete customers');
      return;
    }

    try {
      if (deleteId) {
        await deleteCustomer(deleteId);
        setDeleteId(null);
        setShowConfirm(false);
        await loadCustomers();
        setActiveTab('hidden');
      }
    } catch (err) {
      console.error('Error deleting customer:', err);
      alert(t('alerts.customerDeleteFailed'));
    }
  };

  const handleConvertToParty = async (e, customer) => {
    e.stopPropagation();

    if (!canConvertCustomers) {
      alert('You do not have permission to convert customers');
      return;
    }

    if (!window.confirm(`${customer.name} کو Party میں convert کرنا ہے؟`)) return;

    try {
      await convertCustomerToParty(customer._id);
      await loadCustomers();
      setActiveTab('hidden');
      if (selectedCustomerId === customer._id) {
        setSelectedCustomerId('');
        setCustomerName('');
        setLedgerData(null);
      }

      alert('Customer party میں convert ہو گیا');
    } catch (err) {
      alert(err?.response?.data?.message || 'Convert failed');
    }
  };

  const handleRestoreCustomer = async (e, customer) => {
    e.stopPropagation();

    if (!canRestoreCustomers) {
      alert('You do not have permission to restore customers');
      return;
    }

    if (customer.hiddenReason !== 'deleted') {
      alert('صرف Delete کیا ہوا Customer restore ہو سکتا ہے');
      return;
    }

    if (!window.confirm(`${customer.name} کو دوبارہ Active کرنا ہے؟`)) {
      return;
    }

    try {
      await restoreCustomer(customer._id, token);

      if (selectedCustomerId === customer._id) {
        setSelectedCustomerId('');
        setCustomerName('');
        setLedgerData(null);
      }

      await loadCustomers();
      setActiveTab('active');
      alert('Customer restore ہو گیا');
    } catch (err) {
      alert(err?.response?.data?.message || 'Customer restore failed');
    }
  };

  const cancelDelete = () => {
    setDeleteId(null);
    setShowConfirm(false);
  };

  const handleFormSubmit = async (formData) => {
    if (editingCustomer && !canEditCustomers) {
      alert('You do not have permission to edit customers');
      return;
    }

    if (!editingCustomer && !canCreateCustomers) {
      alert('You do not have permission to create customers');
      return;
    }

    if (local) {
      if (savingParty.current) return;
      savingParty.current = true;
      try {
        await saveLocalParty(localPartyTicket, 'customer', formData, editingCustomer);
        setShowForm(false);
        setEditingCustomer(null);
        await loadCustomers();
      } catch (error) {
        alert(error.message || t('offline.partyProfileScope'));
      } finally {
        savingParty.current = false;
      }
      return;
    }
    try {
      const finalData = {
        ...formData,
        openingBalance: parseFloat(formData.openingBalance) || 0,
      };

      // 🔹 UPDATE CUSTOMER
      if (editingCustomer) {
        const res = await updateCustomer(editingCustomer._id, finalData);

        // 🟡 MERGE REQUIRED
        if (res?.mergeRequired) {
          setMergeData({
            sourceCustomerId: res.sourceCustomerId,
            targetCustomerId: res.targetCustomerId,
          });

          setShowMergeConfirm(true);
          return;
        }

        // ✅ normal update
        setShowForm(false);
        setEditingCustomer(null);
        await loadCustomers();
        if (selectedCustomerId === editingCustomer._id) reload();
        return;
      }

      // 🔹 ADD CUSTOMER
      const res = await addCustomer(finalData);

      // 🔴 DUPLICATE CUSTOMER
      if (res?.duplicate) {
        alert(t('alerts.customerDuplicate'));
        return; // ❌ form بند نہیں ہوگا
      }

      // ✅ normal add
      setShowForm(false);
      setEditingCustomer(null);
      await loadCustomers();
    } catch (error) {
      console.error('Customer form submission failed:', error);
      alert(error.response?.data?.message || t('alerts.customerSaveFailed'));
    }
  };

  const filteredCustomers = customers
    .filter((customer) => {
      const term = searchTerm.toLowerCase();
      return (
        customer.name.toLowerCase().includes(term) ||
        (customer.email && customer.email.toLowerCase().includes(term)) ||
        (customer.phone && customer.phone.includes(term))
      );
    })
    .filter((customer) => {
      const balance = Number(customer.balance) || 0;

      if (filterType === 'receivable') return balance > 0;
      if (filterType === 'payable') return balance < 0;
      if (filterType === 'settled') return balance === 0;
      return true;
    });

  const activeCustomers = filteredCustomers
    .filter((c) => c.isActive !== false)
    .filter((c) => {
      const bal = Number(c.balance) || 0;
      if (balanceFilter === 'receivable') return bal > 0;
      if (balanceFilter === 'payable') return bal < 0;
      if (balanceFilter === 'settled') return bal === 0;
      return true;
    })
    .sort((a, b) => {
      const balA = Number(a.balance) || 0;
      const balB = Number(b.balance) || 0;

      if (nameSort === 'a-z') return a.name.localeCompare(b.name);
      if (nameSort === 'z-a') return b.name.localeCompare(a.name);

      if (balanceSort === 'highest') return balB - balA;
      if (balanceSort === 'lowest') return balA - balB;

      return new Date(b.createdAt) - new Date(a.createdAt);
    });

  const hiddenCustomers = filteredCustomers.filter((c) => c.isActive === false);
  useEffect(() => {
    const handleKeyDown = (e) => {
      const list = activeTab === 'active' ? activeCustomers : hiddenCustomers;

      if (!list.length) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();

        setSelectedIndex((prev) => {
          const next = prev < 0 ? 0 : Math.min(prev + 1, list.length - 1);

          const customer = list[next];

          setSelectedCustomerId(customer._id);
          setCustomerName(customer.name);

          setTimeout(() => {
            const selectedEl = document.getElementById(`customer-${customer._id}`);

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

          const customer = list[next];

          setSelectedCustomerId(customer._id);
          setCustomerName(customer.name);

          setTimeout(() => {
            const selectedEl = document.getElementById(`customer-${customer._id}`);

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
          const customer = list[selectedIndex];
          if (!customer) return;
          setSelectedCustomerId(customer._id);
          setCustomerName(customer.name);
          loadCustomerLedger(customer._id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTab,
    selectedIndex,
    loadCustomerLedger,
    activeCustomers,
    hiddenCustomers,
    setSelectedCustomerId,
    setCustomerName,
  ]);

  const offlineRows = offlineData?.ledger || [];
  const closing = local
    ? Number(offlineRows.length ? offlineRows[offlineRows.length - 1].balance || 0 : opening)
    : trading.closing;
  const totalDebit = local ? offlineRows.reduce((sum, row) => sum + Number(row.debit || 0), 0) : trading.debit;
  const totalCredit = local ? offlineRows.reduce((sum, row) => sum + Number(row.credit || 0), 0) : trading.credit;

  const closingColor = closing > 0 ? '#16a34a' : closing < 0 ? '#2563eb' : '#6b7280';

  return (
    <PageLayout>
      {/* ================= ADD / EDIT CUSTOMER FORM ================= */}
      {showForm && (
        <CustomerForm
          localProfileOnly={local}
          initialData={editingCustomer}
          onSubmit={handleFormSubmit}
          onCancel={() => {
            setShowForm(false);
            setEditingCustomer(null);
          }}
        />
      )}

      {/* ================= WORKSPACE ================= */}
      <div
        style={{
          display: 'flex',
          height: '100%',
          flexDirection: isMobile ? 'column' : 'row',
        }}
      >
        {/* ========= LEFT: CUSTOMERS LIST ========= */}
        <div
          style={{
            width: isMobile ? '100%' : '20%',
            display: isMobile && selectedCustomerId ? 'none' : 'flex',
            minWidth: isMobile ? '100%' : 260,
            borderRight: isMobile ? 'none' : '1px solid #e5e7eb',
            padding: 12,
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 10,
              flexWrap: 'wrap',
            }}
          >
            {canCreateCustomers && (
              <button
                onClick={handleAddClick}
                style={{
                  height: 30,
                  padding: '0 10px',
                  borderRadius: 6,
                  border: '1px solid #2563eb',
                  background: '#2563eb',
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
                background: activeTab === 'active' ? '#eef2ff' : '#ffffff',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {t('common.active')}
            </button>

            <button
              onClick={() => setActiveTab('hidden')}
              style={{
                height: 30,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                background: activeTab === 'hidden' ? '#eef2ff' : '#ffffff',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {t('common.hidden')}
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

          {/* 🔽 SORT DROPDOWN — YAHAN ADD KARNA HAI */}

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
              <option value="all">{t('common.all')}</option>
              <option value="receivable">{t('ledger.receivable')}</option>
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
              <option value="none">{t('customer.name')}</option>
              <option value="a-z">A–Z</option>
              <option value="z-a">Z–A</option>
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
              <option value="highest">{t('common.highToLow')}</option>
              <option value="lowest">{t('common.lowToHigh')}</option>
            </select>
          </div>

          <input
            type="text"
            placeholder={t('customer.search')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: '100%',
              height: 34,
              padding: '0 10px',
              borderRadius: 8,
              border: '1px solid #cbd5f5',
              marginBottom: 10,
            }}
          />

          {/* 👇 existing customers list yahan آئے گی (next phase) */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              minHeight: 0,
            }}
          >
            {canCreateCustomers &&
              activeTab === 'active' &&
              searchTerm.trim() !== '' &&
              activeCustomers.length === 0 && (
                <div
                  style={{
                    marginBottom: 10,
                    padding: '10px',
                    borderRadius: 8,
                    border: '1px dashed #94a3b8',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: '#f8fafc',
                    fontSize: 13,
                    fontWeight: 600,
                    color: '#2563eb',
                  }}
                  onClick={() => {
                    setEditingCustomer(null);

                    setShowForm(true);

                    setTimeout(() => {
                      const event = new CustomEvent('quick-customer-fill', {
                        detail: {
                          name: searchTerm,
                          type: 'regular',
                          openingBalance: 0,
                        },
                      });

                      window.dispatchEvent(event);
                    }, 50);
                  }}
                >
                  + {t('customer.addNew')} “{searchTerm}”
                </div>
              )}
            {(activeTab === 'active' ? activeCustomers : hiddenCustomers).map((customer) => {
              const balance = Number(customer.balance) || 0;
              const balanceColor = balance > 0 ? '#16a34a' : balance < 0 ? '#dc2626' : '#6b7280';
              const typeColor =
                customer.type === 'vip'
                  ? '#facc15'
                  : customer.type === 'blocked'
                    ? '#ef4444'
                    : '#3b82f6';
              return (
                <div
                  id={`customer-${customer._id}`}
                  key={customer._id}
                  onClick={() => {
                    setSelectedCustomerId(customer._id);
                    setCustomerName(customer.name);
                    setSelectedIndex(
                      (activeTab === 'active' ? activeCustomers : hiddenCustomers).findIndex(
                        (c) => c._id === customer._id
                      )
                    );
                    loadCustomerLedger(customer._id);
                  }}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 10px',
                    borderRadius: 10,
                    marginBottom: 6,
                    position: 'relative',
                    cursor: 'pointer',
                    background: selectedCustomerId === customer._id ? '#eef2ff' : '#ffffff',
                    border:
                      selectedCustomerId === customer._id
                        ? '1px solid #6366f1'
                        : '1px solid #e5e7eb',
                  }}
                >
                  {/* LEFT */}
                  <div>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: 14,
                        color: typeColor,
                      }}
                    >
                      {customer.name}

                      {customer.type === 'vip' && ' ⭐'}
                      {customer.type === 'blocked' && ' ⛔'}

                      {customer.isActive === false && (
                        <div
                          style={{
                            marginTop: 2,
                            fontSize: 10,
                            fontWeight: 700,
                            color:
                              customer.hiddenReason === 'deleted'
                                ? '#dc2626'
                                : customer.hiddenReason === 'converted'
                                  ? '#7c3aed'
                                  : '#6b7280',
                          }}
                        >
                          {customer.hiddenReason === 'deleted'
                            ? 'Deleted'
                            : customer.hiddenReason === 'converted'
                              ? 'Converted to Party'
                              : customer.hiddenReason === 'merged'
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
                  {(selectedCustomerId === customer._id || isMobile) && (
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
                      {/* ✅ ACTIVE CUSTOMER ACTIONS */}
                      {customer.isActive !== false && (
                        <>
                          {canEditCustomers && (
                            <button
                              onClick={(e) => handleEditClick(e, customer)}
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: 6,
                                border: '1px solid #3b82f6',
                                background: '#eff6ff',
                                color: '#1d4ed8',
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
                          {canDeleteCustomers && (
                            <button
                              onClick={(e) => handleDeleteClick(e, customer._id)}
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

                          {canConvertCustomers && (
                            <button
                              onClick={(e) => handleConvertToParty(e, customer)}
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
                          {customer.phone && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();

                                sendWhatsAppReminder({
                                  phone: customer.phone,
                                  customerName: customer.name,
                                  balance: formatMoneyDisplay(customer.balance),
                                  businessName,
                                  lang: getCurrentLanguage(),
                                  template: whatsAppTemplate,
                                });
                              }}
                              style={{
                                fontSize: 12,
                                padding: '4px 8px',
                                borderRadius: 6,
                                border: '1px solid #22c55e',
                                background: '#ecfdf5',
                                color: '#16a34a',
                                cursor: 'pointer',
                                fontWeight: 700,
                              }}
                            >
                              <FaWhatsapp size={12} />
                            </button>
                          )}
                        </>
                      )}

                      {/* ✅ RESTORE ONLY DELETED CUSTOMER */}
                      {canRestoreCustomers &&
                        customer.isActive === false &&
                        customer.hiddenReason === 'deleted' && (
                          <button
                            onClick={(e) => handleRestoreCustomer(e, customer)}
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
                            title="Restore Customer"
                          >
                            Restore
                          </button>
                        )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {/* ========= RIGHT: LEDGER PLACEHOLDER (FIXED) ========= */}
        <div
          style={{
            flex: 1,
            padding: 16,
            display: isMobile && !selectedCustomerId ? 'none' : 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minHeight: 0,
          }}
        >
          {!selectedCustomerId && (
            <div style={{ textAlign: 'center', color: '#6b7280', marginTop: 40 }}>
              {t('customer.selectToViewLedger')}
            </div>
          )}

          {trading.status && <p role="alert">{t(trading.status)}</p>}
          {ledgerLoading && (
            <div style={{ textAlign: 'center', marginTop: 40 }}>{t('ledger.loading')}</div>
          )}

          {canViewCustomerLedger && !ledgerLoading && ledgerData && (
            <>
              {/* 🔒 FIXED LEDGER HEADER */}
              <CustomerLedgerHeader
                showBook={trading.book}
                showDays={trading.days}
                customers={customers}
                cid={selectedCustomerId}
                setCid={setSelectedCustomerId}
                pageSize={10}
                setPageSize={() => {}}
                print={() => window.print()}
                name={local ? ledgerData.customerName || '' : ledgerEntity.name}
                start={ledgerStartDate}
                end={ledgerEndDate}
                setStart={setLedgerStartDate}
                setEnd={setLedgerEndDate}
                customerName={customerName}
                setCustomerName={setCustomerName}
                showSuggestions={showSuggestions}
                setShowSuggestions={setShowSuggestions}
                printSize={printSize}
                load={loadCustomerLedger}
                setSearch={setLedgerSearch}
                setPage={() => {}}
                navigate={navigate}
                opening={opening}
                dateFilteredLedger={ledgerData?.ledger || []}
                isMobile={isMobile}
                onBack={() => setSelectedCustomerId('')}
                totalDebit={totalDebit}
                totalCredit={totalCredit}
                closingBalance={closing}
                balanceStatus={
                  closing > 0
                    ? t('ledger.receivable')
                    : closing < 0
                      ? t('ledger.advance')
                      : t('ledger.settled')
                }
                balanceColor={closingColor}
              />

              {/* 🔽 ONLY LEDGER ROWS SCROLL */}
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflow: 'hidden',
                }}
              >
                {local && ledgerData.coverageFrom && (
                  <div style={{ fontSize: 11, color: '#92400e', padding: '4px 2px' }}>
                    {t('offline.ledgerCoverage').replace('{date}', ledgerData.coverageFrom)}
                  </div>
                )}
                <LedgerTable
                  tradingColumns={trading.columns}
                  onSaleRefund={local ? undefined : navigate}
                  ledgerData={ledgerData.ledger || []}
                  search={ledgerSearch}
                  openingBalance={opening}
                  onDeleteEntry={local ? undefined : ledgerDelete.deleteEntry}
                  canDeleteEntry={ledgerDelete.canDeleteEntry}
                  deletingEntryId={ledgerDelete.deletingEntryId}
                  onEdit={(entry) => {
                    const type = entry.sourceType?.toLowerCase();

                    if ((type === 'sale_invoice' || type === 'invoice') && entry.invoiceId) {
                      navigate(`/sales?invoiceId=${entry.invoiceId}`);
                    } else if (type === 'receive_payment' && entry.referenceId) {
                      navigate(`/receive-payments/edit/${entry.referenceId}`);
                    } else if (type === 'refund_invoice' && entry.referenceId) {
                      navigate(`/refunds/edit/${entry.referenceId}`);
                    } else {
                      alert('Yeh entry edit nahi ho sakti');
                    }
                  }}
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
            background: 'rgba(0,0,0,0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 2000,
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: 12,
              padding: 20,
              width: 380,
              boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
            }}
          >
            <h3 style={{ marginTop: 0 }}>{t('alerts.confirmAction')}</h3>

            <p style={{ fontSize: 14, color: '#374151' }}>
              {t('alerts.confirmDeleteCustomer')}
              <br />
              <br />• {t('alerts.customerHiddenExplanation')} <b>{t('common.hidden')}</b>.
              <br />• {t('alerts.customerPermanentDelete')} <b>{t('alerts.permanentlyDeleted')}</b>.
            </p>

            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 12,
                marginTop: 20,
              }}
            >
              <button
                onClick={cancelDelete}
                style={{
                  padding: '8px 14px',
                  borderRadius: 8,
                  border: '1px solid #d1d5db',
                  background: '#ffffff',
                  cursor: 'pointer',
                }}
              >
                {t('common.no')}
              </button>

              <button
                onClick={confirmDelete}
                style={{
                  padding: '8px 14px',
                  borderRadius: 8,
                  border: 'none',
                  background: '#dc2626',
                  color: '#ffffff',
                  cursor: 'pointer',
                }}
              >
                {t('common.yesContinue')}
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
                  background: '#eef2ff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 18,
                }}
              >
                🔄
              </div>

              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{t('customer.mergeCustomers')}</div>
                <div style={{ fontSize: 13, color: '#6b7280' }}>
                  {t('customer.mergeDescription')}
                </div>
              </div>
            </div>

            {/* Body */}
            <div style={{ fontSize: 14, color: '#374151', lineHeight: 1.6 }}>
              {t('customer.mergeWarning')}
              <br />
              <br />
              {t('customer.mergeIfContinue')}
              <br />• {t('customer.mergeMoveTransactions')}
              <br />• {t('customer.mergeHideSource')}
              <br />• {t('customer.mergeCannotUndo')}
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
                {t('cancel')}
              </button>

              <button
                onClick={async () => {
                  if (!canMergeCustomers) {
                    alert('You do not have permission to merge customers');
                    return;
                  }

                  try {
                    await confirmMergeCustomers(mergeData, token);

                    setShowMergeConfirm(false);
                    setMergeData(null);
                    setShowForm(false);
                    setEditingCustomer(null);

                    await loadCustomers();
                    if (selectedCustomerId === mergeData.targetCustomerId) reload();
                    alert(t('alerts.customersMerged'));
                  } catch (err) {
                    console.error(err);
                    alert(t('alerts.mergeFailed'));
                  }
                }}
                style={{
                  padding: '8px 16px',
                  borderRadius: 8,
                  border: 'none',
                  background: '#2563eb',
                  color: '#ffffff',
                  fontWeight: 600,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(37,99,235,0.3)',
                }}
              >
                {t('customer.yesMerge')}
              </button>
            </div>
          </div>
        </div>
      )}
    </PageLayout>
  );
};

export default CustomersPage;
