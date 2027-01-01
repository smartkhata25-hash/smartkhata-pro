// src/components/PurchaseInvoiceForm.js

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import purchaseInvoiceService from '../services/purchaseInvoiceService';
import { localInvoiceOptions, renderSavedLocalInvoice, saveLocalInvoice, useTradingLocal, useInvoiceCorrection, submitInvoiceCorrection, InvoiceCorrectionNotice, useLocalInvoicePreview } from '../offline/tradingData';
import InvoiceTable from './InvoiceTable';
import './PurchaseInvoiceForm.css';
import useFormPersist from '../hooks/useFormPersist';
import SupplierForm from './SupplierForm';
import PurchaseInvoiceSearchModal from './PurchaseInvoiceSearchModal';
import { getCurrentLanguage, t } from '../i18n/i18n';
import AttachmentViewerModal from './AttachmentViewerModal';
import { useNavigate } from 'react-router-dom';

import { hasPermission } from '../utils/permissionHelper';
import {
  formatMoneyDisplay,
  getPurchaseLineAmount,
  serializePurchaseItems,
  updatePurchaseItemMoney,
  moneyNumber,
  roundMoney,
  sanitizeMoneyInput,
} from '../utils/money';
import { downloadBackendPdf, openBackendPrintWindow } from '../utils/backendPrintDocument';
import {
  formatBusinessDateForDisplay,
  getBusinessDateInputValue,
  getBusinessTimeInputValue,
} from '../utils/localDateTime';
const API = process.env.REACT_APP_API_BASE_URL;
const PurchaseInvoiceForm = () => {
  const local = useTradingLocal();
  const correction = useInvoiceCorrection(true);
  const correctionDraft = correction.draft;
  const offlineTicket = useRef(null);
  const savedLocalId = useRef(null);
  const localPreview = useLocalInvoicePreview();
  const onlineUncertain = useRef(false);
  const token = localStorage.getItem('token');
  const fileInputRef = useRef();
  const deleteInFlightRef = useRef(false);
  const createInFlightRef = useRef(false);
  const { id } = useParams();
  const navigate = useNavigate();

  const canViewPurchases = hasPermission('purchases.view');
  const canCreatePurchases = hasPermission('purchases.create');
  const canEditPurchases = !local && hasPermission('purchases.edit');
  const canDeletePurchases = !local && hasPermission('purchases.delete');
  const canPayPurchaseBill = !local && hasPermission('purchases.pay_bill');

  const [isEdit, setIsEdit] = useState(false);
  const [invoiceId, setInvoiceId] = useState(null);

  const [suppliers, setSuppliers] = useState([]);
  const [parties, setParties] = useState([]);
  const [selectedSupplierType, setSelectedSupplierType] = useState('supplier');
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [products, setProducts] = useState([]);
  const [accounts, setAccounts] = useState([]);

  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [supplierSuggestions, setSupplierSuggestions] = useState([]);
  const [selectedSupplierIndex, setSelectedSupplierIndex] = useState(-1);
  const [showSupplierAddOptions, setShowSupplierAddOptions] = useState(false);
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [supplierFormName, setSupplierFormName] = useState('');

  const [billNo, setBillNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [invoiceTime, setInvoiceTime] = useState('');
  const generateEmptyRow = (i) => ({
    itemNo: i + 1,
    search: '',
    productId: '',
    name: '',
    description: '',
    cost: 0,
    quantity: 1,
    rate: 0,
    amount: 0,
  });

  const [items, setItems] = useState(() =>
    Array.from({ length: 15 }, (_, i) => generateEmptyRow(i))
  );

  const [discountPercent, setDiscountPercent] = useState(0);
  const [selectedProductId, setSelectedProductId] = useState(null);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);
  const [attachments, setAttachments] = useState([]);
  const [modalAttachment, setModalAttachment] = useState(null);

  const [paymentType, setPaymentType] = useState('cash');

  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [accountError, setAccountError] = useState('');
  const [saveLoading, setSaveLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [printLoading, setPrintLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [editLoading, setEditLoading] = useState(false);

  const [itemHistory, setItemHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [isOpeningPurchase, setIsOpeningPurchase] = useState(false);
  const [openingPurchaseAmount, setOpeningPurchaseAmount] = useState(0);

  useEffect(() => {
    if (!selectedProductId || !showHistory) return;

    const loadHistory = async () => {
      setLoadingHistory(true);

      const history = await purchaseInvoiceService.getItemPurchaseHistory(selectedProductId);

      setItemHistory(history);
      setLoadingHistory(false);
    };

    loadHistory();
  }, [selectedProductId, showHistory]);

  useEffect(() => {
    if (!id) {
      setInvoiceDate(getBusinessDateInputValue());
      setInvoiceTime(getBusinessTimeInputValue());
    }

    if (!token) return;

    let cancelled = false;

    const applyOptions = (data) => {
      if (!data || cancelled) return;

      setSuppliers(Array.isArray(data.suppliers) ? data.suppliers : []);

      setParties(Array.isArray(data.parties) ? data.parties : []);

      setProducts(Array.isArray(data.products) ? data.products : []);

      setAccounts(Array.isArray(data.paymentAccounts) ? data.paymentAccounts : []);
    };

    const cachedOptions = local ? null : purchaseInvoiceService.getCachedPurchaseInvoiceFormOptions();

    if (cachedOptions) {
      applyOptions(cachedOptions);
    }

    const loadFormOptions = async () => {
      try {
        const options = await (local ? localInvoiceOptions('supplier') : purchaseInvoiceService.fetchPurchaseInvoiceFormOptions());

        applyOptions(options);
      } catch (error) {
        console.error('Purchase invoice form options load failed:', error);
      }
    };

    loadFormOptions();

    return () => {
      cancelled = true;
    };
  }, [token, id, local]);

  useEffect(() => {
    if (paidAmount > 0 && paymentType === 'cash' && accounts.length > 0) {
      const handCash = accounts.find(
        (a) => a.name?.toLowerCase() === 'handcash' || a.category === 'cash'
      );

      if (handCash) {
        if (!local || !selectedAccountId) setSelectedAccountId(handCash._id);
      }
    }

    if (moneyNumber(paidAmount) === 0) {
      setSelectedAccountId('');
    }
  }, [paidAmount, paymentType, accounts, local, selectedAccountId]);

  useEffect(() => {
    if (!id) return;

    let cancelled = false;

    const loadInvoice = async () => {
      if (!canViewPurchases || !canEditPurchases) {
        alert('You do not have permission to edit purchase invoices');
        navigate('/purchase-invoices');
        return;
      }

      try {
        setEditLoading(true);

        const invoice = await purchaseInvoiceService.getPurchaseInvoiceById(id);

        if (cancelled) return;

        setIsEdit(true);
        setInvoiceId(invoice._id);
        setBillNo(invoice.billNo || '');
        setInvoiceDate(getBusinessDateInputValue(invoice.invoiceDate) || '');
        setInvoiceTime(invoice.invoiceTime || '');
        setSupplierName(invoice.supplierName || '');
        setSupplierPhone(invoice.supplierPhone || '');

        setDiscountPercent(Number(invoice.discountPercent || 0));
        setDiscountAmount(Number(invoice.discountAmount || 0));
        setPaidAmount(Number(invoice.paidAmount || 0));
        setPaymentType(invoice.paymentType || 'credit');
        setSelectedAccountId(invoice.accountId?._id || invoice.accountId || '');
        setAttachments(invoice.attachments || []);

        const openingMode =
          invoice.isOpening === true ||
          invoice.billNo === 'OPENING' ||
          (invoice.items || []).length === 0;

        setIsOpeningPurchase(openingMode);

        setOpeningPurchaseAmount(
          openingMode ? Number(invoice.grandTotal || invoice.totalAmount || 0) : 0
        );

        if (invoice.partyId) {
          setSelectedSupplierType('party');
          setSelectedSupplierId(invoice.partyId?._id || invoice.partyId);
        } else {
          setSelectedSupplierType('supplier');
          setSelectedSupplierId(invoice.supplier?._id || invoice.supplier || '');
        }

        const loadedItems = (invoice.items || []).map((item, index) => {
          const populatedProduct =
            item.productId && typeof item.productId === 'object' ? item.productId : null;

          return {
            itemNo: index + 1,
            productId: populatedProduct?._id || item.productId || '',
            search: populatedProduct?.name || item.name || '',
            name: populatedProduct?.name || item.name || '',
            description: populatedProduct?.description || item.description || '',
            cost: Number(
              item.salePrice ?? populatedProduct?.salePrice ?? populatedProduct?.unitCost ?? 0
            ),
            rate: Number(item.price || 0),
            quantity: Number(item.quantity || 1),
            amount: Number(item.total ?? getPurchaseLineAmount(item.quantity, item.price)),
          };
        });

        const emptyRows = Array.from({ length: 10 }, (_, i) =>
          generateEmptyRow(loadedItems.length + i)
        );

        setItems([...loadedItems, ...emptyRows]);
      } catch (err) {
        console.error('Purchase invoice edit load failed:', err?.response?.data || err.message);

        alert(err?.response?.data?.message || 'Purchase invoice load failed');
      } finally {
        if (!cancelled) {
          setEditLoading(false);
        }
      }
    };

    loadInvoice();

    return () => {
      cancelled = true;
    };
  }, [id, canViewPurchases, canEditPurchases, navigate]);

  const filterSuppliers = (value) => {
    const query = value.toLowerCase();

    const supplierList = suppliers
      .filter((s) => s.name?.toLowerCase().includes(query) || s.phone?.includes(query))
      .map((s) => ({
        ...s,
        selectType: 'supplier',
        badge: 'Supplier',
      }));

    const partyList = parties
      .filter((p) => p.name?.toLowerCase().includes(query) || p.phone?.includes(query))
      .map((p) => ({
        ...p,
        selectType: 'party',
        badge: 'Party',
      }));

    return [...supplierList, ...partyList];
  };

  const handleSupplierInput = (e) => {
    const value = e.target.value;
    if (!isEdit && value !== supplierName) {
      setSelectedSupplierId('');
      setSelectedSupplierType('supplier');
    }
    setSupplierName(value);

    if (value.trim() === '') {
      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);
      setShowSupplierAddOptions(false);
    } else {
      const filtered = filterSuppliers(value);
      setSupplierSuggestions(filtered);
      setSelectedSupplierIndex(0);

      if (filtered.length === 0) {
        setShowSupplierAddOptions(true);
      } else {
        setShowSupplierAddOptions(false);
      }
    }
  };

  const handleSupplierKeyDown = (e) => {
    if (supplierSuggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedSupplierIndex((prev) => (prev < supplierSuggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedSupplierIndex((prev) => (prev > 0 ? prev - 1 : supplierSuggestions.length - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const selected = supplierSuggestions[selectedSupplierIndex];
      if (selected) {
        handleSupplierSelect(selected.name, selected.phone, selected._id, selected.selectType);
        setTimeout(() => {
          document.getElementById('supplier-phone')?.focus();
        }, 0);
      }
    }
  };

  const handleSupplierSelect = (name, phone, id, type = 'supplier') => {
    setSupplierName(name);
    setSupplierPhone(phone || '');
    setSelectedSupplierId(id);
    setSelectedSupplierType(type);

    setSupplierSuggestions([]);
    setSelectedSupplierIndex(-1);
  };
  const quickAddSupplier = async (name) => {
    if (local) return;
    try {
      const res = await fetch(`${API}/api/suppliers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name }),
      });

      const data = await res.json();

      if (!res.ok) {
        alert(data.message || t('alerts.supplierAddFailed'));
        return;
      }

      setSupplierName(data.name || '');
      setSupplierPhone(data.phone || '');

      setSelectedSupplierId(data._id || '');
      setSelectedSupplierType('supplier');

      setSuppliers((previousSuppliers) => {
        const exists = previousSuppliers.some(
          (supplier) => String(supplier?._id) === String(data?._id)
        );

        if (exists) {
          return previousSuppliers.map((supplier) =>
            String(supplier?._id) === String(data?._id) ? { ...supplier, ...data } : supplier
          );
        }

        return [...previousSuppliers, data].sort((a, b) =>
          String(a?.name || '').localeCompare(String(b?.name || ''))
        );
      });

      purchaseInvoiceService.invalidatePurchaseInvoiceFormOptionsSections(['suppliers']);

      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);
      setShowSupplierAddOptions(false);

      setTimeout(() => {
        const firstItemInput = document.querySelector('input[placeholder="Search Item..."]');

        firstItemInput?.focus();
      }, 0);
    } catch (err) {
      console.error(err);
      alert(t('alerts.quickAddFailed'));
    }
  };
  const clearOnFocus = (e) => {
    if (e.target.value === '0') e.target.select();
  };

  const handleQtyRateChange = (index, field, value) => {
    setItems(current => current.map((item, row) =>
      row === index ? updatePurchaseItemMoney(item, field, value) : item
    ));
  };

  const validItems = isOpeningPurchase ? [] : serializePurchaseItems(items);
  const totalAmount = isOpeningPurchase
    ? Number(openingPurchaseAmount || 0)
    : roundMoney(validItems.reduce((sum, item) => sum + item.total, 0));

  const finalDiscount = isOpeningPurchase
    ? 0
    : discountPercent > 0
      ? roundMoney((totalAmount * discountPercent) / 100)
      : moneyNumber(discountAmount);

  const grandTotal = isOpeningPurchase
    ? moneyNumber(openingPurchaseAmount)
    : roundMoney(totalAmount - finalDiscount);
  const numericPaidAmount = moneyNumber(paidAmount);
  const formState = {
    supplierName,
    supplierPhone,
    selectedSupplierId,
    selectedSupplierType,
    billNo,
    invoiceDate,
    invoiceTime,
    items,
    discountPercent,
    discountAmount,
    paidAmount,
    paymentType,
    selectedAccountId,
    isOpeningPurchase,
    openingPurchaseAmount,
  };

  const restorePurchaseDraft = useCallback((valueOrUpdater) => {
    const defaultState = {
      supplierName: '',
      supplierPhone: '',
      selectedSupplierId: '',
      selectedSupplierType: 'supplier',
      billNo: '',
      invoiceDate: getBusinessDateInputValue(),
      invoiceTime: getBusinessTimeInputValue(),
      items: [],
      discountPercent: 0,
      discountAmount: 0,
      paidAmount: 0,
      paymentType: 'cash',
      selectedAccountId: '',
      isOpeningPurchase: false,
      openingPurchaseAmount: 0,
    };

    const data =
      typeof valueOrUpdater === 'function' ? valueOrUpdater(defaultState) : valueOrUpdater;

    if (!data || typeof data !== 'object') return;

    setSupplierName(data.supplierName || '');
    setSupplierPhone(data.supplierPhone || '');

    setSelectedSupplierId(data.selectedSupplierId || '');
    setSelectedSupplierType(data.selectedSupplierType || 'supplier');

    setBillNo(data.billNo || '');

    setInvoiceDate(data.invoiceDate || getBusinessDateInputValue());

    setInvoiceTime(data.invoiceTime || getBusinessTimeInputValue());

    const restoredItems = Array.isArray(data.items) ? data.items : [];

    setItems([
      ...restoredItems,
      ...Array.from(
        {
          length: Math.max(0, 15 - restoredItems.length),
        },
        (_, i) => generateEmptyRow(restoredItems.length + i)
      ),
    ]);

    setDiscountPercent(Number(data.discountPercent || 0));
    setDiscountAmount(Number(data.discountAmount || 0));

    setPaidAmount(Number(data.paidAmount || 0));

    setPaymentType(data.paymentType || 'cash');

    setSelectedAccountId(data.selectedAccountId || '');

    setIsOpeningPurchase(data.isOpeningPurchase === true);

    setOpeningPurchaseAmount(Number(data.openingPurchaseAmount || 0));
  }, []);

  const shouldSavePurchaseDraft = useCallback((draft) => {
    if (!draft) return false;

    const hasSupplier = Boolean(draft.supplierName?.trim()) || Boolean(draft.selectedSupplierId);

    const hasBillNo = Boolean(draft.billNo?.trim());

    const hasItems =
      Array.isArray(draft.items) &&
      draft.items.some(
        (item) =>
          item?.productId ||
          item?.name?.trim() ||
          item?.search?.trim() ||
          Number(item?.rate || 0) > 0 ||
          Number(item?.amount || 0) > 0
      );

    const hasOtherData =
      Number(draft.discountPercent || 0) > 0 ||
      Number(draft.discountAmount || 0) > 0 ||
      Number(draft.paidAmount || 0) > 0 ||
      draft.isOpeningPurchase === true ||
      Number(draft.openingPurchaseAmount || 0) > 0;

    return hasSupplier || hasBillNo || hasItems || hasOtherData;
  }, []);

  const { clear } = useFormPersist(
    !isEdit ? 'purchase_invoice_draft' : null,
    formState,
    restorePurchaseDraft,
    {
      expiryHours: 24,
      delay: 500,
      shouldSave: shouldSavePurchaseDraft,
    }
  );

  const handleDeletePurchaseInvoice = async () => {
    if (local) return;
    if (
      !isEdit ||
      !invoiceId ||
      !canDeletePurchases ||
      deleteLoading ||
      deleteInFlightRef.current
    ) return;
    if (!window.confirm(`Delete Purchase Invoice #${billNo || ''}?`)) return;

    try {
      deleteInFlightRef.current = true;
      setDeleteLoading(true);
      await purchaseInvoiceService.deletePurchaseInvoice(invoiceId);
      navigate('/purchase-invoices');
    } catch (error) {
      alert(
        error?.response?.data?.message ||
          error?.response?.data?.error ||
          error?.response?.data?.detail ||
          error?.message ||
          'Failed to delete purchase invoice'
      );
    } finally {
      deleteInFlightRef.current = false;
      setDeleteLoading(false);
    }
  };

  const handleProductHistory = (productId) => {
    if (!productId) return;

    setSelectedProductId(productId);
  };

  const handleFileChange = (e) => {
    const newFiles = Array.from(e.target.files || []);

    if (attachments.length + newFiles.length > 3) {
      alert('Maximum 3 attachments allowed');
      e.target.value = '';
      return;
    }

    setAttachments((prev) => [...prev, ...newFiles]);
  };
  const savePurchaseInvoice = async () => {
    if (isEdit && !canEditPurchases) {
      alert('You do not have permission to edit purchase invoices');
      return false;
    }

    if (!isEdit && !canCreatePurchases) {
      alert('You do not have permission to create purchase invoices');
      return false;
    }

    if (Number(paidAmount || 0) > 0 && !canPayPurchaseBill) {
      alert('You do not have permission to pay purchase bills');
      return false;
    }
    if (paidAmount > 0 && (!selectedAccountId || selectedAccountId.trim() === '')) {
      setAccountError('Please select payment account');

      document.querySelector('select[name="selectedAccountId"]')?.focus();
      return false;
    }

    setAccountError('');

    const selectedSupplier =
      selectedSupplierType === 'supplier'
        ? suppliers.find((s) => s._id === selectedSupplierId || s.name === supplierName)
        : null;

    const supplierAccountId = selectedSupplier?.account || '';

    const journalEntries = [];

    if (paidAmount > 0 && selectedAccountId) {
      journalEntries.push({
        type: 'debit',
        accountId: selectedAccountId,
        amount: numericPaidAmount,
        narration: `Paid to supplier ${supplierName}`,
      });

      journalEntries.push({
        type: 'credit',
        accountId: supplierAccountId,
        amount: numericPaidAmount,
        narration: `Payment for purchase invoice #${billNo}`,
      });
    }

    const formData = new FormData();

    formData.append('billNo', billNo);
    formData.append('invoiceDate', invoiceDate);
    formData.append('invoiceTime', invoiceTime);
    formData.append('supplierName', supplierName);
    formData.append('supplierPhone', supplierPhone);
    if (selectedSupplierType === 'party') {
      formData.append('partyId', selectedSupplierId);
    } else {
      formData.append('supplierId', selectedSupplier?._id || selectedSupplierId || '');
    }
    formData.append('totalAmount', moneyNumber(totalAmount));
    formData.append('discountPercent', discountPercent);
    formData.append('discountAmount', moneyNumber(discountAmount));
    formData.append('grandTotal', moneyNumber(grandTotal));
    formData.append('paidAmount', numericPaidAmount);
    formData.append('paymentType', paymentType);
    formData.append('accountId', selectedAccountId);
    attachments.forEach((file) => {
      if (file instanceof File) {
        formData.append('attachments', file);
      }
    });

    const keepAttachmentKeys = attachments
      .filter((file) => !(file instanceof File))
      .map((file) => file.key);

    formData.append('keepAttachmentKeys', JSON.stringify(keepAttachmentKeys));
    formData.append('items', JSON.stringify(validItems));
    formData.append('createJournal', 'true');
    formData.append('journalEntries', JSON.stringify(journalEntries));
    if (isOpeningPurchase) {
      formData.append('isOpening', true);
    }

    if (local) {
      if (isEdit || onlineUncertain.current) throw new Error('Verify the online invoice before re-entering it.');
      if (correction.id) {
        await submitInvoiceCorrection(correction, formData, true);
        clear();
        navigate('/offline', { replace: true });
        return false;
      }
      const issued = await saveLocalInvoice(offlineTicket, formData, true);
      savedLocalId.current = issued.source.id;
      clear();
    } else if (isEdit) {
      await purchaseInvoiceService.updatePurchaseInvoice(invoiceId, formData);
    } else {
      onlineUncertain.current = true;
      const result = await purchaseInvoiceService.addPurchaseInvoice(formData);
      onlineUncertain.current = false;
      result.warnings?.forEach(({ message }) => alert(message));

      clear();
    }

    return true;
  };
  const handleSaveAndClose = async () => {
    if (saveLoading || createInFlightRef.current) return;
    if (!isEdit) createInFlightRef.current = true;

    try {
      setSaveLoading(true);

      const saved = await savePurchaseInvoice();

      if (!saved) return;

      // ✅ Draft clear
      clear();

      // ✅ Form state بھی مکمل clear
      setBillNo('');

      setSupplierName('');
      setSupplierPhone('');

      setSelectedSupplierId('');
      setSelectedSupplierType('supplier');

      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);
      setShowSupplierAddOptions(false);

      setItems(Array.from({ length: 15 }, (_, i) => generateEmptyRow(i)));

      setDiscountPercent(0);
      setDiscountAmount(0);

      setPaidAmount(0);

      setPaymentType('cash');
      setSelectedAccountId('');
      setAccountError('');

      setAttachments([]);
      setModalAttachment(null);

      setIsOpeningPurchase(false);
      setOpeningPurchaseAmount(0);

      setShowHistory(false);
      setItemHistory([]);
      setSelectedProductId(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      navigate('/dashboard');
    } catch (err) {
      console.error('❌ Error saving invoice:', err?.response?.data || err.message);

      alert(
        err?.response?.data?.message || err?.response?.data?.error || err.message
      );
    } finally {
      if (!isEdit) createInFlightRef.current = false;
      setSaveLoading(false);
    }
  };
  const handleSaveAndNew = async () => {
    if (saveLoading || createInFlightRef.current) return;
    if (!isEdit) createInFlightRef.current = true;

    try {
      setSaveLoading(true);

      const saved = await savePurchaseInvoice();

      if (!saved) return;

      setBillNo('');

      setSupplierName('');
      setSupplierPhone('');

      setSelectedSupplierId('');
      setSelectedSupplierType('supplier');

      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);
      setShowSupplierAddOptions(false);

      setItems(Array.from({ length: 15 }, (_, i) => generateEmptyRow(i)));

      setDiscountPercent(0);
      setDiscountAmount(0);

      setPaidAmount(0);

      setPaymentType('cash');
      setSelectedAccountId('');
      setAccountError('');

      setAttachments([]);
      setModalAttachment(null);

      setIsOpeningPurchase(false);
      setOpeningPurchaseAmount(0);

      setShowHistory(false);
      setItemHistory([]);
      setSelectedProductId(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      setInvoiceDate(getBusinessDateInputValue());
      setInvoiceTime(getBusinessTimeInputValue());
    } catch (err) {
      console.error('❌ Error in Save & New:', err?.response?.data || err.message);

      alert(
        err?.response?.data?.message || err?.response?.data?.error || err.message
      );
    } finally {
      if (!isEdit) createInFlightRef.current = false;
      setSaveLoading(false);
    }
  };

  const handleUpdate = async () => {
    if (!canEditPurchases) {
      alert('You do not have permission to edit purchase invoices');
      return;
    }

    if (saveLoading) return;

    if (Number(paidAmount || 0) > 0 && !canPayPurchaseBill) {
      alert('You do not have permission to pay purchase bills');
      return;
    }

    const selectedSupplier =
      selectedSupplierType === 'supplier'
        ? suppliers.find((s) => s._id === selectedSupplierId || s.name === supplierName)
        : null;

    const selectedParty =
      selectedSupplierType === 'party'
        ? parties.find((p) => p._id === selectedSupplierId || p.name === supplierName)
        : null;

    const supplierAccountId =
      selectedSupplierType === 'supplier'
        ? selectedSupplier?.account || ''
        : selectedParty?.account || '';

    const journalEntries = [];

    if (paidAmount > 0 && selectedAccountId) {
      journalEntries.push({
        type: 'debit',
        accountId: selectedAccountId,
        amount: numericPaidAmount,
        narration: `Paid to supplier ${supplierName}`,
      });

      journalEntries.push({
        type: 'credit',
        accountId: supplierAccountId,
        amount: numericPaidAmount,
        narration: `Payment for purchase invoice #${billNo}`,
      });
    }

    const formData = new FormData();

    formData.append('billNo', billNo);
    formData.append('invoiceDate', invoiceDate);
    formData.append('invoiceTime', invoiceTime);
    formData.append('supplierName', supplierName);
    formData.append('supplierPhone', supplierPhone);

    if (selectedSupplierType === 'party') {
      formData.append('partyId', selectedSupplierId);
    } else {
      formData.append('supplierId', selectedSupplier?._id || selectedSupplierId || '');
    }

    formData.append('totalAmount', totalAmount);
    formData.append('discountPercent', discountPercent);
    formData.append('discountAmount', discountAmount);
    formData.append('grandTotal', grandTotal);
    formData.append('paidAmount', numericPaidAmount);
    formData.append('paymentType', paymentType);
    formData.append('accountId', selectedAccountId);

    attachments.forEach((file) => {
      if (file instanceof File) {
        formData.append('attachments', file);
      }
    });

    const keepAttachmentKeys = attachments
      .filter((file) => !(file instanceof File))
      .map((file) => file.key);

    formData.append('keepAttachmentKeys', JSON.stringify(keepAttachmentKeys));
    formData.append('items', JSON.stringify(validItems));
    formData.append('createJournal', 'true');
    formData.append('journalEntries', JSON.stringify(journalEntries));

    if (isOpeningPurchase) {
      formData.append('isOpening', true);
    }

    try {
      setSaveLoading(true);

      await purchaseInvoiceService.updatePurchaseInvoice(invoiceId, formData);

      alert(t('alerts.invoiceUpdated'));
      clear();
      navigate('/dashboard');
    } catch (err) {
      console.error('❌ Error updating invoice:', err?.response?.data || err.message);

      alert(
        err?.response?.data?.message ||
          err?.response?.data?.error ||
          t('alerts.invoiceUpdateFailed')
      );
    } finally {
      setSaveLoading(false);
    }
  };

  const handleClear = async () => {
    if (isEdit && invoiceId) {
      const invoice = await purchaseInvoiceService.getPurchaseInvoiceById(invoiceId);

      setBillNo(invoice.billNo || '');

      setInvoiceDate(getBusinessDateInputValue(invoice.invoiceDate) || '');
      setInvoiceTime(invoice.invoiceTime || '');

      setSupplierName(invoice.supplierName || '');
      setSupplierPhone(invoice.supplierPhone || '');

      if (invoice.partyId) {
        setSelectedSupplierType('party');
        setSelectedSupplierId(invoice.partyId?._id || invoice.partyId || '');
      } else {
        setSelectedSupplierType('supplier');
        setSelectedSupplierId(invoice.supplier?._id || invoice.supplier || '');
      }

      setDiscountPercent(Number(invoice.discountPercent || 0));
      setDiscountAmount(Number(invoice.discountAmount || 0));

      setPaidAmount(Number(invoice.paidAmount || 0));

      setPaymentType(invoice.paymentType || 'credit');

      setSelectedAccountId(invoice.accountId?._id || invoice.accountId || '');

      setAccountError('');

      const openingMode =
        invoice.isOpening === true ||
        invoice.billNo === 'OPENING' ||
        (invoice.items || []).length === 0;

      setIsOpeningPurchase(openingMode);

      setOpeningPurchaseAmount(
        openingMode ? Number(invoice.grandTotal || invoice.totalAmount || 0) : 0
      );

      const loadedItems = (invoice.items || []).map((item, index) => {
        const product =
          typeof item.productId === 'object'
            ? item.productId
            : products.find((p) => p._id === item.productId);

        return {
          itemNo: index + 1,
          productId: product?._id || item.productId || '',
          search: product?.name || item.name || '',
          name: product?.name || item.name || '',
          description: product?.description || item.description || '',
          cost: Number(item.salePrice ?? product?.salePrice ?? product?.unitCost ?? 0),
          rate: Number(item.price || 0),
          quantity: Number(item.quantity || 1),
          amount: Number(item.total ?? getPurchaseLineAmount(item.quantity, item.price)),
        };
      });

      const emptyRows = Array.from({ length: 10 }, (_, i) =>
        generateEmptyRow(loadedItems.length + i)
      );

      setItems([...loadedItems, ...emptyRows]);

      setAttachments(invoice.attachments || []);

      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);
      setShowSupplierAddOptions(false);

      setShowHistory(false);
      setItemHistory([]);
      setSelectedProductId(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      return;
    }

    clear();

    setBillNo('');

    setSupplierName('');
    setSupplierPhone('');

    setSelectedSupplierId('');
    setSelectedSupplierType('supplier');

    setSupplierSuggestions([]);
    setSelectedSupplierIndex(-1);
    setShowSupplierAddOptions(false);

    setItems(Array.from({ length: 15 }, (_, i) => generateEmptyRow(i)));

    setDiscountPercent(0);
    setDiscountAmount(0);

    setPaidAmount(0);

    setPaymentType('cash');
    setSelectedAccountId('');
    setAccountError('');

    setAttachments([]);
    setModalAttachment(null);

    setIsOpeningPurchase(false);
    setOpeningPurchaseAmount(0);

    setShowHistory(false);
    setItemHistory([]);
    setSelectedProductId(null);

    setInvoiceDate(getBusinessDateInputValue());
    setInvoiceTime(getBusinessTimeInputValue());

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saveLoading || createInFlightRef.current) return;
    if (local && isEdit) return;
    if (!isEdit) {
      createInFlightRef.current = true;
      setSaveLoading(true);
      try {
        if (await savePurchaseInvoice()) {
          alert(t('alerts.invoiceSaved'));
          navigate('/dashboard');
        }
      } catch (err) {
        alert(err?.response?.data?.message || err.message || t('alerts.invoiceSaveFailed'));
      } finally {
        createInFlightRef.current = false;
        setSaveLoading(false);
      }
      return;
    }

    if (!billNo || billNo.trim() === '') {
      alert(t('alerts.billRequired'));
      return;
    }

    if (paidAmount > 0 && (!selectedAccountId || selectedAccountId.trim() === '')) {
      alert(t('alerts.selectAccount'));

      document.querySelector('select[name="selectedAccountId"]')?.focus();

      return;
    }

    const selectedSupplier = suppliers.find((s) => s.name === supplierName);
    const supplierAccountId = selectedSupplier?.account || '';

    if (validItems.length === 0) {
      alert(t('alerts.addProduct'));
      return;
    }

    const journalEntries = [];
    if (paidAmount > 0 && selectedAccountId) {
      journalEntries.push({
        type: 'debit',
        accountId: selectedAccountId,
        amount: numericPaidAmount,
        narration: `Paid to supplier ${supplierName}`,
      });

      journalEntries.push({
        type: 'credit',
        accountId: supplierAccountId,
        amount: numericPaidAmount,
        narration: `Payment for purchase invoice #${billNo}`,
      });
    }

    const formData = new FormData();
    formData.append('billNo', billNo);
    formData.append('invoiceDate', invoiceDate);
    formData.append('invoiceTime', invoiceTime);
    formData.append('supplierName', supplierName);
    formData.append('supplierPhone', supplierPhone);
    if (selectedSupplierType === 'party') {
      formData.append('partyId', selectedSupplierId);
    } else {
      formData.append('supplierId', selectedSupplier?._id || selectedSupplierId || '');
    }
    formData.append('totalAmount', totalAmount);
    formData.append('discountPercent', discountPercent);
    formData.append('discountAmount', discountAmount);
    formData.append('grandTotal', grandTotal);
    formData.append('paidAmount', numericPaidAmount);
    formData.append('paymentType', paymentType);
    formData.append('accountId', selectedAccountId);
    attachments.forEach((file) => {
      if (file instanceof File) {
        formData.append('attachments', file);
      }
    });

    const keepAttachmentKeys = attachments
      .filter((file) => !(file instanceof File))
      .map((file) => file.key);

    formData.append('keepAttachmentKeys', JSON.stringify(keepAttachmentKeys));
    formData.append('items', JSON.stringify(validItems));
    formData.append('createJournal', 'true');
    formData.append('journalEntries', JSON.stringify(journalEntries));

    try {
      await purchaseInvoiceService.updatePurchaseInvoice(invoiceId, formData);
      alert(t('alerts.invoiceUpdated'));

      navigate('/dashboard');
    } catch (err) {
      console.error('❌ Error saving invoice:', err?.response?.data || err.message);

      alert(t('alerts.invoiceSaveFailed'));
    }
  };

  const buildPurchasePrintPayload = () => {
    const itemsForPrint = isOpeningPurchase ? [] : serializePurchaseItems(items, { includeDetails: true });

    const status =
      Number(paidAmount || 0) >= Number(grandTotal || 0)
        ? 'Paid'
        : Number(paidAmount || 0) > 0
          ? 'Partial'
          : 'Unpaid';

    return {
      lang: getCurrentLanguage(),
      invoiceDate,
      invoiceTime,
      billNo,
      supplierName: supplierName || '-',
      supplierPhone,
      items: itemsForPrint,
      totalAmount,
      discountPercent,
      discountAmount: finalDiscount,
      grandTotal,
      paidAmount: numericPaidAmount,
      paymentType,
      status,
    };
  };

  useEffect(() => {
    if (!correctionDraft) return;
    const { payload, businessDate, options } = correctionDraft;
    const records = options.suppliers;
    // The saved counterparty may be a supplier or a Trading Party; keep its original type.
    const party = (options.parties || []).find(({ _id }) => _id === payload.partyId);
    const selected = party || records.find(({ _id }) => _id === payload.partyId);
    setSuppliers(records);
    setParties(options.parties || []);
    setAccounts(options.paymentAccounts);
    setProducts(options.products);
    setSelectedSupplierType(party ? 'party' : 'supplier');
    setSelectedSupplierId(payload.partyId);
    setSupplierName(selected?.name || '');
    setSupplierPhone(selected?.phone || '');
    setInvoiceDate(businessDate);
    setBillNo(payload.supplierReference || '');
    setDiscountAmount(payload.discountAmount || 0);
    setDiscountPercent(payload.discountPercent || 0);
    setPaidAmount(payload.paidAmount || 0);
    setPaymentType(payload.paymentType || 'credit');
    setSelectedAccountId(payload.paymentAccountId || '');
    setItems(payload.items.map((line, index) => {
      const product = options.products.find(({ _id }) => _id === line.productId);
      return { ...line, itemNo: index + 1, name: product?.name || '', search: product?.name || '',
        uom: product?.unit || '', rate: line.price, cost: line.salePrice ?? product?.salePrice ?? 0, amount: line.total ?? getPurchaseLineAmount(line.quantity, line.price) };
    }));
  }, [correctionDraft]);

  const handlePrint = async () => {
    if (local) {
      try { await localPreview.open(savedLocalId.current, { autoPrint: true }); }
      catch (error) { alert(error.message); }
      return;
    }
    await openBackendPrintWindow({
      url: `${API}/api/print/purchase-preview`,
      method: 'POST',
      body: buildPurchasePrintPayload(),
    });
  };

  const handleDownloadPDF = async () => {
    if (pdfLoading) return;

    try {
      setPdfLoading(true);
      if (local) {
        await renderSavedLocalInvoice(savedLocalId.current, getCurrentLanguage());
        return;
      }

      await downloadBackendPdf({
        url: `${API}/api/print/purchase-pdf`,
        method: 'POST',
        body: buildPurchasePrintPayload(),
        fileName: `PurchaseInvoice-${billNo || 'Preview'}.pdf`,
      });
    } catch (error) {
      alert(error.message || t('alerts.pdfFailed'));
    } finally {
      setPdfLoading(false);
    }
  };

  const renderPurchaseHistoryContent = () => {
    if (loadingHistory) {
      return <p className="text-xs text-gray-500">{t('common.loading')}</p>;
    }

    if (itemHistory.length === 0) {
      return <p className="text-xs text-gray-500">{t('sales.noHistory')}</p>;
    }

    return (
      <div className="space-y-2 text-xs max-h-40 overflow-auto md:max-h-none">
        {itemHistory.map((record, index) => (
          <div key={index} className="border rounded p-2 bg-white shadow-sm">
            <p className="font-semibold">{record.supplierName}</p>
            <p>
              {t('date')}: {formatBusinessDateForDisplay(record.invoiceDate)}
            </p>
            <p>
              {t('rate')}: {formatMoneyDisplay(record.price)}
            </p>
            <p>
              {t('qty')}: {record.quantity}
            </p>
          </div>
        ))}
      </div>
    );
  };

  return (
    <>
      {editLoading && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/20">
          <div className="rounded-lg bg-white px-6 py-4 shadow-xl font-semibold">
            Purchase Invoice Loading...
          </div>
        </div>
      )}
      <form onSubmit={handleSubmit} className="purchase-invoice-form max-w-7xl mx-auto p-6 bg-white rounded shadow">
        <InvoiceCorrectionNotice correction={correction} />
        {localPreview.modal}
        <div className="pi-shell grid grid-cols-12 gap-6">
          {/* 🧾 Main Invoice Section */}
          <div className={showHistory ? 'col-span-12 md:col-span-10' : 'col-span-12'}>
            <div id="print-section">
              <div className="pi-heading flex justify-between items-center mb-4">
                <h2 className="text-xl font-semibold">
                  📦
                  <span className="md:hidden">Purchase</span>
                  <span className="hidden md:inline">{t('purchase.invoice')}</span>
                </h2>

                <div className="flex gap-2">
                  {/* 🔍 Find Invoice */}
                  <button
                    type="button"
                    onClick={() => setShowSearchModal(true)}
                    className="bg-gray-700 text-white px-3 py-1 rounded text-sm"
                  >
                    🔍
                    <span className="md:hidden">Find</span>
                    <span className="hidden md:inline">{t('findInvoice')}</span>
                  </button>

                  {/* 📊 History */}
                  <button
                    type="button"
                    onClick={async () => {
                      if (showHistory) {
                        setShowHistory(false);
                        return;
                      }

                      if (!selectedProductId) return;

                      setLoadingHistory(true);

                      const history =
                        await purchaseInvoiceService.getItemPurchaseHistory(selectedProductId);

                      setItemHistory(history);
                      setShowHistory(true);
                      setLoadingHistory(false);
                    }}
                    className="bg-blue-600 text-white px-3 py-1 rounded text-sm"
                  >
                    {showHistory ? (
                      t('hide')
                    ) : (
                      <>
                        <span className="md:hidden">{t('purchase.previous')}</span>
                        <span className="hidden md:inline">{t('sales.previous')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* 🔹 All 5 fields in ONE ROW – Sales Style */}
              <div className="pi-fields grid grid-cols-12 gap-2 items-start mb-4">
                {/* Supplier Name – wide */}
                <div className="col-span-4 relative">
                  <input
                    type="text"
                    value={supplierName}
                    onChange={handleSupplierInput}
                    onKeyDown={handleSupplierKeyDown}
                    className="border px-2 py-1 h-9 w-full text-sm"
                    placeholder={t('supplier.supplier')}
                    autoComplete="off"
                  />

                  {supplierSuggestions.length > 0 && (
                    <ul
                      className="absolute left-0 right-0 bg-white border mt-1 max-h-40 overflow-auto shadow-lg"
                      style={{ zIndex: 9999 }}
                    >
                      {supplierSuggestions.map((s, i) => (
                        <li
                          key={i}
                          onMouseDown={() =>
                            handleSupplierSelect(s.name, s.phone, s._id, s.selectType)
                          }
                          className={`px-2 py-2 cursor-pointer ${
                            selectedSupplierIndex === i ? 'bg-blue-100 font-bold' : ''
                          }`}
                        >
                          {s.name} {s.badge === 'Party' ? '🟣 Party' : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                  {showSupplierAddOptions &&
                    supplierSuggestions.length === 0 &&
                    supplierName.trim() !== '' && (
                      <ul
                        className="absolute left-0 right-0 bg-white border mt-1 shadow-lg"
                        style={{ zIndex: 9999 }}
                      >
                        <li
                          onPointerDown={(e) => {
                            e.preventDefault();
                            quickAddSupplier(supplierName);
                          }}
                          className="px-3 py-2 cursor-pointer
             bg-gradient-to-r from-green-50 to-green-100
             hover:from-green-100 hover:to-green-200
             text-green-700 font-semibold
             rounded-t-md transition-all duration-150"
                        >
                          ➕ <span className="font-bold">{t('supplier.addNew')}</span> "
                          {supplierName}"
                        </li>

                        <li
                          onPointerDown={(e) => {
                            e.preventDefault();
                            setSupplierFormName(supplierName);
                            setShowSupplierAddOptions(false);
                            setSupplierSuggestions([]);
                            setShowSupplierForm(true);
                          }}
                          className="px-3 py-2 cursor-pointer
             bg-gradient-to-r from-blue-50 to-blue-100
             hover:from-blue-100 hover:to-blue-200
             text-blue-700 font-medium
             rounded-b-md transition-all duration-150"
                        >
                          📝 <span className="font-semibold">{t('supplier.addDetails')}</span>
                        </li>
                      </ul>
                    )}
                </div>

                {/* Phone */}
                <div className="col-span-3">
                  <input
                    id="supplier-phone"
                    type="text"
                    value={supplierPhone}
                    onChange={(e) => setSupplierPhone(e.target.value)}
                    className="border px-2 py-1 h-9 w-full text-sm"
                    placeholder={t('phone')}
                  />
                </div>

                {/* Bill No */}
                <div className="col-span-2">
                  <input
                    type="text"
                    value={billNo}
                    onChange={(e) => setBillNo(e.target.value)}
                    className="border px-2 py-1 h-8 w-full text-sm"
                    placeholder={t('billNo')}
                  />
                </div>

                {/* Date */}
                <div className="col-span-2">
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="border px-2 py-1 h-8 w-full text-sm"
                  />
                </div>

                {/* Time */}
                <div className="col-span-1">
                  <input
                    type="text"
                    value={invoiceTime}
                    onChange={(e) => setInvoiceTime(e.target.value)}
                    className="border px-2 py-1 h-8 w-full text-sm"
                    placeholder={t('time')}
                  />
                </div>
              </div>

              {isEdit && <input type="hidden" value={invoiceId} />}

              {/* PurchaseInvoice Table */}
              {isOpeningPurchase && (
                <div className="mb-2 px-3 py-2 rounded bg-yellow-100 border border-yellow-300 text-yellow-800 text-sm font-semibold">
                  ⚠️ Opening Purchase Entry
                </div>
              )}

              {isOpeningPurchase && (
                <div className="mb-3 p-3 border rounded bg-blue-50">
                  <label className="block text-sm font-semibold mb-2">
                    Opening Purchase Amount
                  </label>

                  <input
                    type="text"
                    inputMode="decimal"
                    value={openingPurchaseAmount}
                    onChange={(e) => setOpeningPurchaseAmount(e.target.value)}
                    className="border px-3 py-2 w-64 rounded no-spinner"
                  />
                </div>
              )}
              {!isOpeningPurchase && (
                <InvoiceTable
                  items={items}
                  setItems={setItems}
                  products={products}
                  handleQtyRateChange={handleQtyRateChange}
                  clearOnFocus={clearOnFocus}
                  mode="purchase"
                  onProductChange={handleProductHistory}
                />
              )}

              {/* 🔹 Totals + Buttons – Sales Style */}
              <div className="pi-summary bg-gray-100 p-4 rounded mt-6">
                <div className="pi-summary-grid grid grid-cols-12 gap-6 items-start">
                  {/* LEFT SIDE */}
                  <div className="pi-left col-span-8 flex flex-col gap-4">
                    {/* TOP ROW — Discount / Paid / File */}
                    <div className="pi-payment flex gap-3 items-center flex-wrap">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder={t('discountPercent')}
                        value={discountPercent === 0 ? '' : discountPercent}
                        onChange={(e) => {
                          setDiscountPercent(+e.target.value || 0);
                          setDiscountAmount(0);
                        }}
                        className="hidden md:block border px-2 py-0 text-sm h-8 w-28 appearance-none"
                      />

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
                        className="border px-2 py-0 text-sm h-8 w-24 appearance-none"
                      />

                      {canPayPurchaseBill && (
                        <>
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder={t('paid')}
                            value={paidAmount === 0 ? '' : paidAmount}
                            onChange={(e) => {
                              const value = sanitizeMoneyInput(e.target.value);
                              if (value !== null) setPaidAmount(value);
                            }}
                            className="border px-2 py-0 text-sm h-8 w-24 appearance-none"
                          />

                          <select
                            value={paymentType}
                            onChange={(e) => setPaymentType(e.target.value)}
                            className="border px-2 py-1 h-8 text-sm cursor-pointer"
                          >
                            <option value="cash">{t('payment.cash')}</option>
                            <option value="cheque">{t('payment.cheque')}</option>
                            <option value="online">{t('payment.online')}</option>
                          </select>

                          <select
                            name="selectedAccountId"
                            value={selectedAccountId}
                            onChange={(e) => {
                              setSelectedAccountId(e.target.value);

                              if (e.target.value) {
                                setAccountError('');
                              }
                            }}
                            disabled={moneyNumber(paidAmount) === 0}
                            className={`px-2 py-1 h-8 w-28 text-sm cursor-pointer border ${
                              accountError ? 'border-red-500 bg-red-50' : 'border-gray-300'
                            }`}
                          >
                            <option value="">{t('alerts.selectAccount')}</option>

                            {accounts.map((acc) => (
                              <option key={acc._id} value={acc._id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>

                          {accountError && (
                            <p className="text-red-600 text-xs mt-1">{accountError}</p>
                          )}
                        </>
                      )}

                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          hidden
                          accept="image/jpeg,image/jpg,image/png,image/webp,application/pdf"
                          onChange={handleFileChange}
                        />

                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={attachments.length >= 3}
                          className={`hidden md:inline-block px-3 py-1.5 rounded-lg text-sm shadow ${
                            attachments.length >= 3
                              ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                              : 'bg-blue-600 text-white hover:bg-blue-700'
                          }`}
                        >
                          📎 Add Files ({attachments.length}/3)
                        </button>

                        {attachments.map((file, index) => {
                          const isNewFile = file instanceof File;
                          const fileUrl = isNewFile
                            ? URL.createObjectURL(file)
                            : file.fullUrl || file.url || '';

                          return (
                            <div
                              key={file.key || index}
                              className="flex items-center gap-2 bg-gray-100 px-3 py-1 rounded-xl text-xs"
                            >
                              <span className="text-blue-600">📎 File {index + 1}</span>

                              {fileUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setModalAttachment({
                                      url: fileUrl,
                                      type: file.type || '',
                                    })
                                  }
                                  className="text-green-600 underline"
                                >
                                  👁 View
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(t('alerts.removeAttachment'))) {
                                    setAttachments((prev) => prev.filter((_, i) => i !== index));

                                    if (fileInputRef.current) {
                                      fileInputRef.current.value = '';
                                    }
                                  }
                                }}
                                className="text-red-500"
                              >
                                ✕
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* SECOND ROW — Buttons */}
                    <div className="pi-actions flex flex-wrap gap-3 mt-2 md:mt-8">
                      {isEdit && canEditPurchases ? (
                        <>
                        <button
                          type="button"
                          onClick={handleUpdate}
                          disabled={saveLoading}
                          className={`pi-save pi-update text-white px-4 py-2 rounded ${
                            saveLoading
                              ? 'bg-gray-400 cursor-not-allowed'
                              : 'bg-orange-600 hover:bg-orange-700'
                          }`}
                        >
                          {saveLoading ? '⏳ Updating...' : `🔁 ${t('updateClose')}`}
                        </button>
                        {canDeletePurchases && invoiceId && (
                          <button
                            type="button"
                            title="Delete Purchase Invoice"
                            aria-label="Delete Purchase Invoice"
                            onClick={handleDeletePurchaseInvoice}
                            disabled={deleteLoading}
                            className="w-8 h-8 flex items-center justify-center rounded bg-red-500 text-white hover:bg-red-600 disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            ✕
                          </button>
                        )}
                        </>
                      ) : (
                        !isEdit &&
                        canCreatePurchases && (
                          <>
                            <button
                              type="button"
                              onClick={handleSaveAndClose}
                              disabled={saveLoading}
                              className={`pi-save text-white px-2 py-1 md:px-4 md:py-2 text-xs md:text-sm rounded ${
                                saveLoading
                                  ? 'bg-gray-400 cursor-not-allowed'
                                  : 'bg-green-600 hover:bg-green-700'
                              }`}
                            >
                              {saveLoading ? (
                                '⏳ Saving...'
                              ) : (
                                <>
                                  <span className="md:hidden">{t('saveClose')}</span>
                                  <span className="hidden md:inline">💾 {t('saveClose')}</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={handleSaveAndNew}
                              disabled={saveLoading}
                              className={`pi-save text-white px-2 py-1 md:px-4 md:py-2 text-xs md:text-sm rounded ${
                                saveLoading
                                  ? 'bg-gray-400 cursor-not-allowed'
                                  : 'bg-blue-600 hover:bg-blue-700'
                              }`}
                            >
                              {saveLoading ? (
                                '⏳ Saving...'
                              ) : (
                                <>
                                  <span className="md:hidden">{t('saveNew')}</span>
                                  <span className="hidden md:inline">📄 {t('saveNew')}</span>
                                </>
                              )}
                            </button>
                          </>
                        )
                      )}

                      <button
                        type="button"
                        onClick={handleClear}
                        title={isEdit ? t('common.revert') : t('clear')}
                        aria-label={isEdit ? t('common.revert') : t('clear')}
                        className="bg-gray-500 text-white px-2 py-1 md:px-4 md:py-2 rounded"
                      >
                        <span className="md:hidden">🧹</span>
                        <span className="hidden md:inline">
                          {isEdit ? t('common.revert') : t('clear')}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={printLoading || saveLoading}
                        title={t('print')}
                        aria-label={t('print')}
                        onClick={async () => {
                          if (printLoading || saveLoading) return;

                          try {
                            setPrintLoading(true);

                            await new Promise((resolve) => setTimeout(resolve, 150));

                            await handlePrint();
                          } catch (err) {
                            console.error('❌ Print failed:', err);

                            alert('Purchase invoice print failed');
                          } finally {
                            setTimeout(() => {
                              setPrintLoading(false);
                            }, 500);
                          }
                        }}
                        className={`text-white px-2 py-1 md:px-4 md:py-2 rounded ${
                          printLoading
                            ? 'bg-gray-400 cursor-not-allowed'
                            : 'bg-purple-600 hover:bg-purple-700'
                        }`}
                      >
                        {printLoading ? (
                          '⏳ Printing...'
                        ) : (
                          <>
                            <span className="md:hidden">🖨</span>
                            <span className="hidden md:inline">🖨 {t('print')}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={pdfLoading}
                        onClick={handleDownloadPDF}
                        title={t('pdf')}
                        aria-label={t('pdf')}
                        className={`text-white px-2 py-1 md:px-4 md:py-2 rounded ${
                          pdfLoading ? 'bg-gray-400 cursor-not-allowed' : 'bg-indigo-600'
                        }`}
                      >
                        <span className="md:hidden">📄</span>
                        <span className="hidden md:inline">📄 {t('pdf')}</span>
                      </button>

                      {/* Mobile attachment button; desktop keeps the full "Add Files" button */}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={attachments.length >= 3}
                        title={`Add Files (${attachments.length}/3)`}
                        aria-label={`Add Files (${attachments.length}/3)`}
                        className={`md:hidden rounded ${
                          attachments.length >= 3
                            ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                            : 'bg-blue-600 text-white'
                        }`}
                      >
                        📎<span className="pi-count">{attachments.length}/3</span>
                      </button>
                    </div>
                  </div>

                  {/* RIGHT SIDE — Totals */}
                  <div className="pi-totals col-span-4 text-right space-y-1 text-sm">
                    <p>
                      {t('total')}: {formatMoneyDisplay(totalAmount)}
                    </p>
                    <p>
                      {t('discount')}: {formatMoneyDisplay(finalDiscount)}
                    </p>
                    <p className="text-lg font-bold">
                      {t('netTotal')}: {formatMoneyDisplay(grandTotal)}
                    </p>
                    <p>
                      {t('paid')}: {formatMoneyDisplay(numericPaidAmount)}
                    </p>
                    <p className="text-red-600 font-semibold">
                      {t('remaining')}: {formatMoneyDisplay(grandTotal - numericPaidAmount)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
          {/* 📊 History Panel */}
          {showHistory && (
            <div className="hidden md:block md:col-span-2 bg-gray-50 border rounded p-3 h-fit">
              <div className="flex justify-between items-center mb-3">
                <h3 className="font-semibold text-sm">📊 {t('inventory.stockHistory')}</h3>
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="text-red-500 text-xs"
                >
                  {t('hide')}
                </button>
              </div>

              {renderPurchaseHistoryContent()}
            </div>
          )}
        </div>
      </form>
      {showHistory && (
        <div className="fixed bottom-24 left-1/2 z-50 w-[94%] max-w-md -translate-x-1/2 pointer-events-none md:hidden">
          <div className="bg-white border rounded-lg shadow-xl p-3 pointer-events-auto">
            <div className="flex justify-between items-center mb-2">
              <h3 className="font-semibold text-sm">{t('purchase.previous')}</h3>

              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="text-red-500 text-sm"
              >
                ×
              </button>
            </div>

            {renderPurchaseHistoryContent()}
          </div>
        </div>
      )}
      {showSearchModal && (
        <PurchaseInvoiceSearchModal
          onClose={() => setShowSearchModal(false)}
          onSelect={(invoice) => {
              setShowSearchModal(false);
              if (local) {
                void localPreview.open(invoice._id).catch((error) => alert(error.message));
                return;
              }

            // 🔥 Update mode activate
            setIsEdit(true);
            setInvoiceId(invoice._id);

            setBillNo(invoice.billNo);
            setInvoiceDate(getBusinessDateInputValue(invoice.invoiceDate));
            setInvoiceTime(invoice.invoiceTime || '');

            setSupplierName(invoice.supplierName);
            setSupplierPhone(invoice.supplierPhone);

            setDiscountPercent(invoice.discountPercent || 0);
            setDiscountAmount(invoice.discountAmount || 0);
            setPaidAmount(invoice.paidAmount || 0);
            setPaymentType(invoice.paymentType || 'cash');
            setSelectedAccountId(invoice.accountId || '');
            const openingMode =
              invoice.isOpening === true ||
              invoice.billNo === 'OPENING' ||
              (invoice.items || []).length === 0;

            setIsOpeningPurchase(openingMode);
            setOpeningPurchaseAmount(
              openingMode ? Number(invoice.grandTotal || invoice.totalAmount || 0) : 0
            );

            // 🔥 Items load کریں
            const loadedItems = (invoice.items || []).map((item, index) => {
              const product =
                typeof item.productId === 'object'
                  ? item.productId
                  : products.find((p) => p._id === item.productId);

              return {
                itemNo: index + 1,
                productId: product?._id || item.productId || '',
                search: product?.name || '',
                name: product?.name || '',
                description: product?.description || '',
                cost: Number(item.salePrice ?? product?.salePrice ?? 0),
                rate: Number(item.price ?? 0),
                quantity: Number(item.quantity ?? 1),
                amount: Number(item.total ?? getPurchaseLineAmount(item.quantity, item.price)),
              };
            });

            const emptyRows = Array.from({ length: 10 }, (_, i) => ({
              itemNo: loadedItems.length + i + 1,
              search: '',
              productId: '',
              name: '',
              description: '',
              cost: 0,
              quantity: 1,
              rate: 0,
              amount: 0,
            }));

            setItems([...loadedItems, ...emptyRows]);
          }}
        />
      )}
      {showSupplierForm && (
        <SupplierForm
          initialData={{ name: supplierFormName }}
          onSubmit={async (data) => {
            if (local) return;
            try {
              const res = await fetch(`${API}/api/suppliers`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(data),
              });

              const newSupplier = await res.json();

              if (!res.ok) {
                alert(newSupplier.message || 'Supplier add failed');
                return;
              }

              setSupplierName(newSupplier.name || '');
              setSupplierPhone(newSupplier.phone || '');

              setSelectedSupplierId(newSupplier._id || '');
              setSelectedSupplierType('supplier');

              setSuppliers((previousSuppliers) => {
                const exists = previousSuppliers.some(
                  (supplier) => String(supplier?._id) === String(newSupplier?._id)
                );

                if (exists) {
                  return previousSuppliers.map((supplier) =>
                    String(supplier?._id) === String(newSupplier?._id)
                      ? { ...supplier, ...newSupplier }
                      : supplier
                  );
                }

                return [...previousSuppliers, newSupplier].sort((a, b) =>
                  String(a?.name || '').localeCompare(String(b?.name || ''))
                );
              });

              purchaseInvoiceService.invalidatePurchaseInvoiceFormOptionsSections(['suppliers']);

              setShowSupplierForm(false);

              // ✅ Cursor item search میں
              setTimeout(() => {
                const firstItemInput = document.querySelector(
                  'input[placeholder="Search Item..."]'
                );
                firstItemInput?.focus();
              }, 0);
            } catch (err) {
              console.error(err);
              alert(t('alerts.supplierAddFailed'));
            }
          }}
          onCancel={() => {
            setShowSupplierForm(false);
            setShowSupplierAddOptions(false);
          }}
        />
      )}
      <AttachmentViewerModal
        attachment={modalAttachment}
        onClose={() => setModalAttachment(null)}
      />
    </>
  );
};

export default PurchaseInvoiceForm;
