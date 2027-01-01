import React, { useState, useEffect, useRef, useCallback } from 'react';
import { formatMoneyDisplay } from '../utils/money';
import {
  createPurchaseReturn,
  updatePurchaseReturn,
  getPurchaseReturnById,
  deletePurchaseReturn,
} from '../services/purchaseReturnService';
import purchaseInvoiceService from '../services/purchaseInvoiceService';
import { useNavigate, useParams } from 'react-router-dom';
import './TradingReturnMobile.css';
import ProductDropdown from './ProductDropdown';
import PurchaseInvoiceSearchModal from './PurchaseInvoiceSearchModal';
import AttachmentViewerModal from './AttachmentViewerModal';
import { t } from '../i18n/i18n';
import { localInvoiceOptions, tradingLocal, useLocalInvoicePreview, useTradingLocal } from '../offline/tradingData';
import useFormPersist from '../hooks/useFormPersist';
import { hasPermission } from '../utils/permissionHelper';
import {
  formatBusinessDateForDisplay,
  getBusinessDateInputValue,
  getBusinessTimeInputValue,
} from '../utils/localDateTime';

const DISCOUNTED_PURCHASE_RULE = 'trading-purchase-gross-discount-v2';

const PurchaseReturnForm = ({ token }) => {
  const local = useTradingLocal();
  const ticket = useRef(null);
  const saving = useRef(false);
  const preview = useLocalInvoicePreview();
  const [source, setSource] = useState(null);
  const getCurrentTime = () => getBusinessTimeInputValue();

  const { id } = useParams();
  const navigate = useNavigate();
  const canViewPurchaseReturns = hasPermission('purchase_returns.view');
  const canCreatePurchaseReturns = hasPermission('purchase_returns.create');
  const canEditPurchaseReturns = hasPermission('purchase_returns.edit');
  const canDeletePurchaseReturns = hasPermission('purchase_returns.delete');
  const scrollRef = useRef();
  const fileInputRef = useRef(null);
  const didLoadEditRef = useRef(false);
  const deleteInFlightRef = useRef(false);

  const [productList, setProductList] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [parties, setParties] = useState([]);
  const [selectedSupplierType, setSelectedSupplierType] = useState('supplier');
  const [supplierSuggestions, setSupplierSuggestions] = useState([]);
  const [selectedSupplierIndex, setSelectedSupplierIndex] = useState(-1);

  const [items, setItems] = useState([]);
  const [billNo, setBillNo] = useState('');
  const [returnDate, setReturnDate] = useState(getBusinessDateInputValue());
  const [returnTime, setReturnTime] = useState(getCurrentTime());
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [returnMethod, setReturnMethod] = useState('adjust');
  const [accountId, setAccountId] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [modalAttachment, setModalAttachment] = useState(null);
  const [paymentType, setPaymentType] = useState('cash');
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [originalInvoiceId, setOriginalInvoiceId] = useState('');
  const [linkedReturnNet, setLinkedReturnNet] = useState(null);
  const [isOpeningReturn, setIsOpeningReturn] = useState(false);
  const [openingReturnAmount, setOpeningReturnAmount] = useState(0);
  const [loadedReturnId, setLoadedReturnId] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  // 📊 Purchase History
  const [selectedProductId, setSelectedProductId] = useState('');
  const [itemHistory, setItemHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const blankRow = () => ({
    productId: '',
    name: '',
    quantity: '',
    price: '',
    total: '',
  });

  useEffect(() => {
    setItems(Array.from({ length: 20 }, () => blankRow()));
  }, []);

  // 🔁 Populate (Edit Mode)
  const populateForm = useCallback(
    (data) => {
      setOriginalInvoiceId(data.originalInvoiceId || '');
      setLinkedReturnNet(data.accountingRuleVersion === DISCOUNTED_PURCHASE_RULE ? Number(data.totalAmount) : null);
      setBillNo(data.billNo || '');
      setSupplierName(data.supplierName || '');
      setSupplierPhone(data.supplierPhone || '');
      setSupplierId(data.partyId?._id || data.partyId || data.supplier?._id || data.supplier || '');

      if (data.partyId) {
        setSelectedSupplierType('party');
      } else {
        setSelectedSupplierType('supplier');
      }
      setReturnDate(getBusinessDateInputValue(data.returnDate) || '');
      setReturnTime(data.returnTime || '');
      setNotes(data.notes || '');
      setReturnMethod(data.paymentType ? 'cash' : 'adjust');
      setPaymentType(data.paymentType || 'cash');
      setAccountId(data.accountId || '');
      const openingMode =
        data.isOpening === true || data.billNo === 'OPENING' || (data.items || []).length === 0;

      setIsOpeningReturn(openingMode);
      setOpeningReturnAmount(openingMode ? Number(data.totalAmount || 0) : 0);

      setAttachments(data.attachments || []);
      setModalAttachment(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      const mappedItems = (data.items || []).map((i) => {
        const populatedProduct =
          i.productId && typeof i.productId === 'object' ? i.productId : null;

        const productId = populatedProduct?._id || i.productId || '';

        const matchedProduct = productList.find((p) => String(p._id) === String(productId));

        const quantity = Number(i.quantity || 0);
        const price = Number(i.price || 0);

        return {
          productId,
          name: populatedProduct?.name || matchedProduct?.name || i.name || '',
          quantity,
          price,
          total: Number(i.total ?? quantity * price).toFixed(2),
        };
      });

      const emptyRows = Array.from({ length: 10 }, () => blankRow());

      setItems([...mappedItems, ...emptyRows]);
    },
    [productList]
  );

  useEffect(() => {
    if (!id) return;
    if (didLoadEditRef.current) return;

    const load = async () => {
      if (!canViewPurchaseReturns || !canEditPurchaseReturns) {
        alert('You do not have permission to edit purchase returns');
        navigate('/purchase-returns');
        return;
      }

      const data = await getPurchaseReturnById(id, token);

      populateForm(data);
      setLoadedReturnId(data?._id || '');
      didLoadEditRef.current = true;
    };

    load();
  }, [id, token, populateForm, canViewPurchaseReturns, canEditPurchaseReturns, navigate]);

  useEffect(() => {
    let active = true;

    const applyOptions = (options) => {
      if (!active || !options) return;

      setProductList(Array.isArray(options.products) ? options.products : []);
      setSuppliers(Array.isArray(options.suppliers) ? options.suppliers : []);
      setParties(Array.isArray(options.parties) ? options.parties : []);
      setAccounts(
        Array.isArray(options.paymentAccounts)
          ? options.paymentAccounts
          : Array.isArray(options.accounts)
            ? options.accounts
            : []
      );
    };

    const loadFormOptions = async () => {
      try {
        if (local) { applyOptions(await localInvoiceOptions('supplier')); return; }
        const cachedOptions = purchaseInvoiceService.getCachedPurchaseInvoiceFormOptions?.();

        if (cachedOptions) {
          applyOptions(cachedOptions);
        }

        const options = await purchaseInvoiceService.fetchPurchaseInvoiceFormOptions();

        applyOptions(options);
      } catch (err) {
        console.error(
          'Purchase return form options load failed:',
          err?.response?.data || err.message
        );
      }
    };

    loadFormOptions();

    return () => {
      active = false;
    };
  }, [local]);

  useEffect(() => {
    let active = true;

    const loadPurchaseHistory = async () => {
      if (local || !selectedProductId || !supplierId) {
        setItemHistory([]);
        setLoadingHistory(false);
        return;
      }

      try {
        setLoadingHistory(true);

        const filters = selectedSupplierType === 'party' ? { partyId: supplierId } : { supplierId };

        const history = await purchaseInvoiceService.getItemPurchaseHistory(
          selectedProductId,
          filters
        );

        if (!active) return;

        const safeHistory = Array.isArray(history) ? history : [];

        setItemHistory(safeHistory);

        if (safeHistory.length > 0) {
          const latestRate = Number(safeHistory[0].price || 0);

          setItems((prev) =>
            prev.map((row) => {
              if (row.productId !== selectedProductId) return row;

              const qty = Number(row.quantity) || 1;

              return {
                ...row,
                price: latestRate,
                total: (qty * latestRate).toFixed(2),
              };
            })
          );
        }
      } catch (err) {
        if (!active) return;

        console.error('Purchase history load failed:', err?.response?.data || err.message);

        setItemHistory([]);
      } finally {
        if (active) {
          setLoadingHistory(false);
        }
      }
    };

    loadPurchaseHistory();

    return () => {
      active = false;
    };
  }, [local, selectedProductId, supplierId, selectedSupplierType]);

  // 🔁 Auto select cash account when method changes
  useEffect(() => {
    if (returnMethod === 'cash' && accounts.length > 0 && !accountId) {
      const cashAcc = accounts.find((a) => a.name?.toLowerCase().includes('cash'));
      if (cashAcc) setAccountId(cashAcc._id);
    }

    if (returnMethod === 'adjust' && accountId) {
      setAccountId('');
    }
  }, [returnMethod, accounts, accountId]);

  const handleItemChange = (index, field, value) => {
    const updated = [...items];
    updated[index][field] = value;

    if (field === 'quantity' || field === 'price') {
      const q = parseFloat(updated[index].quantity) || 0;
      const p = parseFloat(updated[index].price) || 0;
      updated[index].total = (q * p).toFixed(2);
    }

    setItems(updated);

    if (index === items.length - 1 && field === 'name' && value.trim() !== '') {
      setItems([...items, blankRow()]);
      setTimeout(() => {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }, 100);
    }
  };

  const totalAmount = isOpeningReturn
    ? Number(openingReturnAmount || 0)
    : linkedReturnNet ?? items.reduce((acc, item) => acc + (parseFloat(item.total) || 0), 0);

  const formState = {
    items,
    billNo,
    returnDate,
    returnTime,
    supplierName,
    supplierPhone,
    supplierId,
    selectedSupplierType,
    notes,
    returnMethod,
    accountId,
    paymentType,
    originalInvoiceId,
    linkedReturnNet,
    isOpeningReturn,
    openingReturnAmount,
  };

  const restorePurchaseReturnDraft = useCallback((valueOrUpdater) => {
    const makeBlankRow = () => ({
      productId: '',
      name: '',
      quantity: '',
      price: '',
      total: '',
    });

    const defaultState = {
      items: [],
      billNo: '',
      returnDate: getBusinessDateInputValue(),
      returnTime: getBusinessTimeInputValue(),
      supplierName: '',
      supplierPhone: '',
      supplierId: '',
      selectedSupplierType: 'supplier',
      notes: '',
      returnMethod: 'adjust',
      accountId: '',
      paymentType: 'cash',
      originalInvoiceId: '',
      linkedReturnNet: null,
      isOpeningReturn: false,
      openingReturnAmount: 0,
    };

    const data =
      typeof valueOrUpdater === 'function' ? valueOrUpdater(defaultState) : valueOrUpdater;

    if (!data || typeof data !== 'object') return;

    setBillNo(data.billNo || '');

    setReturnDate(getBusinessDateInputValue(data.returnDate) || getBusinessDateInputValue());

    setReturnTime(data.returnTime || getBusinessTimeInputValue());

    setSupplierName(data.supplierName || '');
    setSupplierPhone(data.supplierPhone || '');

    setSupplierId(data.supplierId || '');

    setSelectedSupplierType(data.selectedSupplierType || 'supplier');

    setNotes(data.notes || '');

    setReturnMethod(data.returnMethod || 'adjust');

    setAccountId(data.accountId || '');

    setPaymentType(data.paymentType || 'cash');

    setOriginalInvoiceId(data.originalInvoiceId || '');
    setLinkedReturnNet(data.originalInvoiceId && Number.isFinite(data.linkedReturnNet) ? data.linkedReturnNet : null);

    setIsOpeningReturn(data.isOpeningReturn === true);

    setOpeningReturnAmount(Number(data.openingReturnAmount || 0));

    const loadedItems = Array.isArray(data.items) ? data.items : [];

    const emptyRows = Array.from(
      {
        length: Math.max(0, 20 - loadedItems.length),
      },
      () => makeBlankRow()
    );

    setItems([...loadedItems, ...emptyRows]);
  }, []);

  const shouldSavePurchaseReturnDraft = useCallback((draft) => {
    if (!draft) return false;

    const hasSupplier = Boolean(draft.supplierName?.trim()) || Boolean(draft.supplierId);

    const hasItems =
      Array.isArray(draft.items) &&
      draft.items.some(
        (item) =>
          item?.productId ||
          item?.name?.trim() ||
          Number(item?.quantity || 0) > 0 ||
          Number(item?.price || 0) > 0
      );

    const hasOtherData =
      Boolean(draft.billNo?.trim()) ||
      Boolean(draft.notes?.trim()) ||
      Boolean(draft.originalInvoiceId) ||
      draft.isOpeningReturn === true ||
      Number(draft.openingReturnAmount || 0) > 0;

    return hasSupplier || hasItems || hasOtherData;
  }, []);

  const { clear } = useFormPersist(
    !id ? 'purchase_return_draft' : null,
    formState,
    restorePurchaseReturnDraft,
    {
      expiryHours: 24,
      delay: 500,
      shouldSave: shouldSavePurchaseReturnDraft,
    }
  );

  const handleDeletePurchaseReturn = async () => {
    if (
      !loadedReturnId ||
      !canDeletePurchaseReturns ||
      deleteLoading ||
      deleteInFlightRef.current
    ) return;
    if (!window.confirm(`Delete Purchase Return #${billNo || ''}?`)) return;

    try {
      deleteInFlightRef.current = true;
      setDeleteLoading(true);
      await deletePurchaseReturn(loadedReturnId, token);
      purchaseInvoiceService.invalidatePurchaseInvoiceFormOptionsCache?.();
      navigate('/purchase-returns');
    } catch (error) {
      alert(
        error?.response?.data?.message ||
          error?.response?.data?.error ||
          error?.response?.data?.detail ||
          error?.message ||
          'Failed to delete purchase return'
      );
    } finally {
      deleteInFlightRef.current = false;
      setDeleteLoading(false);
    }
  };

  const handleRevert = async () => {
    if (!id) {
      clear();

      setBillNo('');

      setSupplierName('');
      setSupplierPhone('');
      setSupplierId('');
      setSelectedSupplierType('supplier');

      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);

      setNotes('');

      setReturnMethod('adjust');
      setAccountId('');
      setPaymentType('cash');

      setOriginalInvoiceId('');
      setSource(null);
      setLinkedReturnNet(null);

      setIsOpeningReturn(false);
      setOpeningReturnAmount(0);

      setItems(Array.from({ length: 20 }, () => blankRow()));

      setAttachments([]);
      setModalAttachment(null);

      setSelectedProductId('');
      setItemHistory([]);
      setShowHistory(false);

      setReturnDate(getBusinessDateInputValue());
      setReturnTime(getBusinessTimeInputValue());

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      return;
    }

    try {
      const data = await getPurchaseReturnById(id, token);

      populateForm(data);

      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);

      setSelectedProductId('');
      setItemHistory([]);
      setShowHistory(false);
    } catch (err) {
      console.error('Purchase return revert failed:', err?.response?.data || err.message);

      alert(t('alerts.invoiceLoadFailed'));
    }
  };

  const handleSubmit = async (action) => {
    if (id && !canEditPurchaseReturns) {
      alert('You do not have permission to edit purchase returns');
      return;
    }

    if (!id && !canCreatePurchaseReturns) {
      alert('You do not have permission to create purchase returns');
      return;
    }
    const filteredItems = isOpeningReturn ? [] : items.filter((i) => i.productId && i.quantity > 0);

    if (!returnDate) return alert(t('alerts.fillRequiredFields'));
    if (!supplierName.trim()) return alert(t('alerts.selectSupplier'));
    if (!isOpeningReturn && filteredItems.length === 0) return alert(t('alerts.addProduct'));
    if (returnMethod === 'cash' && !accountId) return alert(t('alerts.selectAccount'));

    if (local) {
      if (saving.current) return;
      if (id || !source || source._id !== originalInvoiceId || supplierId !== source.supplier ||
          isOpeningReturn || attachments.length || returnMethod !== 'adjust' ||
          filteredItems.some((item) => !source.items.some((original) => original.productId === item.productId &&
            original.price === Number(item.price) && Number(item.quantity) <= original.quantity))) {
        alert(t('purchase.offlineReturnScope'));
        return;
      }
      saving.current = true;
      try {
        ticket.current ??= await tradingLocal('draft');
        if (returnDate !== ticket.current.businessDate) throw new Error(t('purchase.offlineReturnDate'));
        const result = await tradingLocal('save', 'purchase-return.create', ticket.current, {
          originalId: source._id,
          items: filteredItems.map(({ productId, quantity }) => ({ productId, quantity: Number(quantity) })),
          notes,
        });
        ticket.current = null;
        await handleRevert();
        if (action === 'close') navigate('/dashboard');
        else await preview.open(result.source.id).catch(() => alert(t('alerts.invoiceSaved')));
      } catch (error) {
        alert(error.message || t('purchase.offlineReturnScope'));
      } finally {
        saving.current = false;
      }
      return;
    }

    // 🔥 Auto match supplier by name in edit mode
    let finalSupplierId = supplierId;

    if (!finalSupplierId && supplierName.trim()) {
      const matchedSupplier = suppliers.find(
        (s) => s.name.trim().toLowerCase() === supplierName.trim().toLowerCase()
      );

      if (matchedSupplier) {
        finalSupplierId = matchedSupplier._id;
        setSupplierId(matchedSupplier._id);
      }
    }

    const selectedSupplier =
      selectedSupplierType === 'party'
        ? parties.find((p) => p._id === finalSupplierId)
        : suppliers.find((s) => s._id === finalSupplierId);

    if (!selectedSupplier) return alert(t('alerts.supplierAddFailed'));

    const formData = new FormData();
    formData.append('billNo', billNo || `PR-${Math.floor(Math.random() * 10000)}`);
    if (selectedSupplierType === 'party') {
      formData.append('partyId', selectedSupplier._id);
    } else {
      formData.append('supplierId', selectedSupplier._id);
    }
    formData.append('supplierName', selectedSupplier.name);
    formData.append('supplierPhone', supplierPhone);
    formData.append('returnDate', returnDate);
    formData.append('returnTime', returnTime);
    formData.append('notes', notes);
    formData.append('totalAmount', totalAmount);
    formData.append('paidAmount', returnMethod === 'cash' ? totalAmount : 0);
    formData.append('paymentType', returnMethod === 'cash' ? paymentType : '');
    formData.append('accountId', returnMethod === 'cash' ? accountId : '');
    if (originalInvoiceId) {
      formData.append('originalInvoiceId', originalInvoiceId);
    }
    if (isOpeningReturn) {
      formData.append('isOpening', true);
    }
    formData.append(
      'items',
      JSON.stringify(
        filteredItems.map((i) => ({
          productId: i.productId,
          quantity: Number(i.quantity),
          price: Number(i.price),
          total: Number(i.total),
        }))
      )
    );

    attachments.forEach((file) => {
      if (file instanceof File) {
        formData.append('attachments', file);
      }
    });

    const keepAttachmentKeys = attachments
      .filter((file) => !(file instanceof File))
      .map((file) => file.key);

    formData.append('keepAttachmentKeys', JSON.stringify(keepAttachmentKeys));

    if (id) {
      await updatePurchaseReturn(id, formData, token);

      purchaseInvoiceService.invalidatePurchaseInvoiceFormOptionsCache?.();

      alert(t('alerts.invoiceUpdated'));
    } else {
      await createPurchaseReturn(formData, token);

      clear();

      purchaseInvoiceService.invalidatePurchaseInvoiceFormOptionsCache?.();

      alert(t('alerts.invoiceSaved'));
    }

    if (action === 'new') {
      if (id) {
        navigate('/purchase-returns/new', {
          replace: true,
        });
      }

      await handleRevert();

      return;
    }

    if (action === 'close') {
      if (!id) {
        await handleRevert();
      }

      navigate('/dashboard');

      return;
    }
  };

  const handleSupplierInput = (e) => {
    const value = e.target.value;
    setSupplierName(value);

    setSupplierId('');
    setSelectedSupplierType('supplier');

    // پرانے Supplier کی History صاف کریں
    setSelectedProductId('');
    setItemHistory([]);
    setShowHistory(false);

    if (!value.trim()) {
      setSupplierSuggestions([]);
      setSupplierPhone('');
    } else {
      const supplierResults = suppliers.map((s) => ({
        ...s,
        selectType: 'supplier',
      }));

      const partyResults = parties.map((p) => ({
        ...p,
        phone: p.phone || '',
        selectType: 'party',
      }));

      const filtered = [...supplierResults, ...partyResults].filter(
        (s) => s.name.toLowerCase().includes(value.toLowerCase()) || (s.phone || '').includes(value)
      );
      setSupplierSuggestions(filtered);
    }
  };

  const handleSupplierSelect = (name, phone, id, type = 'supplier') => {
    setSupplierName(name || '');
    setSupplierPhone(phone || '');
    setSupplierId(id || '');
    setSelectedSupplierType(type);

    setSupplierSuggestions([]);
  };
  // ⌨️ Supplier Keyboard Navigation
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
      }
    }
  };

  // 🔍 When Purchase Invoice Selected
  const handleInvoiceSelect = async (invoice) => {
    if (!invoice) return;
    if (local) {
      try {
        invoice = await tradingLocal('returnSource', 'purchase.create', invoice._id);
        setSource(invoice);
        setReturnMethod('adjust');
        setIsOpeningReturn(false);
      } catch {
        alert(t('purchase.offlineReturnScope'));
        return;
      }
    }

    setShowSearchModal(false);
    setOriginalInvoiceId(invoice._id);
    const discounted = invoice.accountingRuleVersion === DISCOUNTED_PURCHASE_RULE &&
      Number(invoice.discountAmount) > 0;
    setLinkedReturnNet(discounted ? Number(invoice.grandTotal) : null);
    if (discounted) setIsOpeningReturn(false);

    setBillNo(`PR-${invoice.billNo}`);
    setSupplierName(invoice.supplierName);
    setSupplierPhone(invoice.supplierPhone);
    setSupplierId(invoice.partyId?._id || invoice.partyId || invoice.supplier?._id || invoice.supplier);
    setSelectedSupplierType(invoice.partyId ? 'party' : 'supplier');

    setAttachments([]);
    setModalAttachment(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    const loadedItems = invoice.items.map((i) => {
      const matchedProduct = productList.find((p) => p._id === (i.productId?._id || i.productId));

      return {
        productId: i.productId?._id || i.productId,
        name: matchedProduct?.name || '',
        quantity: i.quantity,
        price: i.price,
        total: (i.quantity * i.price).toFixed(2),
      };
    });

    const emptyRows = Array.from({ length: 10 }, () => blankRow());

    setItems([...loadedItems, ...emptyRows]);
  };

  return (
    <div className="trading-return-form p-4 bg-white rounded shadow-md">
      {local && <p role="status" className="mb-2 text-sm">{t('purchase.offlineReturnScope')}</p>}
      {preview.modal}
      <div className="ret-head flex justify-between items-center mb-4">
        <h2 className="text-xl font-semibold">
          {id ? (
            `✏️ ${t('purchase.editReturn')}`
          ) : (
            <>
              <span className="md:hidden">{t('return.purchaseShort')}</span>
              <span className="hidden md:inline">{`🔁 ${t('purchase.newReturn')}`}</span>
            </>
          )}
        </h2>

        <input
          className="md:hidden border rounded"
          aria-label={t('purchase.returnBillNo')}
          placeholder={t('purchase.returnBillNo')}
          value={billNo}
          onChange={(e) => setBillNo(e.target.value)}
        />

        {selectedProductId && (
          <button
            type="button"
            onClick={() => setShowHistory((previousValue) => !previousValue)}
            className="px-3 py-2 rounded bg-indigo-600 text-white text-sm hover:bg-indigo-700"
          >
            {showHistory ? '✕ Hide History' : '📊 Show Purchase History'}
          </button>
        )}
      </div>

      <div className="ret-fields grid grid-cols-4 gap-2 mb-4 relative">
        <div className="ret-party relative">
          <input
            type="text"
            className="border p-1 text-sm w-full"
            placeholder={t('supplier.supplier')}
            value={supplierName}
            onChange={handleSupplierInput}
            onKeyDown={handleSupplierKeyDown}
            autoComplete="off"
          />

          {supplierSuggestions.length > 0 && (
            <ul className="absolute bg-white border mt-1 w-full max-h-32 overflow-auto z-10">
              {supplierSuggestions.map((s, i) => (
                <li
                  key={s._id || i}
                  onClick={() => handleSupplierSelect(s.name, s.phone, s._id, s.selectType)}
                  style={{
                    backgroundColor: selectedSupplierIndex === i ? '#e0f2fe' : 'white',
                    fontWeight: selectedSupplierIndex === i ? 'bold' : 'normal',
                    padding: '8px',
                    cursor: 'pointer',
                  }}
                >
                  {s.name}
                  {s.selectType === 'party' && ' 🟣 Party'}
                  {' - '}
                  {s.phone}
                </li>
              ))}
            </ul>
          )}
        </div>

        <input
          type="date"
          className="ret-date border p-1 text-sm"
          value={returnDate}
          onChange={(e) => setReturnDate(e.target.value)}
        />

        <input
          type="time"
          className="ret-time border p-1 text-sm"
          value={returnTime}
          onChange={(e) => setReturnTime(e.target.value)}
        />

        <input
          className="ret-bill border p-1 text-sm"
          placeholder={t('purchase.returnBillNo')}
          value={billNo}
          onChange={(e) => setBillNo(e.target.value)}
        />

        <input
          className="ret-phone border p-1 text-sm"
          placeholder={t('phone')}
          value={supplierPhone || ''}
          onChange={(e) => setSupplierPhone(e.target.value)}
        />

        <select
          className="ret-method border p-1 text-sm"
          value={returnMethod}
          onChange={(e) => setReturnMethod(e.target.value)}
        >
          <option value="adjust">{t('purchase.adjustPayable')}</option>
          {!local && <option value="cash">{t('purchase.cashReceived')}</option>}
        </select>

        {returnMethod === 'cash' && (
          <>
            <select
              className="ret-paytype border p-1 text-sm"
              value={paymentType}
              onChange={(e) => setPaymentType(e.target.value)}
            >
              <option value="cash">{t('payment.cash')}</option>
              <option value="cheque">{t('payment.cheque')}</option>
              <option value="online">{t('payment.online')}</option>
            </select>

            <select
              className="ret-account border p-1 text-sm"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              <option value="">-- {t('alerts.selectAccount')} --</option>
              {accounts.map((acc) => (
                <option key={acc._id} value={acc._id}>
                  {acc.code} - {acc.name}
                </option>
              ))}
            </select>
          </>
        )}

        <textarea
          className="ret-notes border p-1 col-span-2 text-sm"
          placeholder={t('description')}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="ret-files col-span-2">
          <div className="flex items-center gap-2 flex-wrap">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              accept="image/jpeg,image/jpg,image/png,image/webp,application/pdf"
              onChange={(e) => {
                const newFiles = Array.from(e.target.files || []);

                if (attachments.length + newFiles.length > 3) {
                  alert('Maximum 3 attachments allowed');
                  e.target.value = '';
                  return;
                }

                setAttachments((prev) => [...prev, ...newFiles]);
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={attachments.length >= 3}
              className={`hidden md:inline-block px-3 py-2 rounded-lg text-sm shadow ${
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
                : file.fullUrl || file.url || `${process.env.REACT_APP_R2_PUBLIC_URL}/${file.key}`;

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
                        const updated = attachments.filter((_, i) => i !== index);

                        setAttachments(updated);

                        if (updated.length === 0 && fileInputRef.current) {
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
      </div>
      {isOpeningReturn && (
        <div className="mb-2 px-3 py-2 rounded bg-yellow-100 border border-yellow-300 text-yellow-800 text-sm font-semibold">
          ⚠️ Opening Purchase Return Entry
        </div>
      )}

      {isOpeningReturn && (
        <div className="mb-3 p-3 border rounded bg-blue-50">
          <label className="block text-sm font-semibold mb-2">Opening Purchase Return Amount</label>

          <input
            type="text"
            inputMode="decimal"
            value={openingReturnAmount}
            onChange={(e) => setOpeningReturnAmount(e.target.value)}
            className="border px-3 py-2 w-64 rounded no-spinner"
          />
        </div>
      )}

      {!isOpeningReturn && (
        <div
          className={
            showHistory ? 'grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_170px] gap-4 mb-4' : 'mb-4'
          }
        >
          <div
            ref={scrollRef}
            className="ret-table-box border overflow-y-auto"
            style={{ maxHeight: '50vh', minHeight: '300px' }}
          >
            <table
              className="ret-table w-full text-sm"
              style={{
                '--qty-ch': Math.max(1, ...items.map(row => String(row.quantity || '').length)),
                '--rate-ch': Math.max(1, ...items.map(row => String(row.price || '').length)),
                '--total-ch': Math.max(1, ...items.map(row => String(row.total || '').length)),
              }}
            >
              <thead className="sticky top-0 bg-gray-100">
                <tr>
                  <th className="p-2 border">{t('item')}</th>
                  <th className="p-2 border">{t('qty')}</th>
                  <th className="p-2 border">{t('rate')}</th>
                  <th className="p-2 border">{t('total')}</th>
                </tr>
              </thead>

              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx} className="even:bg-gray-50">
                    <td className="border p-1">
                      <ProductDropdown
                        productList={productList}
                        value={item.name}
                        onSelect={(product) => {
                          const updated = [...items];
                          const qty = parseFloat(updated[idx].quantity) || 1;
                          const purchaseRate =
                            product.purchasePrice || product.costPrice || product.price || 0;

                          updated[idx] = {
                            ...updated[idx],
                            name: product.name,
                            productId: product._id,
                            price: purchaseRate,
                            quantity: qty,
                            total: (purchaseRate * qty).toFixed(2),
                          };

                          setItems(updated);

                          // 📊 منتخب Item کی History کھولیں
                          setSelectedProductId(product._id);
                          setShowHistory(true);
                        }}
                      />
                    </td>

                    <td className="border p-1">
                      <input
                        type="number"
                        value={item.quantity || ''}
                        onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)}
                        className="w-full text-center"
                      />
                    </td>

                    <td className="border p-1">
                      <input
                        type="number"
                        value={item.price || ''}
                        onChange={(e) => handleItemChange(idx, 'price', e.target.value)}
                        className="w-full text-center"
                      />
                    </td>

                    <td className="border p-1 text-center">{item.total || '0.00'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {showHistory && (
            <div className="border rounded-lg bg-gray-50 p-2 h-fit">
              <div className="flex justify-between items-center mb-3">
                <h3 className="font-bold text-sm text-gray-700">📊 Purchase History</h3>

                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="text-red-500 font-bold"
                >
                  ✕
                </button>
              </div>

              <div className="text-xs text-gray-600 mb-3">
                <div>
                  <strong>Supplier:</strong> {supplierName || '-'}
                </div>
              </div>

              {!supplierId && (
                <div className="text-center py-5 text-sm text-orange-600">
                  پہلے Supplier منتخب کریں۔
                </div>
              )}

              {supplierId && loadingHistory && (
                <div className="text-center py-5 text-sm text-blue-600">History loading...</div>
              )}

              {supplierId && !loadingHistory && itemHistory.length === 0 && (
                <div className="text-center py-5 text-sm text-gray-500">
                  اس Supplier سے اس Item کی کوئی Purchase نہیں ملی۔
                </div>
              )}

              {supplierId && !loadingHistory && itemHistory.length > 0 && (
                <div className="space-y-2 max-h-[50vh] overflow-y-auto">
                  {itemHistory.map((history, index) => (
                    <div
                      key={history._id || `${history.billNo || 'history'}-${index}`}
                      className="bg-white border rounded p-1.5 text-[11px] shadow-sm"
                    >
                      <div className="font-semibold text-blue-700 mb-1">
                        Bill No: {history.billNo || '-'}
                      </div>

                      <div>
                        📅 Date:{' '}
                        {history.invoiceDate
                          ? formatBusinessDateForDisplay(history.invoiceDate)
                          : '-'}
                      </div>

                      <div>📦 Qty: {history.quantity || 0}</div>

                      <div className="font-bold text-green-700">
                        💰 Rate: {formatMoneyDisplay(history.price)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="ret-total md:hidden">
        <span>{t('total')}</span>
        <strong>{formatMoneyDisplay(totalAmount)}</strong>
      </div>

      <div className="ret-actions sticky bottom-0 bg-white border-t py-3 flex justify-between items-center">
        <div className="hidden md:block font-semibold text-lg">
          {t('total')}: {formatMoneyDisplay(totalAmount)}
        </div>

        <div className="ret-group flex gap-2">
          {loadedReturnId && canDeletePurchaseReturns && (
            <button
              type="button"
              title="Delete Purchase Return"
              aria-label="Delete Purchase Return"
              onClick={handleDeletePurchaseReturn}
              disabled={deleteLoading}
              className="w-8 h-8 flex items-center justify-center rounded bg-red-500 text-white hover:bg-red-600 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              ✕
            </button>
          )}
          {((id && canEditPurchaseReturns && linkedReturnNet === null) || (!id && canCreatePurchaseReturns)) && (
            <>
              <button
                type="button"
                onClick={() => handleSubmit('close')}
                className="ret-save btn btn-success"
              >
                💾 {id ? t('updateClose') : t('saveClose')}
              </button>

              <button type="button" onClick={() => handleSubmit('new')} className="ret-save btn btn-primary">
                💾 {t('saveNew')}
              </button>
            </>
          )}
          <button onClick={handleRevert} className="ret-clear btn btn-warning">
            {id ? `↩️ ${t('common.revert')}` : `🧹 ${t('clear')}`}
          </button>

          {canViewPurchaseReturns && (
            <button
              type="button"
              onClick={() => setShowSearchModal(true)}
              title={t('purchase.findInvoice')}
              aria-label={t('purchase.findInvoice')}
              className="btn btn-secondary"
            >
              🔍<span className="hidden md:inline"> {t('purchase.findInvoice')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={attachments.length >= 3}
            title={`Add Files (${attachments.length}/3)`}
            aria-label={`Add Files (${attachments.length}/3)`}
            className={`ret-attach md:hidden rounded-lg ${
              attachments.length >= 3 ? 'bg-gray-300 text-gray-500' : 'bg-blue-600 text-white'
            }`}
          >
            📎 {attachments.length}/3
          </button>
        </div>
      </div>
      {canViewPurchaseReturns && showSearchModal && (
        <PurchaseInvoiceSearchModal
          retainedOnly={local}
          onSelect={handleInvoiceSelect}
          onClose={() => setShowSearchModal(false)}
        />
      )}

      <AttachmentViewerModal
        attachment={modalAttachment}
        onClose={() => setModalAttachment(null)}
      />
    </div>
  );
};

export default PurchaseReturnForm;
