import useBillBook from '../hooks/useBillBook';
import BillNumberMode from '../components/BillNumberMode';
import SaleRefundButton, { eligibleSale, refundPath } from './SaleRefundButton';
import React, { useEffect, useState, useRef, useCallback } from 'react';
import { getCurrentLanguage, t } from '../i18n/i18n';
import { localInvoiceOptions, localNextNumber, saveLocalInvoice, tradingLocal, useTradingLocal, useInvoiceCorrection, submitInvoiceCorrection, InvoiceCorrectionNotice, useLocalInvoicePreview } from '../offline/tradingData';
import { getPrintSettings, updatePrintSettings } from '../services/printSettingService';
import { resetPrintSettings } from '../services/printSettingService';
import {
  createInvoice,
  updateInvoice,
  deleteInvoice,
  getInvoiceById,
  navigateInvoice,
  getLastInvoiceNo,
} from '../services/salesService';
import { getCustomerBalance } from '../services/customerLedgerService';
import { getPartyBalance } from '../services/partyLedgerService';
import {
  fetchInvoiceFormOptions,
  getCachedInvoiceFormOptions,
  invalidateInvoiceFormOptionsSections,
} from '../services/invoiceFormOptionsService';

import InvoiceTable from './InvoiceTable';
import './InvoiceForm.css';
import { FaEye, FaFilePdf, FaPaperclip, FaPrint, FaSearch } from 'react-icons/fa';
import QuotationDrawer from './QuotationDrawer';
import { useLocation } from 'react-router-dom';
import InvoiceSearchModal from './InvoiceSearchModal';
import { useNavigate } from 'react-router-dom';
import CustomerForm from './CustomerForm';
import useFormPersist from '../hooks/useFormPersist';
import { hasPermission } from '../utils/permissionHelper';
import {
  formatMoneyDisplay,
  getInvoiceItemMoney,
  moneyNumber,
  roundMoney,
  sanitizeMoneyInput,
} from '../utils/money';
import {
  createQuotation,
  deleteQuotation,
  getQuotationById,
  getQuotations,
  updateQuotation,
} from '../services/quotationService';
import {
  formatBusinessDateForDisplay,
  getBusinessDateInputValue,
  getBusinessTimeInputValue,
} from '../utils/localDateTime';
const API = process.env.REACT_APP_API_BASE_URL;

const InvoiceForm = ({
  token,
  onHistoryReset,
  editingInvoice = null,
  invoiceId,
  onCustomerChange,
  onProductChange,
  salesHistory = [],
  loadingHistory = false,
}) => {
  const local = useTradingLocal();
  const correction = useInvoiceCorrection(false);
  const correctionDraft = correction.draft;
  const offlineTicket = useRef(null);
  const savedLocalId = useRef(null);
  const submitLock = useRef(false);
  const localPreview = useLocalInvoicePreview();
  const onlineUncertain = useRef(false);
  const printRef = useRef();
  const customerInputRef = useRef(null);
  const fileInputRef = useRef();
  const discountPercentRef = useRef(null);
  const deleteInFlightRef = useRef(false);
  const location = useLocation();
  const canViewSales = hasPermission('sales.view');
  const canCreateSales = hasPermission('sales.create');
  const canEditSales = !local && hasPermission('sales.edit');
  const canPrintSales = hasPermission('sales.print');
  const canRefundSale = !local && canViewSales && hasPermission('refunds.create');
  const canDeleteSales = !local && hasPermission('sales.delete');
  const canReceiveSalesPayment = hasPermission('sales.receive_payment');
  const canCreateCustomer = !local && hasPermission('customers.create');
  const canViewCost = hasPermission('products.view_cost');
  const canManagePrintSettings = !local && hasPermission('settings.print');

  const [editingInvoiceFromAPI, setEditingInvoiceFromAPI] = useState(null);

  const bookAccess = useBillBook(!local);
  const [billBookNo, setBillBookNo] = useState('');
  const [bookEdited, setBookEdited] = useState(false);
  const [billNo, setBillNo] = useState('Auto');
  // Offline only: the number the next invoice will receive, read from the verified local counters (nothing is reserved).
  const [localBill, setLocalBill] = useState('');

  const [invoiceDate, setInvoiceDate] = useState('');
  const [invoiceTime, setInvoiceTime] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [by, setBy] = useState('');
  const [hideCost, setHideCost] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [existingAttachments, setExistingAttachments] = useState([]);
  const [footerText, setFooterText] = useState('');
  const [customers, setCustomers] = useState([]);
  const [parties, setParties] = useState([]);
  const [selectedCustomerType, setSelectedCustomerType] = useState('customer');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [products, setProducts] = useState([]);
  const [customerSuggestions, setCustomerSuggestions] = useState([]);

  const [showAttachmentModal, setShowAttachmentModal] = useState(false);
  const [modalAttachment, setModalAttachment] = useState(null);
  const [selectedCustomerIndex, setSelectedCustomerIndex] = useState(-1);
  const [showCustomerForm, setShowCustomerForm] = useState(false);
  const [customerFormName, setCustomerFormName] = useState('');
  const [showCustomerAddOptions, setShowCustomerAddOptions] = useState(false);
  const [showOverpayModal, setShowOverpayModal] = useState(false);
  const [overpayAmount, setOverpayAmount] = useState(0);
  const [pendingOverpayAction, setPendingOverpayAction] = useState(null);

  const [showSearchModal, setShowSearchModal] = useState(false);

  const navigate = useNavigate();
  const [showPrintSettings, setShowPrintSettings] = useState(false);
  const [printSettings, setPrintSettings] = useState(null);

  const [previewHtml, setPreviewHtml] = useState('');
  const [showHistoryPopup, setShowHistoryPopup] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [historyRowIndex, setHistoryRowIndex] = useState(null);
  const [activeQuotationId, setActiveQuotationId] = useState('');
  const [activeQuotationNo, setActiveQuotationNo] = useState('');
  const [showQuotationDrawer, setShowQuotationDrawer] = useState(false);
  const [quotations, setQuotations] = useState([]);
  const [quotationsLoading, setQuotationsLoading] = useState(false);
  const [quotationSaving, setQuotationSaving] = useState(false);
  const [deletingQuotationId, setDeletingQuotationId] = useState('');

  const [historyAutoMode, setHistoryAutoMode] = useState(
    localStorage.getItem('mobileHistoryMode') === 'on'
  );

  const loadPrintSettings = async () => {
    try {
      const data = await getPrintSettings();
      if (!data.sales.layout.columnSizes) {
        data.sales.layout.columnSizes = {};
      }
      setPrintSettings(data);

      setFooterText(data?.sales?.header?.footerMessage || '');
    } catch (err) {
      console.error('Failed to load print settings');
    } finally {
    }
  };

  const handleResetSettings = async () => {
    const confirmReset = window.confirm(t('print.resetConfirm'));

    if (!confirmReset) return;

    try {
      const resetData = await resetPrintSettings('sales');

      setPrintSettings((prev) => ({
        ...prev,
        sales: resetData,
      }));

      alert(t('print.resetSuccess'));

      generateLivePreview();
    } catch (err) {
      alert(t('print.resetFailed'));
    }
  };

  // 🔁 Invoice Navigation (Next / Previous)
  const handleInvoiceNavigation = async (direction) => {
    try {
      if (!billNo || billNo === 'Auto') return;

      const data = await navigateInvoice(billNo, direction, token);

      if (!data?._id) return;

      navigate(`/create-sale?invoiceId=${data._id}`);
    } catch (err) {
      console.log('No more invoices');
    }
  };

  const handleDeleteInvoice = async () => {
    if (local) return;
    if (!editingInvoiceFromAPI?._id || deleteLoading || deleteInFlightRef.current) return;

    const confirmed = window.confirm(`Are you sure you want to delete invoice #${billNo}?`);

    if (!confirmed) return;

    try {
      deleteInFlightRef.current = true;
      setDeleteLoading(true);
      await deleteInvoice(editingInvoiceFromAPI._id, token);

      sessionStorage.removeItem(`sale_edit_preview_draft_${editingInvoiceFromAPI._id}`);

      if (!editingInvoiceFromAPI.isOpening) {
        invalidateInvoiceFormOptionsSections(['products']);

        try {
          await fetchInvoiceFormOptions();
        } catch (error) {
          console.error('Product stock refresh failed:', error);
        }
      }

      alert('Invoice deleted successfully');

      onHistoryReset && onHistoryReset();

      navigate('/sales-invoices');
    } catch (err) {
      console.error('Invoice delete failed:', err?.response?.data || err.message);

      alert(
        err?.response?.data?.message ||
          err?.response?.data?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to delete invoice'
      );
    } finally {
      deleteInFlightRef.current = false;
      setDeleteLoading(false);
    }
  };

  const blankRow = () => ({
    itemNo: '',
    search: '',
    productId: '',
    name: '',
    description: '',
    uom: '',
    cost: 0,
    quantity: '',
    rate: '',
    amount: 0,
  });

  const [items, setItems] = useState(Array.from({ length: 20 }, () => blankRow()));

  useEffect(() => {
    const handler = (e) => {
      const newProduct = e.detail;
      const rowIndex = Number(localStorage.getItem('lastCreatedProductRow'));

      if (newProduct?._id) {
        invalidateInvoiceFormOptionsSections(['products']);

        setProducts((previousProducts) => {
          const existingIndex = previousProducts.findIndex(
            (product) => String(product?._id) === String(newProduct._id)
          );

          if (existingIndex === -1) {
            return [...previousProducts, newProduct];
          }

          const updatedProducts = [...previousProducts];

          updatedProducts[existingIndex] = {
            ...updatedProducts[existingIndex],
            ...newProduct,
          };

          return updatedProducts;
        });
      }

      if (!newProduct || rowIndex < 0) return;

      const applyUpdate = () => {
        setItems((prevItems) => {
          const updated = [...prevItems];

          const price = newProduct.salePrice || 0;

          updated[rowIndex] = {
            ...updated[rowIndex],
            search: newProduct.name,
            name: newProduct.name,
            productId: newProduct._id,
            rate: price,
            quantity: 1,
            amount: price,
          };

          return updated;
        });

        // ✅ focus Qty after UI render
        setTimeout(() => {
          const rows = document.querySelectorAll('tbody tr');
          const currentRow = rows[rowIndex];

          if (!currentRow) return;

          const qtyInput = currentRow.querySelector('input[type="number"]');

          if (qtyInput) {
            qtyInput.focus();
            qtyInput.select();
          }
        }, 100);
      };

      setTimeout(() => {
        applyUpdate();
      }, 150);
    };

    window.addEventListener('product-created', handler);

    return () => {
      window.removeEventListener('product-created', handler);
    };
  }, []);

  const [discountPercent, setDiscountPercent] = useState(0);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);

  const [paymentType, setPaymentType] = useState('credit');
  const [selectedAccountId, setSelectedAccountId] = useState('');

  const [accounts, setAccounts] = useState([]);
  const [, setCustomerLedger] = useState([]);
  const [customerBalance, setCustomerBalance] = useState(0);
  const [openingBalanceAmount, setOpeningBalanceAmount] = useState(0);

  const applyQuotationToForm = useCallback(
    (quotation) => {
      const quotationItems = Array.isArray(quotation?.items) ? quotation.items : [];
      const mappedItems = quotationItems.map((item, index) => ({
        itemNo: index + 1,
        search: item.name || '',
        productId: item.productId?._id || item.productId || '',
        name: item.name || '',
        description: item.description || '',
        uom: item.uom || '',
        cost: 0,
        quantity: Number(item.quantity || 0),
        rate: Number(item.price || 0),
        amount: Number(item.total || 0),
      }));

      setActiveQuotationId(quotation._id || '');
      setActiveQuotationNo(quotation.quotationNo || '');
      setBillBookNo('');
      setBookEdited(false);
      setCustomerName(quotation.customerName || '');
      setCustomerPhone(quotation.customerPhone || '');
      setSelectedCustomerType(quotation.customerType === 'party' ? 'party' : 'customer');
      setSelectedCustomerId(quotation.partyId || quotation.customerId || '');
      setInvoiceDate(getBusinessDateInputValue(quotation.quotationDate) || '');
      setInvoiceTime(quotation.quotationTime?.slice(0, 5) || '');
      setBy(quotation.by || '');
      setItems([
        ...mappedItems,
        ...Array.from({ length: Math.max(0, 20 - mappedItems.length) }, () => blankRow()),
      ]);
      setDiscountPercent(Number(quotation.discountPercent || 0));
      setDiscountAmount(Number(quotation.discountAmount || 0));
      setPaidAmount(0);
      setPaymentType('credit');
      setSelectedAccountId('');
      setAttachments([]);
      setExistingAttachments([]);
      setCustomerLedger([]);
      setCustomerBalance(0);

      if (quotation.customerId || quotation.partyId) {
        onCustomerChange?.(quotation.partyId || quotation.customerId);
      }
    },
    [onCustomerChange]
  );

  const loadQuotations = useCallback(
    async (search = '') => {
      if (!token || !canViewSales) return;
      try {
        setQuotationsLoading(true);
        const data = await getQuotations(token, { search, limit: 200 });
        setQuotations(Array.isArray(data?.quotations) ? data.quotations : []);
      } catch (error) {
        console.error('Quotation list load failed:', error?.response?.data || error.message);
        alert(error?.response?.data?.message || t('quotation.loadFailed'));
      } finally {
        setQuotationsLoading(false);
      }
    },
    [token, canViewSales]
  );

  useEffect(() => {
    if (paidAmount > 0 && paymentType === 'credit') {
      setPaymentType('cash');
    }

    if (moneyNumber(paidAmount) === 0) {
      setPaymentType('credit');
      setSelectedAccountId('');
    }
  }, [paidAmount, paymentType]);

  useEffect(() => {
    setTimeout(() => {
      customerInputRef.current?.focus();
    }, 0);
  }, []);

  useEffect(() => {
    const handler = () => {
      const mode = localStorage.getItem('mobileHistoryMode');

      if (mode === 'on' && window.innerWidth < 768) {
        setShowHistoryPopup(true);
      }
    };

    window.addEventListener('show-history', handler);
    const toggleHandler = () => {
      setHistoryAutoMode((prev) => {
        const newMode = !prev;

        if (newMode) {
          localStorage.setItem('mobileHistoryMode', 'on');
        } else {
          localStorage.setItem('mobileHistoryMode', 'off');
          setShowHistoryPopup(false);
        }

        return newMode;
      });
    };

    window.addEventListener('toggle-history-mode', toggleHandler);

    return () => {
      window.removeEventListener('show-history', handler);
      window.removeEventListener('toggle-history-mode', toggleHandler);
    };
  }, [historyAutoMode]);

  useEffect(() => {
    if (paidAmount > 0 && paymentType === 'cash' && accounts.length > 0) {
      const handCash = accounts.find((a) => a.category === 'cash');
      if (handCash) {
        if (!local || !selectedAccountId) setSelectedAccountId(handCash._id);
      }
    }
  }, [paidAmount, paymentType, accounts, local, selectedAccountId]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const invoiceIdFromURL = params.get('invoiceId');

    let cancelled = false;

    const loadInvoice = async () => {
      // 🆕 NEW INVOICE
      if (!invoiceIdFromURL) {
        setEditLoading(false);
        setEditingInvoiceFromAPI(null);

        if (!location.state?.preserveQuotationDraft) {
          setInvoiceDate(getBusinessDateInputValue());
          setInvoiceTime(getBusinessTimeInputValue());
        }

        if (local) {
          const expected = await localNextNumber('sale.create').catch(() => '');
          if (!cancelled) setLocalBill(expected);
          return;
        }
        try {
          const lastBillNo = await getLastInvoiceNo(token);

          if (cancelled) return;

          const nextBill = parseInt(lastBillNo || 1000, 10) + 1;
          setBillNo(nextBill.toString());
        } catch (err) {
          if (cancelled) return;

          console.error('❌ Failed to fetch last bill number:', err);
          setBillNo('Auto');
        }

        return;
      }

      // ✏️ EDIT MODE
      if (!canEditSales) {
        alert('You do not have permission to edit sales invoices');
        navigate('/sales-invoices');
        return;
      }

      try {
        setEditLoading(true);
        setEditingInvoiceFromAPI(null);

        const data = await getInvoiceById(invoiceIdFromURL, token);

        if (cancelled) return;

        setEditingInvoiceFromAPI(data);
      } catch (err) {
        if (cancelled) return;

        console.error('❌ Error loading invoice for editing:', err?.response?.data || err.message);

        alert(err?.response?.data?.message || t('alerts.loadInvoiceFailed'));
      } finally {
        if (!cancelled) {
          setEditLoading(false);
        }
      }
    };

    if (token) {
      loadInvoice();
    }

    return () => {
      cancelled = true;
    };
  }, [location.search, location.state, token, canEditSales, navigate, local]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const quotationId = params.get('quotationId');

    if (!quotationId || params.get('invoiceId') || !token) return;

    let cancelled = false;

    const loadQuotation = async () => {
      try {
        setEditLoading(true);
        const quotation = await getQuotationById(quotationId, token);
        if (!cancelled) applyQuotationToForm(quotation);
      } catch (error) {
        if (cancelled) return;
        console.error('Quotation load failed:', error?.response?.data || error.message);
        alert(error?.response?.data?.message || t('quotation.loadFailed'));
        navigate('/create-sale', { replace: true });
      } finally {
        if (!cancelled) setEditLoading(false);
      }
    };

    loadQuotation();

    return () => {
      cancelled = true;
    };
  }, [location.search, token, navigate, applyQuotationToForm]);

  useEffect(() => {
    if (!editingInvoiceFromAPI) return;

    const draftKey = `sale_edit_preview_draft_${editingInvoiceFromAPI._id}`;
    const savedDraft = sessionStorage.getItem(draftKey);

    // ✅ Preview سے واپس آئے ہیں تو عارضی تبدیلیاں بحال کریں
    if (savedDraft) {
      try {
        const draft = JSON.parse(savedDraft);

        setBillBookNo(draft.billBookNo ?? editingInvoiceFromAPI.billBookNo ?? '');
        setBookEdited(Boolean(draft.bookEdited));
        setBillNo(draft.billNo || editingInvoiceFromAPI.billNo);
        setInvoiceDate(draft.invoiceDate || '');
        setInvoiceTime(draft.invoiceTime || '');
        setCustomerName(draft.customerName || '');
        setCustomerPhone(draft.customerPhone || '');
        setBy(draft.by || '');

        setDiscountPercent(Number(draft.discountPercent || 0));
        setDiscountAmount(Number(draft.discountAmount || 0));
        setPaidAmount(Number(draft.paidAmount || 0));

        setPaymentType(draft.paymentType || 'credit');
        setSelectedAccountId(draft.selectedAccountId || '');

        setSelectedCustomerId(draft.selectedCustomerId || '');
        setSelectedCustomerType(draft.selectedCustomerType || 'customer');

        setOpeningBalanceAmount(Number(draft.openingBalanceAmount || 0));

        if (Array.isArray(draft.items)) {
          setItems(draft.items);
        }
      } catch (err) {
        console.error('Edit preview draft restore failed:', err);
        sessionStorage.removeItem(draftKey);
      }
    } else {
      // ✅ عام Edit Mode میں Database والا محفوظ Data
      setBillBookNo(editingInvoiceFromAPI.billBookNo || '');
      setBookEdited(false);
      setBillNo(editingInvoiceFromAPI.billNo);
      setInvoiceDate(getBusinessDateInputValue(editingInvoiceFromAPI.invoiceDate) || '');
      setInvoiceTime(editingInvoiceFromAPI.invoiceTime?.slice(0, 5) || '');
      setCustomerName(editingInvoiceFromAPI.customerName);
      setCustomerPhone(editingInvoiceFromAPI.customerPhone);
      setBy(editingInvoiceFromAPI.by || '');
      setPaidAmount(editingInvoiceFromAPI.paidAmount || 0);

      setDiscountAmount(editingInvoiceFromAPI.discountAmount || 0);
      setDiscountPercent(0);

      setPaymentType(editingInvoiceFromAPI.paymentType || 'credit');
      setSelectedAccountId(editingInvoiceFromAPI.accountId || '');

      if (editingInvoiceFromAPI.partyId) {
        setSelectedCustomerType('party');
        setSelectedCustomerId(editingInvoiceFromAPI.partyId);
      } else {
        setSelectedCustomerType('customer');
        setSelectedCustomerId(editingInvoiceFromAPI.customerId || '');
      }

      if (editingInvoiceFromAPI.isOpening) {
        setOpeningBalanceAmount(editingInvoiceFromAPI.totalAmount || 0);
      }
    }

    setExistingAttachments(
      (editingInvoiceFromAPI.attachments || []).map((att) => ({
        key: att.key,
        url: att.fullUrl || att.url || '',
        name: att.originalName || '',
        type: att.type || '',
        size: att.size || 0,
      }))
    );
  }, [editingInvoiceFromAPI]);
  useEffect(() => {
    if (!editingInvoiceFromAPI) return;

    const draftKey = `sale_edit_preview_draft_${editingInvoiceFromAPI._id}`;
    const savedDraft = sessionStorage.getItem(draftKey);

    if (savedDraft) {
      try {
        const draft = JSON.parse(savedDraft);

        if (Array.isArray(draft.items)) {
          setItems(draft.items);
          return;
        }
      } catch (err) {
        console.error('Edit preview items restore failed:', err);
        sessionStorage.removeItem(draftKey);
      }
    }

    const invoiceItems = Array.isArray(editingInvoiceFromAPI.items)
      ? editingInvoiceFromAPI.items
      : [];

    const enrichedItems = invoiceItems.map((item, i) => {
      const populatedProduct =
        item.productId && typeof item.productId === 'object' ? item.productId : null;

      const productId = populatedProduct?._id || item.productId || '';

      return {
        itemNo: i + 1,

        productId,

        search: populatedProduct?.name || item.name || '',

        name: populatedProduct?.name || item.name || '',

        description: populatedProduct?.description || item.description || '',

        uom: populatedProduct?.uom || populatedProduct?.unit || item.uom || '',

        cost: Number(item.costPrice ?? populatedProduct?.unitCost ?? 0),

        quantity: Number(item.quantity || 1),
        rate: Number(item.price || 0),

        amount: Number(item.total || Number(item.quantity || 0) * Number(item.price || 0)),
      };
    });

    setItems([
      ...enrichedItems,
      ...Array.from(
        {
          length: Math.max(0, 20 - enrichedItems.length),
        },
        () => blankRow()
      ),
    ]);
  }, [editingInvoiceFromAPI]);
  useEffect(() => {
    if (!token) return;

    let cancelled = false;

    const applyOptions = (data) => {
      if (!data || cancelled) return;

      setCustomers(Array.isArray(data.customers) ? data.customers : []);
      setParties(Array.isArray(data.parties) ? data.parties : []);
      setProducts(Array.isArray(data.products) ? data.products : []);
      setAccounts(Array.isArray(data.paymentAccounts) ? data.paymentAccounts : []);
    };

    const cachedOptions = local ? null : getCachedInvoiceFormOptions();

    if (cachedOptions) {
      applyOptions(cachedOptions);
    }

    const loadFormOptions = async () => {
      try {
        const data = await (local ? localInvoiceOptions() : fetchInvoiceFormOptions());

        applyOptions(data);
      } catch (error) {
        console.error('Invoice form options load failed:', error);
      }
    };

    loadFormOptions();

    return () => {
      cancelled = true;
    };
  }, [token, local]);
  useEffect(() => {
    if (!customerName || customers.length === 0) return;

    const matchedCustomer = customers.find((c) => c.name === customerName);

    if (matchedCustomer) {
      onCustomerChange && onCustomerChange(matchedCustomer._id);
    }
  }, [customerName, customers, onCustomerChange]);

  const filterCustomers = (value) => {
    const query = value.toLowerCase();

    const customerList = customers
      .filter((c) => c.name?.toLowerCase().includes(query) || c.phone?.includes(query))
      .map((c) => ({
        ...c,
        selectType: 'customer',
        badge: 'Customer',
      }));

    const partyList = parties
      .filter((p) => p.name?.toLowerCase().includes(query) || p.phone?.includes(query))
      .map((p) => ({
        ...p,
        selectType: 'party',
        badge: 'Party',
      }));

    return [...customerList, ...partyList];
  };

  const debounceTimer = useRef(null);

  useEffect(() => {
    if (!selectedCustomerId) {
      setCustomerLedger([]);
      setCustomerBalance(0);
      return;
    }

    let cancelled = false;

    const loadCustomerBalance = async () => {
      try {
        let balance = 0;

        if (local) {
          const current = (selectedCustomerType === 'party' ? parties : customers).find(({ _id }) => _id === selectedCustomerId);
          if (!cancelled) setCustomerBalance(current?.balance ?? null);
          return;
        }
        if (selectedCustomerType === 'party') {
          const res = await getPartyBalance(selectedCustomerId);

          balance = Number(res?.balance || 0);
        } else {
          const selectedCustomer = customers.find(
            (customer) => String(customer?._id) === String(selectedCustomerId)
          );

          const accountId = selectedCustomer?.account?._id || selectedCustomer?.account;

          if (!accountId) {
            if (!cancelled) {
              setCustomerLedger([]);
              setCustomerBalance(0);
            }

            return;
          }

          const res = await getCustomerBalance(accountId);

          balance = Number(res?.balance || 0);
        }

        if (cancelled) return;

        setCustomerLedger([]);
        setCustomerBalance(Number.isFinite(balance) ? balance : 0);
      } catch (err) {
        if (cancelled) return;

        console.error('Customer balance load failed:', err);

        setCustomerLedger([]);
        setCustomerBalance(0);
      }
    };

    loadCustomerBalance();

    return () => {
      cancelled = true;
    };
  }, [selectedCustomerId, selectedCustomerType, customers, parties, local]);
  const handleCustomerInput = (e) => {
    const value = e.target.value;
    setCustomerName(value);

    clearTimeout(debounceTimer.current);

    debounceTimer.current = setTimeout(() => {
      if (value.trim() === '') {
        setCustomerSuggestions([]);
        setSelectedCustomerIndex(-1);
        setShowCustomerAddOptions(false);

        setCustomerPhone('');
        setSelectedCustomerId('');
        setSelectedCustomerType('customer');
        setCustomerLedger([]);
        setCustomerBalance(0);

        onCustomerChange && onCustomerChange('');
      } else {
        const filtered = filterCustomers(value);

        setCustomerSuggestions(filtered);
        setSelectedCustomerIndex(-1);

        if (customers.length > 0 && filtered.length === 0) {
          setShowCustomerAddOptions(true);
        } else {
          setShowCustomerAddOptions(false);
        }
      }
    }, 300);
  };
  const handleCustomerKeyDown = (e) => {
    if (customerSuggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedCustomerIndex((prev) => (prev < customerSuggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedCustomerIndex((prev) => (prev > 0 ? prev - 1 : customerSuggestions.length - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const selected = customerSuggestions[selectedCustomerIndex];
      if (selected) {
        handleCustomerSelect(selected.name, selected.phone, selected._id, selected.selectType);

        setTimeout(() => {
          document.getElementById('customer-phone')?.focus();
        }, 0);
      }
    }
  };

  const handleCustomerSelect = (name, phone, id, type = 'customer') => {
    setCustomerName(name);
    setCustomerPhone(phone || '');

    setSelectedCustomerId(id);
    setSelectedCustomerType(type);

    onCustomerChange && onCustomerChange(id);

    setCustomerSuggestions([]);
    setSelectedCustomerIndex(-1);
    setShowCustomerAddOptions(false);
  };

  const quickAddCustomer = async (name) => {
    if (local) return;
    if (!canCreateCustomer) {
      alert('You do not have permission to create customers');
      return;
    }

    try {
      const res = await fetch(`${API}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name }),
      });

      const data = await res.json();

      if (!res.ok) {
        alert(data.message || t('alerts.customerAddFailed'));
        return;
      }

      invalidateInvoiceFormOptionsSections(['customers']);

      setCustomers((previousCustomers) => {
        if (!data?._id) return previousCustomers;

        const exists = previousCustomers.some(
          (customer) => String(customer?._id) === String(data._id)
        );

        return exists ? previousCustomers : [...previousCustomers, data];
      });

      setCustomerName(data.name || name);
      setCustomerPhone(data.phone || '');

      setSelectedCustomerId(data._id || '');
      setSelectedCustomerType('customer');

      onCustomerChange && onCustomerChange(data._id || '');

      setCustomerSuggestions([]);
      setSelectedCustomerIndex(-1);
      setShowCustomerAddOptions(false);

      setTimeout(() => {
        const firstItemInput = document.querySelector('input[placeholder="Search Item..."]');

        firstItemInput?.focus();
      }, 0);
    } catch (err) {
      console.error(err);
      alert(t('alerts.quickAddFailed'));
    }
  };

  // 📝 Full Form open
  const openCustomerForm = (name) => {
    if (!canCreateCustomer) {
      alert('You do not have permission to create customers');
      return;
    }

    setCustomerFormName(name);
    setShowCustomerAddOptions(false);
    setCustomerSuggestions([]);
    setShowCustomerForm(true);
  };

  const handleInvoiceProductChange = (productId, rowIndex) => {
    setHistoryRowIndex(rowIndex);

    if (onProductChange) {
      onProductChange(productId);
    }
  };

  const handleQtyRateChange = (index, field, value) => {
    const updated = [...items];
    updated[index][field] = Number(value);
    updated[index].amount = updated[index].quantity * updated[index].rate;
    setItems(updated);
  };

  const clearOnFocus = (e) => {
    if (e.target.value === '0') e.target.select();
  };

  const focusDiscountPercent = () => {
    setTimeout(() => {
      discountPercentRef.current?.focus();
    }, 0);
  };

  useEffect(() => {
    if (loadingHistory) return;

    if (historyRowIndex === null) return;

    if (!Array.isArray(salesHistory) || salesHistory.length === 0) {
      return;
    }

    const sortedHistory = [...salesHistory].sort((a, b) => {
      const dateA = new Date(a.invoiceDate || a.createdAt || 0).getTime();
      const dateB = new Date(b.invoiceDate || b.createdAt || 0).getTime();

      return dateB - dateA;
    });

    const latestHistory = sortedHistory[0];
    const latestRate = Number(latestHistory?.rate || latestHistory?.price || 0);

    if (latestRate <= 0) return;

    setItems((previousItems) => {
      const updatedItems = [...previousItems];
      const selectedRow = updatedItems[historyRowIndex];

      if (!selectedRow) return previousItems;

      const quantity = Number(selectedRow.quantity) || 1;

      updatedItems[historyRowIndex] = {
        ...selectedRow,

        rate: latestRate,
        amount: quantity * latestRate,
      };

      return updatedItems;
    });
  }, [salesHistory, loadingHistory, historyRowIndex]);

  const toggleEditable = (e, setter) => {
    const current = e.target.innerText;
    const newValue = prompt(t('common.renameField'), current);
    if (newValue !== null) setter(newValue);
  };

  const isOpeningInvoice = editingInvoiceFromAPI?.isOpening === true;

  const totalAmount = isOpeningInvoice
    ? Number(openingBalanceAmount || 0)
    : items
        .filter((item) => item.productId)
        .reduce((sum, item) => sum + Number(item.amount || 0), 0);

  const generateLivePreview = useCallback(async () => {
    try {
      if (!printSettings?.sales) return;

      const response = await fetch(`${API}/api/print/preview-settings-html`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: 'sales',
          settings: printSettings.sales,
          lang: localStorage.getItem('lang') || 'en',
        }),
      });

      const html = await response.text();
      setPreviewHtml(html);
    } catch (err) {
      console.error('Preview fetch failed', err);
    }
  }, [printSettings, token]);

  useEffect(() => {
    if (showPrintSettings && printSettings?.sales) {
      generateLivePreview();
    }
  }, [printSettings, showPrintSettings, generateLivePreview]);
  const finalDiscount =
    discountPercent > 0
      ? roundMoney((totalAmount * discountPercent) / 100)
      : moneyNumber(discountAmount);
  const grandTotal = isOpeningInvoice
    ? moneyNumber(openingBalanceAmount)
    : roundMoney(totalAmount - finalDiscount);
  const numericPaidAmount = moneyNumber(paidAmount);

  const handleFileChange = (e) => {
    const selectedFiles = Array.from(e.target.files || []);

    const totalFiles = existingAttachments.length + selectedFiles.length;

    if (totalFiles > 3) {
      alert('Maximum 3 attachments allowed');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setAttachments(selectedFiles);
  };
  const isEditMode = new URLSearchParams(location.search).has('invoiceId');
  const saleEditDirty = useRef(false);
  const savedSaleId = editingInvoiceFromAPI?._id;
  useEffect(() => {
    saleEditDirty.current = Boolean(savedSaleId && sessionStorage.getItem(`sale_edit_preview_draft_${savedSaleId}`));
  }, [savedSaleId]);
  const canStartRefund = canRefundSale && isEditMode && !isOpeningInvoice && !activeQuotationId && !correctionDraft &&
    new URLSearchParams(location.search).get('invoiceId') === savedSaleId &&
    !new URLSearchParams(location.search).has('quotationId') && eligibleSale(editingInvoiceFromAPI);


  const showBook = !local && bookAccess?.value && !isOpeningInvoice && !correctionDraft;
  const duplicateBook = showBook && billBookNo.trim() && salesHistory.some(row =>
    row.billBookNo === billBookNo.trim() && String(row._id) !== String(editingInvoiceFromAPI?._id));
  const formState = {
    ...(billBookNo || bookEdited ? { billBookNo, bookEdited } : {}),
    billNo,
    customerName,
    customerPhone,
    selectedCustomerId,
    selectedCustomerType,
    invoiceDate,
    invoiceTime,
    items,
    discountPercent,
    discountAmount,
    paidAmount,
    paymentType,
    selectedAccountId,
    by,
  };

  const restoreSaleDraft = useCallback((valueOrUpdater) => {
    const defaultState = {
      billNo: 'Auto',
      customerName: '',
      customerPhone: '',
      selectedCustomerId: '',
      selectedCustomerType: 'customer',
      invoiceDate: getBusinessDateInputValue(),
      invoiceTime: getBusinessTimeInputValue(),
      items: [],
      discountPercent: 0,
      discountAmount: 0,
      paidAmount: 0,
      paymentType: 'credit',
      selectedAccountId: '',
      by: '',
    };

    const data =
      typeof valueOrUpdater === 'function' ? valueOrUpdater(defaultState) : valueOrUpdater;

    if (!data || typeof data !== 'object') return;

    setBillBookNo(data.billBookNo || '');
    setBookEdited(Boolean(data.bookEdited));
    setBillNo(data.billNo || 'Auto');
    setCustomerName(data.customerName || '');
    setCustomerPhone(data.customerPhone || '');

    setSelectedCustomerId(data.selectedCustomerId || '');
    setSelectedCustomerType(data.selectedCustomerType || 'customer');

    const safeDate =
      data.invoiceDate && !Number.isNaN(new Date(data.invoiceDate).getTime())
        ? data.invoiceDate
        : getBusinessDateInputValue();

    setInvoiceDate(safeDate);
    setInvoiceTime(data.invoiceTime || getBusinessTimeInputValue());

    const restoredItems = Array.isArray(data.items)
      ? data.items.map((item) => (item?.productId ? item : blankRow()))
      : [];

    setItems([
      ...restoredItems.slice(0, 20),
      ...Array.from({ length: Math.max(0, 20 - restoredItems.length) }, () => blankRow()),
    ]);

    setDiscountPercent(Number(data.discountPercent || 0));
    setDiscountAmount(Number(data.discountAmount || 0));
    setPaidAmount(Number(data.paidAmount || 0));

    setPaymentType(data.paymentType || 'credit');
    setSelectedAccountId(data.selectedAccountId || '');

    setBy(data.by || '');
  }, []);

  const shouldSaveDraft = useCallback((draft) => {
    if (!draft) return false;

    const hasCustomer = Boolean(draft.customerName?.trim()) || Boolean(draft.selectedCustomerId);

    const hasItems =
      Array.isArray(draft.items) &&
      draft.items.some(
        (item) =>
          item?.productId ||
          item?.name?.trim() ||
          item?.search?.trim() ||
          Number(item?.quantity || 0) > 0 ||
          Number(item?.rate || 0) > 0
      );

    const hasOtherData =
      Boolean(draft.by?.trim()) ||
      Number(draft.discountPercent || 0) > 0 ||
      Number(draft.discountAmount || 0) > 0 ||
      Number(draft.paidAmount || 0) > 0;

    return hasCustomer || hasItems || hasOtherData || Boolean(draft.billBookNo?.trim());
  }, []);

  const { clear } = useFormPersist(
    isEditMode ? null : 'sale_invoice_draft',
    formState,
    restoreSaleDraft,
    {
      expiryHours: 24,
      delay: 500,
      shouldSave: shouldSaveDraft,
    }
  );

  const handleSaveQuotation = async () => {
    const canSave = activeQuotationId ? canEditSales : canCreateSales;
    if (!canSave) {
      alert(t('quotation.permissionDenied'));
      return;
    }
    if (quotationSaving) return;
    if (!customerName.trim()) {
      alert(t('alerts.customerRequired'));
      return;
    }
    if (!invoiceDate || Number.isNaN(new Date(invoiceDate).getTime())) {
      alert(t('quotation.invalidDate'));
      return;
    }

    const quotationItems = items
      .filter((item) => item.productId && Number(item.quantity) > 0 && Number(item.rate) > 0)
      .map((item) => ({
        productId: item.productId,
        quantity: Number(item.quantity),
        price: Number(item.rate),
      }));

    if (quotationItems.length === 0) {
      alert(t('quotation.itemsRequired'));
      return;
    }

    const payload = {
      quotationDate: invoiceDate,
      quotationTime: invoiceTime,
      customerName,
      customerPhone,
      customerType: selectedCustomerType,
      customerId: selectedCustomerType === 'customer' ? selectedCustomerId : null,
      partyId: selectedCustomerType === 'party' ? selectedCustomerId : null,
      items: quotationItems,
      discountPercent: Number(discountPercent || 0),
      discountAmount: Number(finalDiscount || 0),
      by,
      lang: localStorage.getItem('lang') || 'en',
    };

    try {
      setQuotationSaving(true);
      const saved = activeQuotationId
        ? await updateQuotation(activeQuotationId, payload, token)
        : await createQuotation(payload, token);

      setActiveQuotationId(saved._id);
      setActiveQuotationNo(saved.quotationNo);
      await loadQuotations();
      if (canPrintSales) {
        navigate(`/print/quotation/${saved._id}`, {
          state: {
            quotationNo: saved.quotationNo,
            returnTo: `/create-sale?quotationId=${saved._id}`,
          },
        });
      } else {
        navigate(`/create-sale?quotationId=${saved._id}`, { replace: true });
      }
    } catch (error) {
      console.error('Quotation save failed:', error?.response?.data || error.message);
      alert(error?.response?.data?.message || t('quotation.saveFailed'));
    } finally {
      setQuotationSaving(false);
    }
  };

  const handleOpenQuotation = async (quotationId) => {
    try {
      setQuotationsLoading(true);
      const quotation = await getQuotationById(quotationId, token);
      applyQuotationToForm(quotation);
      setShowQuotationDrawer(false);
      navigate(`/create-sale?quotationId=${quotationId}`, { replace: true });
    } catch (error) {
      console.error('Quotation load failed:', error?.response?.data || error.message);
      alert(error?.response?.data?.message || t('quotation.loadFailed'));
    } finally {
      setQuotationsLoading(false);
    }
  };

  const handleDeleteQuotation = async (quotation) => {
    if (local) return;
    const confirmed = window.confirm(
      t('quotation.deleteConfirm').replace('{number}', quotation.quotationNo || '')
    );
    if (!confirmed || deletingQuotationId) return;

    try {
      setDeletingQuotationId(quotation._id);
      await deleteQuotation(quotation._id, token);
      setQuotations((current) => current.filter((item) => item._id !== quotation._id));
      if (activeQuotationId === quotation._id) {
        setActiveQuotationId('');
        setActiveQuotationNo('');
        navigate('/create-sale', {
          replace: true,
          state: { preserveQuotationDraft: true },
        });
      }
    } catch (error) {
      console.error('Quotation delete failed:', error?.response?.data || error.message);
      alert(error?.response?.data?.message || t('quotation.deleteFailed'));
    } finally {
      setDeletingQuotationId('');
    }
  };

  const handleClear = async () => {
    if (editingInvoiceFromAPI?._id) {
      try {
        sessionStorage.removeItem(`sale_edit_preview_draft_${editingInvoiceFromAPI._id}`);

        const freshInvoice = await getInvoiceById(editingInvoiceFromAPI._id, token);

        setItems(Array.from({ length: 20 }, () => blankRow()));

        setTimeout(() => {
          setEditingInvoiceFromAPI(freshInvoice);
        }, 0);

        setAttachments([]);
        setModalAttachment(null);
        setShowAttachmentModal(false);

        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }

        return;
      } catch (err) {
        console.error('Failed to restore invoice:', err);
        alert('Invoice restore failed');
        return;
      }
    }

    clear();

    setActiveQuotationId('');
    setActiveQuotationNo('');
    if (new URLSearchParams(location.search).has('quotationId')) {
      navigate('/create-sale', { replace: true });
    }

    setBillBookNo('');
    setBookEdited(false);
    setBillNo('Auto');
    void refreshLocalBill();

    setCustomerName('');
    setCustomerPhone('');
    setSelectedCustomerId('');
    setSelectedCustomerType('customer');

    setCustomerSuggestions([]);
    setSelectedCustomerIndex(-1);
    setShowCustomerAddOptions(false);

    setCustomerLedger([]);
    setCustomerBalance(0);

    setItems(Array.from({ length: 20 }, () => blankRow()));

    setDiscountPercent(0);
    setDiscountAmount(0);
    setPaidAmount(0);

    setPaymentType('credit');
    setSelectedAccountId('');

    setBy('');

    setInvoiceDate(getBusinessDateInputValue());
    setInvoiceTime(getBusinessTimeInputValue());

    setAttachments([]);
    setExistingAttachments([]);

    setShowAttachmentModal(false);
    setModalAttachment(null);

    setHistoryRowIndex(null);

    onHistoryReset && onHistoryReset();

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setTimeout(() => {
      customerInputRef.current?.focus();
    }, 0);
  };

  useEffect(() => {
    if (!correctionDraft) return;
    const { payload, businessDate, options } = correctionDraft;
    const records = options.customers;
    // The saved counterparty may be a customer or a Trading Party; keep its original type.
    const party = (options.parties || []).find(({ _id }) => _id === payload.partyId);
    const selected = party || records.find(({ _id }) => _id === payload.partyId);
    setCustomers(records);
    setParties(options.parties || []);
    setAccounts(options.paymentAccounts);
    setProducts(options.products);
    setSelectedCustomerType(party ? 'party' : 'customer');
    setSelectedCustomerId(payload.partyId);
    setCustomerName(selected?.name || '');
    setCustomerPhone(selected?.phone || '');
    setInvoiceDate(businessDate);

    setDiscountAmount(payload.discountAmount || 0);
    setDiscountPercent(payload.discountPercent || 0);
    setPaidAmount(payload.paidAmount || 0);
    setPaymentType(payload.paymentType || 'credit');
    setSelectedAccountId(payload.paymentAccountId || '');
    setItems(payload.items.map((line, index) => {
      const product = options.products.find(({ _id }) => _id === line.productId);
      return { ...line, itemNo: index + 1, name: product?.name || '', search: product?.name || '',
        uom: product?.unit || '', rate: line.price, cost: product?.unitCost ?? 0, amount: line.price * line.quantity };
    }));
  }, [correctionDraft]);

  const refreshLocalBill = async () => {
    if (!local) return;
    setLocalBill(await localNextNumber('sale.create').catch(() => ''));
  };

  const saveBlobAs = (blob, fileName) => {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  };

  // PDF of the invoice that was just saved offline, rendered locally from the saved document. If rendering fails the saved
  // document opens in the print page, where PDF can be retried without saving again.
  const downloadLocalPdf = async (savedId, number) => {
    try {
      const bytes = await tradingLocal('render', savedId, getCurrentLanguage(), 'pdf');
      saveBlobAs(new Blob([bytes], { type: 'application/pdf' }), `Invoice-${number}.pdf`);
    } catch (error) {
      alert(t('alerts.pdfFailed'));
      await localPreview.open(savedId, { autoPrint: false, returnTo: '/create-sale' });
    }
  };

  // PDF of the invoice that was just saved online: its authoritative id and number come from the save result. If the PDF
  // cannot be produced the saved invoice opens in the print page, where PDF can be retried without saving again.
  const downloadSavedPdf = async (saved) => {
    if (!saved || local) return;

    if (!saved._id) {
      alert(t('alerts.invoiceSaved'));
      return;
    }

    try {
      const res = await fetch(`${API}/api/print/sale-pdf/${saved._id}?lang=${encodeURIComponent(getCurrentLanguage())}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      });
      if (!res.ok) throw new Error('PDF could not be generated');
      const blob = await res.blob();
      if (!blob.size || (blob.type && blob.type !== 'application/pdf')) throw new Error('Invalid PDF');
      saveBlobAs(blob, `Invoice-${saved.billNo || saved._id}.pdf`);
    } catch (error) {
      alert(t('alerts.pdfFailed'));
      navigate(`/print/sale/${saved._id}`, { replace: true, state: { autoPrint: false, returnTo: '/create-sale' } });
    }
  };

  // Preview, Print and PDF always show the document that was just saved: its id (and so its number) comes from the
  // save result itself, never from the form values captured before saving. Offline documents are opened by
  // handleSubmit through the same print page, so nothing remains to do for them here.
  const showSavedDocument = async (saved, mode) => {
    if (!saved || local) return;

    if (!saved._id) {
      alert(t('alerts.invoiceSaved'));
      return;
    }

    navigate(`/print/sale/${saved._id}`, {
      replace: true,
      state: { autoPrint: mode === 'print', returnTo: '/create-sale' },
    });
  };

  // Save, Preview, Print and PDF share one lock, so an invoice can never be submitted twice at the same time.
  const handleSubmit = async (e, mode = 'close', skipOverpayCheck = false) => {
    e.preventDefault();
    if (submitLock.current) return false;
    submitLock.current = true;

    try {
      return await submitInvoice(e, mode, skipOverpayCheck);
    } finally {
      submitLock.current = false;
    }
  };

  const submitInvoice = async (e, mode, skipOverpayCheck) => {

    if (editingInvoiceFromAPI && !canEditSales) {
      alert('You do not have permission to edit sales invoices');
      return;
    }

    if (!editingInvoiceFromAPI && !canCreateSales) {
      alert('You do not have permission to create sales invoices');
      return;
    }

    if (saveLoading) return;

    setSaveLoading(true);

    if (!customerName.trim()) {
      alert(t('alerts.customerRequired'));
      setSaveLoading(false);
      return;
    }

    if (!invoiceDate || isNaN(new Date(invoiceDate))) {
      alert('Invalid invoice date');
      setSaveLoading(false);
      return false;
    }

    const mappedItems = items
      .filter((item) => item.productId && Number(item.quantity) > 0 && Number(item.rate) > 0)
      .map((item) => ({
        productId: item.productId,
        quantity: Number(item.quantity),
        ...getInvoiceItemMoney(item),
      }));

    if (mappedItems.length === 0 && !isOpeningInvoice) {
      alert('Please add at least one item');
      setSaveLoading(false);
      return;
    }
    const remaining = roundMoney(grandTotal - numericPaidAmount);

    if (remaining < 0 && !skipOverpayCheck) {
      setOverpayAmount(Math.abs(remaining));
      setPendingOverpayAction(mode);
      setShowOverpayModal(true);
      setSaveLoading(false);
      return false;
    }

    if (paidAmount > 0) {
      // payment type required
      if (!paymentType) {
        alert(t('alerts.selectPaymentType'));
        setSaveLoading(false);
        return;
      }

      // credit not allowed when paid amount exists
      if (paymentType === 'credit') {
        alert(t('alerts.creditNotAllowed'));
        setSaveLoading(false);
        return;
      }

      // cash has auto account, others need manual account
      if (paymentType !== 'cash' && !selectedAccountId) {
        alert(t('alerts.selectAccount'));
        setSaveLoading(false);
        return;
      }
    }

    const formData = new FormData();

    if (showBook && bookEdited) {
      if (/[<>]/.test(billBookNo) || Array.from(billBookNo).some(char => char.charCodeAt(0) < 32) || billBookNo.trim().length > 40) {
        alert(t('book.invalid'));
        setSaveLoading(false);
        return;
      }
      formData.append('billBookNo', billBookNo.trim());
    }
    formData.append('invoiceDate', invoiceDate);
    formData.append('invoiceTime', invoiceTime);
    formData.append('customerName', customerName);
    formData.append('customerPhone', customerPhone);
    formData.append('by', by);
    if (selectedCustomerType === 'party') {
      formData.append('partyId', selectedCustomerId);
    } else {
      formData.append('customerId', selectedCustomerId);
    }
    const finalOpeningAmount = isOpeningInvoice ? Number(openingBalanceAmount || 0) : grandTotal;
    formData.append('totalAmount', moneyNumber(finalOpeningAmount));

    formData.append(
      'subTotal',
      isOpeningInvoice ? moneyNumber(openingBalanceAmount) : moneyNumber(totalAmount)
    );

    formData.append('discountPercent', discountPercent);
    formData.append('discountAmount', moneyNumber(finalDiscount));

    formData.append(
      'grandTotal',
      isOpeningInvoice ? moneyNumber(openingBalanceAmount) : moneyNumber(grandTotal)
    );
    formData.append('paidAmount', numericPaidAmount);
    formData.append('lang', localStorage.getItem('lang') || 'en');

    // ✅ FINAL paymentType decision
    const finalPaymentType = paidAmount > 0 ? paymentType : 'credit';

    formData.append('paymentType', finalPaymentType);

    // ✅ Only send accountId if paymentType demands it
    if (paidAmount > 0 && paymentType !== 'credit' && selectedAccountId) {
      formData.append('accountId', selectedAccountId);
    }

    if (editingInvoiceFromAPI) {
      formData.append(
        'keepAttachmentKeys',
        JSON.stringify(existingAttachments.map((att) => att.key))
      );
    }

    attachments.forEach((file) => {
      formData.append('attachments', file);
    });

    formData.append('items', JSON.stringify(mappedItems));

    if (isOpeningInvoice) {
      formData.append('isOpening', true);
    }

    let savedDocument = null;

    try {
      if (local) {
        if (editingInvoiceFromAPI || onlineUncertain.current) {
          throw new Error('Verify the online invoice first. Offline editing and resubmission are unavailable.');
        }
        if (correction.id) {
          await submitInvoiceCorrection(correction, formData, false);
          clear();
          navigate('/offline', { replace: true });
          return false;
        }
        const issued = await saveLocalInvoice(offlineTicket, formData, false);
        savedLocalId.current = issued.source.id;
        setBillNo(issued.source.number);
        void refreshLocalBill();
        const options = await localInvoiceOptions().catch(() => null);
        if (options) {
          setProducts(options.products);
          setCustomers(options.customers);
          setParties(options.parties);
        }
        if (mode === 'print' || mode === 'preview') {
          clear();
          await localPreview.open(savedLocalId.current, { autoPrint: mode === 'print', returnTo: '/create-sale' });
          return false;
        }
        if (mode === 'pdf') {
          clear();
          await downloadLocalPdf(savedLocalId.current, issued.source.number);
          return false;
        }
      } else if (editingInvoiceFromAPI) {
        await updateInvoice(editingInvoiceFromAPI._id, formData, token);
        savedDocument = { _id: editingInvoiceFromAPI._id, billNo: editingInvoiceFromAPI.billNo };

        sessionStorage.removeItem(`sale_edit_preview_draft_${editingInvoiceFromAPI._id}`);
      } else {
        onlineUncertain.current = true;
        const response = await createInvoice(formData, token);
        onlineUncertain.current = false;

        savedDocument = { _id: response?.invoice?._id, billNo: response?.invoice?.billNo };

        if (response?.invoice?.billNo) {
          setBillNo(response.invoice.billNo);
        }
      }

      if (!local && !isOpeningInvoice) {
        // The cached products are invalidated at once, so every later read is fresh; the new stock figures load in the
        // background instead of holding the saved invoice (and its print) back. The history panel is reset below, so it is not refetched.
        invalidateInvoiceFormOptionsSections(['products']);

        void fetchInvoiceFormOptions()
          .then((refreshedOptions) => {
            if (Array.isArray(refreshedOptions?.products)) {
              setProducts(refreshedOptions.products);
            }
          })
          .catch((error) => console.error('Product stock refresh failed:', error));
      }

      clear();

      const resetSavedInvoiceForm = () => {
        setActiveQuotationId('');
        setActiveQuotationNo('');
        setBillBookNo('');
        setBookEdited(false);
        setBillNo('Auto');
        void refreshLocalBill();
        setInvoiceDate(getBusinessDateInputValue());
        setInvoiceTime(getBusinessTimeInputValue());

        setCustomerName('');
        setCustomerPhone('');
        setSelectedCustomerId('');
        setSelectedCustomerType('customer');

        setCustomerSuggestions([]);
        setSelectedCustomerIndex(-1);
        setShowCustomerAddOptions(false);

        setCustomerLedger([]);
        setCustomerBalance(0);

        setHistoryRowIndex(null);

        setBy('');

        setItems(Array.from({ length: 20 }, () => blankRow()));

        setDiscountPercent(0);
        setDiscountAmount(0);
        setPaidAmount(0);

        setPaymentType('credit');
        setSelectedAccountId('');

        setAttachments([]);
        setExistingAttachments([]);

        setShowAttachmentModal(false);
        setModalAttachment(null);

        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      };

      if (mode === 'print' || mode === 'preview' || mode === 'pdf') {
        resetSavedInvoiceForm();

        setEditingInvoiceFromAPI(null);

        onHistoryReset && onHistoryReset();

        navigate('/create-sale', { replace: true });

        return savedDocument || {};
      }

      if (mode === 'new') {
        setEditingInvoiceFromAPI(null);

        navigate('/create-sale', { replace: true });

        resetSavedInvoiceForm();

        onHistoryReset && onHistoryReset();

        setTimeout(() => {
          customerInputRef.current?.focus();
        }, 100);

        return true;
      }

      resetSavedInvoiceForm();

      onHistoryReset && onHistoryReset();

      navigate('/dashboard');

      return true;
    } catch (err) {
      console.error('Save error:', err);
      alert(t(err.response?.data?.code === 'invalidBookNo' ? 'book.invalid' : 'alerts.invoiceSaveFailed'));
      return false;
    } finally {
      setSaveLoading(false);
    }
  };

  if (!token) return <p className="text-red-600 p-4">{t('alerts.loginFirst')}</p>;

  return (
    <>
      {editLoading && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/20">
          <div className="rounded-lg bg-white px-6 py-4 shadow-xl font-semibold">
            Sale Invoice Loading...
          </div>
        </div>
      )}

      <QuotationDrawer
        open={showQuotationDrawer}
        quotations={quotations}
        loading={quotationsLoading}
        deletingId={deletingQuotationId}
        canDelete={canDeleteSales}
        onClose={() => setShowQuotationDrawer(false)}
        onOpen={handleOpenQuotation}
        onDelete={handleDeleteQuotation}
        onSearch={loadQuotations}
      />

      <form
        onChangeCapture={() => { if (savedSaleId) saleEditDirty.current = true; }}
        onClickCapture={event => {
          if (savedSaleId && event.target.closest('tbody button, [role="option"], li')) saleEditDirty.current = true;
        }}
        onSubmit={(e) => handleSubmit(e)}
        className="sale-invoice-form max-w-6xl mx-auto p-2 md:p-3 bg-white rounded shadow space-y-2 text-xs md:text-sm"
      >
        <InvoiceCorrectionNotice correction={correction} />
        {localPreview.modal}
        <div ref={printRef} id="print-section">
          {/* 🧾 Header */}
          <div className="si-head flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-3">
            <div className="si-title">
              <h2 className="text-2xl font-bold">
                <span className="md:hidden">{t('invoice.saleShort')}</span>
                <span className="hidden md:inline">{t('saleInvoice')}</span>
              </h2>
              {activeQuotationNo && (
                <p className="mt-1 text-xs font-medium text-blue-700">
                  {t('quotation.editing')} {activeQuotationNo}
                </p>
              )}
            </div>

            <div className="si-controls flex flex-wrap items-center gap-1 md:gap-2">
              <div className="si-meta flex items-center gap-2">
                <input
                  type="text"
                  aria-label={showBook ? t('book.systemLabel') : undefined}
                  placeholder={showBook ? t('book.systemLabel') : t('billNo')}
                  title={showBook ? t('book.systemLabel') : undefined}
                  value={(local ? localBill : billNo) || 'Auto'}
                  readOnly
                  className={showBook ? "si-bill border px-2 py-1 h-8 w-24 text-sm bg-gray-100" : "si-bill border px-2 py-1 h-8 w-full text-sm bg-gray-100"}
                  style={{ '--bill-ch': String((local ? localBill : billNo) || 'Auto').length }}
                />

                {showBook && (
                  <input type="text" dir="ltr" maxLength={40} value={billBookNo}
                    placeholder={t('book.label')} aria-label={t('book.label')} title={t('book.label')}
                    className="si-extra border px-2 py-1 h-8 w-28 text-sm rounded"
                    onChange={event => {
                      setBillBookNo(event.target.value);
                      setBookEdited(true);
                    }}
                    onBlur={() => setBillBookNo(value => value.trim())}
                  />
                )}
                {duplicateBook && <span role="status" className="si-extra text-xs text-amber-700">{t('book.duplicate')}</span>}
                {canViewCost && (
                  <label className="si-hide-cost flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={hideCost}
                      onChange={(e) => setHideCost(e.target.checked)}
                    />
                    <span>
                      Hide<span className="hidden md:inline"> Cost</span>
                    </span>
                  </label>
                )}

                {canStartRefund && (
                  <span className="si-extra">
                    <SaleRefundButton
                      disabled={deleteLoading || editLoading || saveLoading}
                      onClick={() => {
                        if (saleEditDirty.current && !window.confirm(t('saleRefund.unsaved'))) return;
                        navigate(refundPath(savedSaleId));
                      }}
                    />
                  </span>
                )}
                {editingInvoiceFromAPI?._id && canDeleteSales && (
                  <button
                    type="button"
                    onClick={handleDeleteInvoice}
                    disabled={deleteLoading}
                    title="Delete Invoice"
                    className="si-extra w-8 h-8 flex items-center justify-center rounded bg-red-500 text-white hover:bg-red-600 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* ⚙️ Settings Icon */}
              {canManagePrintSettings && (
                <button
                  type="button"
                  onClick={async () => {
                    await loadPrintSettings();
                    setShowPrintSettings(true);
                  }}
                  title="Settings"
                  className="px-2 md:px-3 py-1 border rounded bg-gray-100 hover:bg-gray-200 text-xs md:text-sm"
                >
                  ⚙️
                </button>
              )}

              {/* 📋 Quotations Icon */}
              {canViewSales && (
                <button
                  type="button"
                  onClick={() => {
                    setShowQuotationDrawer(true);
                    loadQuotations();
                  }}
                  title={t('quotation.list')}
                  className="px-2 md:px-3 py-1 border rounded bg-amber-50 hover:bg-amber-100 text-xs md:text-sm"
                >
                  📋
                </button>
              )}
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('toggle-history-mode'))}
                className={`px-3 py-1 border rounded ${
                  historyAutoMode ? 'bg-green-500 text-white' : 'bg-gray-200'
                }`}
              >
                📖
              </button>

              {/* Previous / Next */}
              {canViewSales && (
                <>
                  <button
                    type="button"
                    onClick={() => handleInvoiceNavigation('previous')}
                    className="px-2 md:px-3 py-1 border rounded bg-gray-100 hover:bg-gray-200 text-xs md:text-sm"
                  >
                    {(localStorage.getItem('lang') || 'en') === 'ur' ? '➡️' : '⬅️'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleInvoiceNavigation('next')}
                    className="px-2 md:px-3 py-1 border rounded bg-gray-100 hover:bg-gray-200 text-xs md:text-sm"
                  >
                    {(localStorage.getItem('lang') || 'en') === 'ur' ? '⬅️' : '➡️'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 🔹 All 5 fields in ONE ROW */}
          <div className="si-fields grid grid-cols-12 md:grid-cols-12 gap-2 items-start">
            <div className="col-span-4 relative">
              <input
                ref={customerInputRef}
                type="text"
                placeholder={t('customerName')}
                value={customerName}
                onChange={handleCustomerInput}
                onKeyDown={handleCustomerKeyDown}
                className="border px-2 py-1 h-8 md:h-9 w-full text-xs md:text-sm"
                autoComplete="off"
              />

              {customerSuggestions.length > 0 && (
                <ul
                  className="absolute left-0 md:left-0 right-0 md:right-0 w-[95vw] md:w-full bg-white border mt-1 max-h-72 overflow-auto shadow-lg"
                  style={{ zIndex: 9999 }}
                >
                  {customerSuggestions.map((c, i) => (
                    <li
                      key={i}
                      onMouseDown={() => handleCustomerSelect(c.name, c.phone, c._id, c.selectType)}
                      onTouchStart={() =>
                        handleCustomerSelect(c.name, c.phone, c._id, c.selectType)
                      }
                      className={`px-2 py-2 cursor-pointer ${
                        selectedCustomerIndex === i ? 'bg-blue-100 font-bold' : ''
                      }`}
                    >
                      {c.name} – {c.phone} {c.badge === 'Party' ? '🟣 Party' : ''}
                    </li>
                  ))}
                </ul>
              )}
              {canCreateCustomer &&
                showCustomerAddOptions &&
                customerSuggestions.length === 0 &&
                customerName.trim() !== '' && (
                  <ul
                    className="absolute left-0 md:left-0 right-0 md:right-0 w-[95vw] md:w-full bg-white border mt-1 shadow-lg"
                    style={{ zIndex: 9999 }}
                  >
                    <li
                      onPointerDown={(e) => {
                        e.preventDefault();
                        quickAddCustomer(customerName);
                      }}
                      className="px-2 py-2 cursor-pointer hover:bg-green-100 text-green-600 font-semibold"
                    >
                      ➕ Quick add "{customerName}"
                    </li>

                    <li
                      onPointerDown={(e) => {
                        e.preventDefault();
                        openCustomerForm(customerName);
                      }}
                      className="px-2 py-2 cursor-pointer hover:bg-blue-100 text-blue-600"
                    >
                      📝 Add with details
                    </li>
                  </ul>
                )}
            </div>

            {/* Phone – زیادہ چوڑا */}
            <div className="col-span-3">
              <input
                id="customer-phone"
                type="text"
                placeholder={t('phone')}
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="border px-2 py-1 h-8 md:h-9 w-full text-xs md:text-sm"
              />
            </div>

            {/* Bill No – کم چوڑا */}
            <div className="col-span-2">
              <input
                type="text"
                placeholder={t('invoice.by')}
                value={by}
                onChange={(e) => setBy(e.target.value)}
                className="border px-2 py-1 h-8 text-sm w-40"
              />
            </div>

            {/* Date – کم چوڑا */}
            <div className="col-span-2">
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="border px-2 py-1 h-8 w-full text-xs md:text-sm"
              />
            </div>

            {/* Time – سب سے کم چوڑا */}
            <div className="col-span-1">
              <input
                type="text"
                placeholder={t('time')}
                value={invoiceTime}
                onChange={(e) => setInvoiceTime(e.target.value)}
                className="border px-2 py-1 h-8 w-full text-xs md:text-sm"
              />
            </div>
          </div>
          {isOpeningInvoice && (
            <div className="mb-2 px-3 py-2 rounded bg-yellow-100 border border-yellow-300 text-yellow-800 text-sm font-semibold">
              ⚠️ Opening Balance Entry Invoice
            </div>
          )}

          {isOpeningInvoice && (
            <div className="mb-3 p-3 border rounded bg-blue-50">
              <label className="block text-sm font-semibold mb-2">Opening Balance Amount</label>

              <input
                type="text"
                inputMode="decimal"
                value={openingBalanceAmount}
                onChange={(e) => setOpeningBalanceAmount(e.target.value)}
                className="border px-3 py-2 w-64 rounded no-spinner"
              />
            </div>
          )}

          {!isOpeningInvoice && (
            <div className="mb-0">
              <InvoiceTable
                items={items}
                setItems={setItems}
                products={products}
                handleQtyRateChange={handleQtyRateChange}
                clearOnFocus={clearOnFocus}
                onProductChange={handleInvoiceProductChange}
                onEmptyRowExit={focusDiscountPercent}
                historyAutoMode={historyAutoMode}
                hideCost={!canViewCost || hideCost}
              />
            </div>
          )}

          {/* Totals + Buttons */}
          <div className="si-summary bg-gray-100 p-3 md:p-4 rounded mt-4 text-xs md:text-sm">
            <div className="si-summary-grid grid grid-cols-12 gap-3 md:gap-6 items-start">
              {/* 🔹 LEFT SIDE */}
              <div className="si-left col-span-8 flex flex-col gap-2">
                {/* Discount / Payment / Attachment */}
                {!isOpeningInvoice && (
                  <div className="si-payment flex gap-3 items-center flex-wrap">
                    {/* Discount % */}
                    <input
                      ref={discountPercentRef}
                      type="text"
                      inputMode="decimal"
                      placeholder={t('discountPercent')}
                      value={discountPercent === 0 ? '' : discountPercent}
                      onChange={(e) => {
                        setDiscountPercent(+e.target.value || 0);
                        setDiscountAmount(0);
                      }}
                      className="border px-2 py-0 text-sm h-8 w-28 appearance-none"
                    />

                    {/* Discount Amount */}
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={t('discountRS')}
                      value={discountAmount === 0 ? '' : discountAmount}
                      onChange={(e) => {
                        const value = sanitizeMoneyInput(e.target.value);
                        if (value !== null) {
                          setDiscountAmount(value);
                          setDiscountPercent(0);
                        }
                      }}
                      className="border px-2 py-0 text-sm h-8 w-28 appearance-none"
                    />

                    {canReceiveSalesPayment && (
                      <>
                        {/* Paid Amount */}
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder={t('amount')}
                          value={paidAmount === 0 ? '' : paidAmount}
                          onChange={(e) => {
                            const value = sanitizeMoneyInput(e.target.value);
                            if (value !== null) setPaidAmount(value);
                          }}
                          className="border px-2 py-0 text-sm h-8 w-24 appearance-none"
                        />

                        {/* Payment Type */}
                        <select
                          className="border px-2 py-1 h-8 text-sm cursor-pointer"
                          value={paymentType}
                          onChange={(e) => {
                            setPaymentType(e.target.value);
                            setSelectedAccountId('');
                          }}
                        >
                          <option value="cash">{t('payment.cash')}</option>

                          <option value="online">{t('payment.online')}</option>
                          <option value="cheque">{t('payment.cheque')}</option>
                        </select>

                        {/* Account dropdown صرف تب */}
                        {paidAmount > 0 && (
                          <select
                            value={selectedAccountId}
                            onChange={(e) => setSelectedAccountId(e.target.value)}
                            className="border px-2 py-1 h-8 w-32 cursor-pointer"
                          >
                            <option value="">{t('account')}</option>

                            {accounts.map((acc) => (
                              <option key={acc._id} value={acc._id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </>
                    )}

                    {/* Attachment + Preview + Remove */}
                    <div className="si-files flex items-center gap-2">
                      <input
                        type="file"
                        ref={fileInputRef}
                        onChange={handleFileChange}
                        multiple
                        accept="image/jpeg,image/jpg,image/png,image/webp,application/pdf"
                        className="si-file-input border px-2 py-0 text-sm h-8 w-28 relative z-10"
                      />

                      {existingAttachments.length > 0 && (
                        <div className="flex items-center gap-2 flex-wrap">
                          {existingAttachments.map((att, index) => (
                            <div key={att.key || index} className="flex items-center gap-1 text-xs">
                              <span className="text-blue-600">📎 File {index + 1}</span>

                              <button
                                type="button"
                                onClick={() => {
                                  setModalAttachment(att);
                                  setShowAttachmentModal(true);
                                }}
                                className="text-green-600 underline"
                              >
                                👁 View
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm('Remove this attachment?')) {
                                    setExistingAttachments((prev) =>
                                      prev.filter((_, i) => i !== index)
                                    );
                                  }
                                }}
                                className="text-red-500"
                              >
                                ✖
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {attachments.length > 0 && (
                        <div className="flex items-center gap-2 flex-wrap">
                          {attachments.map((file, index) => (
                            <div key={index} className="flex items-center gap-1 text-xs">
                              <span className="text-blue-600">📎 New {index + 1}</span>

                              <button
                                type="button"
                                onClick={() => {
                                  setModalAttachment({
                                    url: URL.createObjectURL(file),
                                    name: file.name,
                                    type: file.type,
                                  });
                                  setShowAttachmentModal(true);
                                }}
                                className="text-green-600 underline"
                              >
                                👁 View
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setAttachments((prev) => prev.filter((_, i) => i !== index));
                                  if (fileInputRef.current) fileInputRef.current.value = '';
                                }}
                                className="text-red-500"
                              >
                                ✖
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Buttons */}
                <div className="si-actions flex flex-wrap gap-2 md:gap-3 no-print mt-6 md:mt-8">
                  {((editingInvoiceFromAPI && canEditSales) ||
                    (!editingInvoiceFromAPI && canCreateSales)) && (
                    <>
                      <button
                        type="submit"
                        disabled={saveLoading}
                        className={`si-primary text-white px-3 py-1.5 md:px-4 md:py-2 rounded text-xs md:text-sm ${
                          saveLoading ? 'bg-gray-400 cursor-not-allowed' : 'bg-green-600'
                        }`}
                      >
                        {saveLoading
                          ? '⏳ Saving...'
                          : editingInvoiceFromAPI
                            ? t('updateClose')
                            : t('saveClose')}
                      </button>

                      <button
                        type="button"
                        disabled={saveLoading}
                        onClick={(e) => handleSubmit(e, 'new')}
                        className={`si-primary text-white px-3 py-1.5 md:px-4 md:py-2 rounded text-xs md:text-sm ${
                          saveLoading ? 'bg-gray-400 cursor-not-allowed' : 'bg-blue-600'
                        }`}
                      >
                        {saveLoading ? '⏳ Saving...' : t('saveNew')}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleClear}
                    className="bg-gray-500 text-white px-3 py-1.5 md:px-4 md:py-2 rounded text-xs md:text-sm"
                  >
                    {editingInvoiceFromAPI ? t('common.revert') : t('clear')}
                  </button>

                  <div className="si-print-group flex items-center gap-2 flex-wrap">
                    {/* 👁️ PREVIEW */}
                    {canPrintSales && (
                      <>
                        <button
                          type="button"
                          disabled={saveLoading || pdfLoading}
                          onClick={async (e) => {
                            if (saveLoading || pdfLoading) return;

                            // Preview shows the saved document, so the number is the authoritative saved one.
                            await showSavedDocument(await handleSubmit(e, 'preview'), 'preview');
                          }}
                          title={t('preview')}
                          aria-label={t('preview')}
                          className={`text-white px-4 py-2 rounded text-sm shadow-md ${
                            saveLoading
                              ? 'bg-gray-400 cursor-not-allowed'
                              : 'bg-gray-600 hover:bg-gray-700'
                          }`}
                        >
                          <span className="md:hidden">{saveLoading ? '⏳' : <FaEye aria-hidden="true" />}</span>
                          <span className="hidden md:inline">{saveLoading ? '⏳ Saving...' : `👁️ ${t('preview')}`}</span>
                        </button>

                        {/* 🖨️ PRINT */}
                        <button
                          type="button"
                          disabled={saveLoading || pdfLoading}
                          onClick={async (e) => {
                            if (saveLoading || pdfLoading) return;

                            // Print opens the saved document, never a copy captured before the save.
                            await showSavedDocument(await handleSubmit(e, 'print'), 'print');
                          }}
                          title={t('print')}
                          aria-label={t('print')}
                          className={`text-white px-4 py-2 rounded text-sm shadow-md ${
                            saveLoading
                              ? 'bg-gray-400 cursor-not-allowed'
                              : 'bg-purple-600 hover:bg-purple-700'
                          }`}
                        >
                          <span className="md:hidden">{saveLoading ? '⏳' : <FaPrint aria-hidden="true" />}</span>
                          <span className="hidden md:inline">{saveLoading ? '⏳ Saving...' : `🖨️ ${t('print')}`}</span>
                        </button>
                        {/* 📄 PDF */}
                        <button
                          type="button"
                          disabled={pdfLoading || saveLoading}
                          onClick={async (e) => {
                            if (pdfLoading || saveLoading) return;

                            // Like Print: the invoice is saved exactly once, then its PDF is made from the saved invoice.
                            try {
                              setPdfLoading(true);
                              await downloadSavedPdf(await handleSubmit(e, 'pdf'));
                            } finally {
                              setPdfLoading(false);
                            }
                          }}
                          title={t('pdf.download')}
                          aria-label={t('pdf.download')}
                          className={`text-white px-4 py-2 rounded text-sm shadow-md ${
                            pdfLoading
                              ? 'bg-gray-400 cursor-not-allowed'
                              : 'bg-blue-600 hover:bg-blue-700'
                          }`}
                        >
                          <span className="md:hidden">{pdfLoading ? '⏳' : <FaFilePdf aria-hidden="true" />}</span>
                          <span className="md:hidden">{t('pdf')}</span>
                          <span className="hidden md:inline">{pdfLoading ? `⏳ ${t('pdf.preparing')}` : `📄 ${t('pdf.download')}`}</span>
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowSearchModal(true)}
                    title={t('findInvoice')}
                    aria-label={t('findInvoice')}
                    className="
    flex items-center gap-2
    px-4 py-2
    rounded-lg
    bg-blue-50 text-blue-700
    border border-blue-200
    hover:bg-blue-600 hover:text-white
    transition-all duration-200
    text-sm font-medium
    shadow-sm hover:shadow-md
  "
                  >
                    <span className="md:hidden">
                      <FaSearch aria-hidden="true" />
                    </span>
                    <span className="hidden md:inline">🔍</span>{' '}
                    <span className="hidden md:inline">{t('findInvoice')}</span>
                  </button>

                  {!editingInvoiceFromAPI &&
                    ((activeQuotationId && canEditSales) ||
                      (!activeQuotationId && canCreateSales)) && (
                      <button
                        type="button"
                        disabled={quotationSaving}
                        onClick={handleSaveQuotation}
                        className={`si-primary rounded px-3 py-1.5 text-xs text-white md:px-4 md:py-2 md:text-sm ${
                          quotationSaving
                            ? 'cursor-not-allowed bg-gray-400'
                            : 'bg-amber-600 hover:bg-amber-700'
                        }`}
                      >
                        {quotationSaving
                          ? t('quotation.saving')
                          : activeQuotationId
                            ? t('quotation.update')
                            : t('quotation.save')}
                      </button>
                    )}

                  {/* Mobile attachment button; desktop keeps the file input */}
                  {!isOpeningInvoice && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title={`Add Files (${existingAttachments.length + attachments.length})`}
                      aria-label={`Add Files (${existingAttachments.length + attachments.length})`}
                      className="md:hidden bg-blue-600 text-white rounded"
                    >
                      <FaPaperclip aria-hidden="true" />
                      {existingAttachments.length + attachments.length}
                    </button>
                  )}
                </div>
              </div>

              {/* 🔹 RIGHT SIDE – Totals */}
              <div className="si-totals col-span-4 text-right space-y-1">
                <p>
                  {t('total')}: <span className="si-value">{formatMoneyDisplay(totalAmount)}</span>
                </p>
                <p>
                  {t('discount')}: <span className="si-value">{formatMoneyDisplay(finalDiscount)}</span>
                </p>
                <p className="text-xl font-bold">
                  {t('netTotal')}: <span className="si-value">{formatMoneyDisplay(grandTotal)}</span>
                </p>
                <p>
                  {t('paid')}: <span className="si-value">{formatMoneyDisplay(numericPaidAmount)}</span>
                </p>
                <p className="text-red-600 font-semibold">
                  {t('remaining')}: <span className="si-value">{formatMoneyDisplay(grandTotal - numericPaidAmount)}</span>
                </p>
                {printSettings?.sales?.settings?.showCustomerTotalBalance !== false && (
                  <p className="text-blue-600 font-semibold">
                    <span className="md:hidden">{t('invoice.totalBalanceShort')}</span>
                    <span className="hidden md:inline">{t('customerTotalBalance')}</span>:{' '}
                    <span className="si-value">{formatMoneyDisplay(editingInvoiceFromAPI
                      ? customerBalance -
                        ((editingInvoiceFromAPI.totalAmount || 0) -
                          (editingInvoiceFromAPI.paidAmount || 0)) +
                        (grandTotal - numericPaidAmount)
                      : customerBalance + (grandTotal - numericPaidAmount)
                    )}</span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Footer Text */}
          <div
            className="si-footer mt-4 text-center italic text-sm text-gray-500 cursor-pointer"
            onDoubleClick={(e) => toggleEditable(e, setFooterText)}
          >
            {footerText}
          </div>
        </div>
        {showSearchModal && (
          <InvoiceSearchModal
            onClose={() => setShowSearchModal(false)}
            onSelect={(invoice) => {
              setShowSearchModal(false);
              if (local) {
                void localPreview.open(invoice._id).catch((error) => alert(error.message));
                return;
              }

              // 🔁 Sale Invoice edit mode

              navigate(`/create-sale?invoiceId=${invoice._id}`);
            }}
          />
        )}
        {showOverpayModal && (
          <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl shadow-xl p-6 w-96 animate-scaleIn">
              <h3 className="text-lg font-bold text-yellow-600 mb-3">{t('invoice.overpayment')}</h3>

              <p className="text-sm text-gray-700 mb-4">{t('invoice.overpaymentMessage')}</p>

              <p className="text-sm font-semibold text-green-600 mb-6">
                Extra {formatMoneyDisplay(overpayAmount)} {t('invoice.adjustPrevious')}
              </p>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowOverpayModal(false);
                    setPendingOverpayAction(null);
                  }}
                  className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400"
                >
                  {t('cancel')}
                </button>

                <button
                  type="button"
                  onClick={async (e) => {
                    const action = pendingOverpayAction || 'close';

                    setShowOverpayModal(false);
                    setPendingOverpayAction(null);

                    const saved = await handleSubmit(e, action, true);
                    if (['print', 'preview'].includes(action)) await showSavedDocument(saved, action);
                    if (action === 'pdf') await downloadSavedPdf(saved);
                  }}
                  className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700"
                >
                  {t('continue')}
                </button>
              </div>
            </div>
          </div>
        )}
      </form>
      {canManagePrintSettings && showPrintSettings && (
        <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50">
          <div className="bg-white p-4 rounded shadow-lg w-[98vw] h-[96vh] overflow-hidden flex gap-4">
            {/* LEFT SIDE — SETTINGS */}
            <div className="w-[32%] space-y-4 text-sm overflow-y-auto pr-2">
              <h3 className="text-lg font-bold">{t('print.salesSettings')}</h3>

              {/* HEADER */}
              <div className="space-y-2">
                <h4 className="font-semibold">{t('print.header')}</h4>

                <input
                  type="text"
                  placeholder={t('print.companyName')}
                  className="border w-full px-2 py-1"
                  value={printSettings?.sales?.header?.companyName || ''}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        header: {
                          ...printSettings.sales.header,
                          companyName: e.target.value,
                        },
                      },
                    })
                  }
                />
                {/* Company Address */}
                <input
                  type="text"
                  placeholder={t('print.companyAddress')}
                  className="border w-full px-2 py-1"
                  value={printSettings.sales.header.address || ''}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        header: {
                          ...printSettings.sales.header,
                          address: e.target.value,
                        },
                      },
                    })
                  }
                />

                {/* Company Phone */}
                <input
                  type="text"
                  placeholder={t('print.companyPhone')}
                  className="border w-full px-2 py-1"
                  value={printSettings.sales.header.phone || ''}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        header: {
                          ...printSettings.sales.header,
                          phone: e.target.value,
                        },
                      },
                    })
                  }
                />

                <textarea
                  placeholder={t('print.footerMessage')}
                  className="border w-full px-2 py-1"
                  value={printSettings.sales.header.footerMessage}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        header: {
                          ...printSettings.sales.header,
                          footerMessage: e.target.value,
                        },
                      },
                    })
                  }
                />
              </div>

              {/* COLUMN VISIBILITY */}
              <div className="space-y-2">
                <h4 className="font-semibold">{t('print.columnVisibility')}</h4>

                {bookAccess?.value && (
                  <BillNumberMode settings={printSettings.sales.settings} onChange={billNumberMode =>
                    setPrintSettings(prev => ({ ...prev, sales: { ...prev.sales,
                      settings: { ...prev.sales.settings, billNumberMode },
                    } }))} />
                )}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printSettings.sales.settings.showDescription}
                    onChange={(e) =>
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          settings: {
                            ...printSettings.sales.settings,
                            showDescription: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  {t('print.showDescription')}
                </label>

                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printSettings.sales.settings.showUOM}
                    onChange={(e) =>
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          settings: {
                            ...printSettings.sales.settings,
                            showUOM: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  {t('print.showUom')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printSettings.sales.settings.showBy ?? true}
                    onChange={(e) =>
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          settings: {
                            ...printSettings.sales.settings,
                            showBy: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  {t('print.showBy')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printSettings.sales.settings.showFooter ?? true}
                    onChange={(e) =>
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          settings: {
                            ...printSettings.sales.settings,
                            showFooter: e.target.checked,
                          },
                        },
                      })
                    }
                  />

                  {t('print.showFooter')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printSettings.sales.settings.showCustomerTotalBalance ?? true}
                    onChange={(e) =>
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          settings: {
                            ...printSettings.sales.settings,
                            showCustomerTotalBalance: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  Show Customer Total Balance
                </label>

                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printSettings.sales.settings.showNetTotal ?? true}
                    onChange={(e) =>
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          settings: {
                            ...printSettings.sales.settings,
                            showNetTotal: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  Show Net Total
                </label>
              </div>

              {/* LAYOUT */}
              <div className="space-y-2">
                <h4 className="font-semibold">{t('print.layout')}</h4>
                {/* PAGE SIZE (A4 / A5 / LANDSCAPE) */}
                <div className="space-y-2">
                  <h4 className="font-semibold">Page Size</h4>

                  <select
                    className="border w-full px-2 py-1"
                    value={printSettings.sales.layout.pageWidth || 'standard'}
                    onChange={(e) => {
                      let value = e.target.value;
                      setPrintSettings({
                        ...printSettings,
                        sales: {
                          ...printSettings.sales,
                          layout: {
                            ...printSettings.sales.layout,
                            pageWidth: value,
                          },
                        },
                      });
                    }}
                  >
                    <option value="standard">A4</option>
                    <option value="narrow">A5</option>
                    <option value="thermal">Thermal</option>
                  </select>
                </div>

                <select
                  className="border w-full px-2 py-1"
                  value={printSettings.sales.layout.headerSize}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        layout: {
                          ...printSettings.sales.layout,
                          headerSize: e.target.value,
                        },
                      },
                    })
                  }
                >
                  <option value="compact">{t('print.headerCompact')}</option>
                  <option value="normal">{t('print.headerNormal')}</option>
                  <option value="spacious">{t('print.headerSpacious')}</option>
                </select>

                <select
                  className="border w-full px-2 py-1"
                  value={printSettings.sales.layout.rowHeight}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        layout: {
                          ...printSettings.sales.layout,
                          rowHeight: e.target.value,
                        },
                      },
                    })
                  }
                >
                  <option value="small">{t('print.rowSmall')}</option>
                  <option value="medium">{t('print.rowMedium')}</option>
                  <option value="large">{t('print.rowLarge')}</option>
                </select>

                <select
                  className="border w-full px-2 py-1"
                  value={printSettings.sales.layout.footerSize}
                  onChange={(e) =>
                    setPrintSettings({
                      ...printSettings,
                      sales: {
                        ...printSettings.sales,
                        layout: {
                          ...printSettings.sales.layout,
                          footerSize: e.target.value,
                        },
                      },
                    })
                  }
                >
                  <option value="compact">{t('print.footerCompact')}</option>
                  <option value="normal">{t('print.footerNormal')}</option>
                  <option value="spacious">{t('print.footerSpacious')}</option>
                </select>
              </div>
              {/* COLUMN WIDTHS */}
              <div className="space-y-2 mt-4">
                <h4 className="font-semibold">{t('print.columnWidth')}</h4>

                {['name', 'description', 'uom', 'quantity', 'price', 'total'].map((field) => (
                  <div key={field} className="flex justify-between items-center gap-2">
                    <label className="capitalize w-1/2">{field}</label>

                    <select
                      className="border px-2 py-1 w-1/2"
                      value={printSettings.sales.layout.columnSizes?.[field] || 'medium'}
                      onChange={(e) =>
                        setPrintSettings({
                          ...printSettings,
                          sales: {
                            ...printSettings.sales,
                            layout: {
                              ...printSettings.sales.layout,
                              columnSizes: {
                                ...printSettings.sales.layout.columnSizes,
                                [field]: e.target.value,
                              },
                            },
                          },
                        })
                      }
                    >
                      <option value="small">{t('print.small')}</option>
                      <option value="compact">{t('print.compact')}</option>
                      <option value="medium">{t('print.medium')}</option>
                      <option value="large">{t('print.large')}</option>
                    </select>
                  </div>
                ))}
              </div>

              {/* ACTION BUTTONS */}
              <div className="flex gap-2 pt-3">
                <button
                  onClick={async () => {
                    try {
                      await updatePrintSettings('sales', {
                        header: printSettings.sales.header,
                        settings: printSettings.sales.settings,
                        layout: printSettings.sales.layout,
                      });

                      alert(t('print.settingsSaved'));
                      setShowPrintSettings(false);
                    } catch (err) {
                      alert(t('print.settingsSaveFailed'));
                    }
                  }}
                  className="px-4 py-2 bg-green-600 text-white rounded w-1/2"
                >
                  {t('print.saveSettings')}
                </button>
                <button
                  onClick={handleResetSettings}
                  className="px-4 py-2 bg-yellow-500 text-white rounded w-1/2"
                >
                  {t('print.resetDefault')}
                </button>

                <button
                  onClick={() => setShowPrintSettings(false)}
                  className="px-4 py-2 bg-red-500 text-white rounded w-1/2"
                >
                  {t('close')}
                </button>
              </div>
            </div>

            {/* RIGHT SIDE — LIVE PREVIEW */}
            <div className="w-[68%] bg-gray-100 p-2 overflow-auto h-full flex justify-center">
              <div className="bg-white shadow" dangerouslySetInnerHTML={{ __html: previewHtml }} />
            </div>
          </div>
        </div>
      )}
      {showHistoryPopup && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 w-[94%] max-w-md pointer-events-none">
          <div className="bg-white border rounded-lg shadow-xl p-3 pointer-events-auto">
            <div className="flex justify-between items-center mb-2">
              <h3 className="font-semibold text-sm">{t('sales.previous')}</h3>

              <button onClick={() => setShowHistoryPopup(false)} className="text-red-500 text-sm">
                ✖
              </button>
            </div>

            {loadingHistory && <p className="text-xs text-gray-400">{t('sales.loadingHistory')}</p>}

            {!loadingHistory && salesHistory.length === 0 && (
              <p className="text-xs text-gray-500">{t('sales.noHistory')}</p>
            )}

            {salesHistory.length > 0 && (
              <ul className="space-y-2 text-sm mt-2 max-h-28 overflow-auto">
                {salesHistory.map((h) => {
                  const safeDate = h.invoiceDate
                    ? formatBusinessDateForDisplay(h.invoiceDate)
                    : h.createdAt
                      ? formatBusinessDateForDisplay(h.createdAt)
                      : 'N/A';

                  return (
                    <li key={h._id} className="border rounded p-2 bg-gray-50">
                      <div className="text-xs text-gray-600">
                        {safeDate} | Bill #{h.billNo}
                        {showBook && h.billBookNo && <span> · {t('book.label')}: <bdi dir="ltr">{h.billBookNo}</bdi></span>}
                        {showBook && h.billBookNo && <span> · {t('book.label')}: <bdi dir="ltr">{h.billBookNo}</bdi></span>}
                      </div>

                      <div className="font-semibold text-gray-800">{h.rate}</div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
      {showAttachmentModal && modalAttachment && (
        <div className="fixed inset-0 bg-black bg-opacity-70 flex items-center justify-center z-[9999] p-3">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] overflow-hidden">
            <div className="flex justify-between items-center px-4 py-2 border-b">
              <div className="text-sm font-semibold text-gray-700 truncate">
                📎 Attachment Preview
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowAttachmentModal(false);
                  setModalAttachment(null);
                }}
                className="bg-red-500 text-white px-3 py-1 rounded text-sm"
              >
                ✖ Close
              </button>
            </div>

            <div className="p-3 flex items-center justify-center bg-gray-100 max-h-[80vh] overflow-auto">
              {modalAttachment.type?.includes('pdf') ? (
                <iframe
                  src={modalAttachment.url}
                  title="Attachment PDF"
                  className="w-full h-[75vh] bg-white border rounded"
                />
              ) : (
                <img
                  src={modalAttachment.url}
                  alt="Attachment"
                  className="max-w-full max-h-[75vh] object-contain rounded border bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
      {canCreateCustomer && showCustomerForm && (
        <CustomerForm
          initialData={{ name: customerFormName }}
          onSubmit={async (data) => {
            if (local) return;
            const res = await fetch(`${API}/api/customers`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify(data),
            });

            const createdCustomer = await res.json();

            if (!res.ok) {
              alert(createdCustomer?.message || t('alerts.customerAddFailed'));
              return;
            }

            invalidateInvoiceFormOptionsSections(['customers']);

            setCustomers((previousCustomers) => {
              if (!createdCustomer?._id) return previousCustomers;

              const exists = previousCustomers.some(
                (customer) => String(customer?._id) === String(createdCustomer._id)
              );

              return exists ? previousCustomers : [...previousCustomers, createdCustomer];
            });

            setCustomerName(createdCustomer.name || data.name || '');
            setCustomerPhone(createdCustomer.phone || data.phone || '');

            setSelectedCustomerId(createdCustomer._id || '');
            setSelectedCustomerType('customer');

            onCustomerChange && onCustomerChange(createdCustomer._id || '');

            setShowCustomerForm(false);
            setShowCustomerAddOptions(false);

            setTimeout(() => {
              const firstItemInput = document.querySelector('input[placeholder="Search Item..."]');

              firstItemInput?.focus();
            }, 0);
          }}
          onCancel={() => {
            setShowCustomerForm(false);
            setShowCustomerAddOptions(false);
          }}
        />
      )}
    </>
  );
};

export default InvoiceForm;
