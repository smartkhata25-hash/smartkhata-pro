import { InvoiceCorrectionNotice, localInvoiceOptions, saveLocalSettlement, settlementFormValues, submitSettlementCorrection,
  tradingLocal, useEntryCorrection, useLocalInvoicePreview, useTradingLocal } from '../offline/tradingData';
// src/components/ReceivePaymentForm.js

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  createReceivePayment,
  updateReceivePayment,
  getReceivePaymentById,
} from '../services/receivePaymentService';
import { getLedgerByCustomerAccount, getCustomerBalance } from '../services/customerLedgerService';

import { getPartyLedger, getPartyBalance } from '../services/partyLedgerService';

import {
  fetchInvoiceFormOptions,
  getCachedInvoiceFormOptions,
} from '../services/invoiceFormOptionsService';
import { useNavigate, useParams } from 'react-router-dom';
import { t, getCurrentLanguage } from '../i18n/i18n';
import useFormPersist from '../hooks/useFormPersist';
import { hasPermission } from '../utils/permissionHelper';
import { formatMoneyDisplay, sanitizeMoneyInput } from '../utils/money';
import {
  formatBusinessDateForDisplay,
  getBusinessDateInputValue,
  getBusinessTimeInputValue,
} from '../utils/localDateTime';
import AttachmentViewerModal from './AttachmentViewerModal';
import './ReceivePaymentForm.css';

const ReceivePaymentForm = () => {
  const local = useTradingLocal();
  const localPreview = useLocalInvoicePreview();
  const submitLock = useRef(false);
  const offlineTicket = useRef(null);
  const [customers, setCustomers] = useState([]);
  const [parties, setParties] = useState([]);
  const [selectedCustomerType, setSelectedCustomerType] = useState('customer');
  const [accounts, setAccounts] = useState([]);
  const [customerName, setCustomerName] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [customerLedger, setCustomerLedger] = useState([]);
  const [customerBalance, setCustomerBalance] = useState(0);
  const [loading, setLoading] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [modalAttachment, setModalAttachment] = useState(null);
  const [pdfLoading, setPdfLoading] = React.useState(false);
  const printRef = useRef();
  const fileInputRef = useRef(null);
  const createRequestKey = useRef(null);

  const [formData, setFormData] = useState({
    customer: '',
    partyId: '',
    date: getBusinessDateInputValue(),
    time: getBusinessTimeInputValue(),
    amount: '',
    paymentType: 'Cash',
    discountAmount: '',
    account: '',
    description: '',
    attachments: [],
  });
  const [printSize, setPrintSize] = useState(localStorage.getItem('receivePrintSize') || 'narrow');
  const [paymentEntries, setPaymentEntries] = useState([
    { account: '', amount: '', paymentType: 'Cash' },
  ]);

  const navigate = useNavigate();
  const { id } = useParams();
  const canViewReceivePayments = hasPermission('receive_payments.view');
  const canCreateReceivePayments = hasPermission('receive_payments.create');
  const canEditReceivePayments = hasPermission('receive_payments.edit');

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  // Offline conflict correction opens the saved receipt in this same form.
  const correction = useEntryCorrection('receipt.create');
  useEffect(() => {
    if (!correction.draft) return;
    const values = settlementFormValues(correction.draft);
    const { options } = correction.draft;
    // The saved counterparty may be a customer or a Trading Party; keep its original type.
    const party = (options.parties || []).find(({ _id }) => _id === values.partyId);
    const customer = party || options.customers.find(({ _id }) => _id === values.partyId);
    setSelectedCustomerType(party ? 'party' : 'customer');
    setCustomerName(customer?.name || '');
    setCustomers(options.customers);
    setParties(options.parties || []);
    setAccounts(options.paymentAccounts);
    setFormData((previous) => ({ ...previous, customer: party ? '' : values.partyId, partyId: party ? values.partyId : '', date: values.date,
      discountAmount: values.discountAmount, description: values.description, attachments: [] }));
    setPaymentEntries(values.entries);
  }, [correction.draft]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const cachedOptions = local ? null : getCachedInvoiceFormOptions();

    if (cachedOptions) {
      setCustomers(Array.isArray(cachedOptions.customers) ? cachedOptions.customers : []);

      setParties(Array.isArray(cachedOptions.parties) ? cachedOptions.parties : []);

      setAccounts(
        Array.isArray(cachedOptions.paymentAccounts) ? cachedOptions.paymentAccounts : []
      );
    }

    const normalizePaymentType = (value) => {
      const type = String(value || 'cash').toLowerCase();

      if (type === 'online') return 'Online';
      if (type === 'cheque') return 'Cheque';

      return 'Cash';
    };

    const loadEditPayment = async () => {
      if (!id) return;

      if (!canViewReceivePayments || !canEditReceivePayments) {
        alert('You do not have permission to edit receive payments');
        navigate('/receive-payments');
        return;
      }

      try {
        setEditLoading(true);

        const existing = await getReceivePaymentById(id);

        if (cancelled) return;

        const customerObject =
          existing.customer && typeof existing.customer === 'object' ? existing.customer : null;

        const partyObject =
          existing.partyId && typeof existing.partyId === 'object' ? existing.partyId : null;

        const customerId = customerObject?._id || existing.customer || '';

        const partyId = partyObject?._id || existing.partyId || '';

        const isPartyPayment = Boolean(partyId);

        setSelectedCustomerType(isPartyPayment ? 'party' : 'customer');

        setCustomerName(isPartyPayment ? partyObject?.name || '' : customerObject?.name || '');

        setFormData({
          customer: isPartyPayment ? '' : customerId,
          partyId: isPartyPayment ? partyId : '',
          date: getBusinessDateInputValue(existing.date),
          time: existing.time || getBusinessTimeInputValue(),
          amount: existing.amount || '',
          paymentType: normalizePaymentType(existing.paymentType),
          discountAmount: existing.discountAmount || '',
          account: '',
          description: existing.description || '',
          attachments: existing.attachments || [],
        });

        const entries =
          Array.isArray(existing.paymentEntries) && existing.paymentEntries.length > 0
            ? existing.paymentEntries.map((payment) => ({
                account:
                  typeof payment.account === 'object'
                    ? payment.account?._id || ''
                    : payment.account || '',

                amount: payment.amount || '',

                paymentType: normalizePaymentType(payment.paymentType || existing.paymentType),
              }))
            : [
                {
                  account: '',
                  amount: '',
                  paymentType: normalizePaymentType(existing.paymentType),
                },
              ];

        setPaymentEntries(entries);
      } catch (err) {
        if (cancelled) return;

        console.error('❌ Receive Payment edit load failed:', err?.response?.data || err.message);

        alert(err?.response?.data?.error || 'Receive payment load failed');
      } finally {
        if (!cancelled) {
          setEditLoading(false);
        }
      }
    };

    loadEditPayment();

    return () => {
      cancelled = true;
    };
  }, [id, canViewReceivePayments, canEditReceivePayments, navigate, local]);
  useEffect(() => {
    let cancelled = false;

    const applyOptions = (options) => {
      if (!options || cancelled) return;

      const customerList = Array.isArray(options.customers) ? options.customers : [];

      const partyList = Array.isArray(options.parties) ? options.parties : [];

      const paymentAccounts = Array.isArray(options.paymentAccounts) ? options.paymentAccounts : [];

      setCustomers(customerList);
      setParties(partyList);
      setAccounts(paymentAccounts);

      if (!id) {
        const handCashAccount = paymentAccounts.find(
          (account) => account.name?.toLowerCase() === 'handcash' || account.category === 'cash'
        );

        if (handCashAccount) {
          setPaymentEntries((previousEntries) => {
            const isBlankDefault =
              previousEntries.length === 1 &&
              !previousEntries[0]?.amount &&
              !previousEntries[0]?.account;

            if (!isBlankDefault) {
              return previousEntries;
            }

            return [
              {
                account: handCashAccount._id,
                amount: '',
                paymentType: 'Cash',
              },
            ];
          });
        }
      }
    };

    const cachedOptions = local ? null : getCachedInvoiceFormOptions();

    if (cachedOptions) {
      applyOptions(cachedOptions);
    }

    const loadFormOptions = async () => {
      try {
        const options = await (local ? localInvoiceOptions() : fetchInvoiceFormOptions());

        applyOptions(options);
      } catch (error) {
        console.error('Receive Payment form options load failed:', error);
      }
    };

    loadFormOptions();

    return () => {
      cancelled = true;
    };
  }, [id, local]);
  useEffect(() => {
    const selectedId = selectedCustomerType === 'party' ? formData.partyId : formData.customer;

    if (!selectedId) {
      setCustomerLedger([]);
      setCustomerBalance(0);
      setLedgerLoading(false);
      return;
    }

    let cancelled = false;

    const loadSelectedData = async () => {
      try {
        setLedgerLoading(true);

        if (local) {
          const customer = (selectedCustomerType === 'party' ? parties : customers).find(({ _id }) => _id === selectedId);
          if (!cancelled) { setCustomerBalance(customer?.balance ?? null); setCustomerLedger([]); }
          return;
        }
        let balanceResponse = null;
        let ledgerResponse = null;

        if (selectedCustomerType === 'party') {
          balanceResponse = await getPartyBalance(selectedId);

          if (!isMobile) {
            ledgerResponse = await getPartyLedger(selectedId);
          }
        } else {
          const customerObject = customers.find(
            (customer) => String(customer._id) === String(selectedId)
          );

          const accountId = customerObject?.account?._id || customerObject?.account;

          if (!accountId) {
            if (!cancelled) {
              setCustomerBalance(0);
              setCustomerLedger([]);
            }

            return;
          }

          balanceResponse = await getCustomerBalance(accountId);

          if (!isMobile) {
            ledgerResponse = await getLedgerByCustomerAccount(accountId);
          }
        }

        if (cancelled) return;

        const balance = Number(
          balanceResponse?.balance ??
            balanceResponse?.closingBalance ??
            balanceResponse?.currentBalance ??
            0
        );

        setCustomerBalance(balance);

        if (!isMobile) {
          setCustomerLedger(Array.isArray(ledgerResponse?.ledger) ? ledgerResponse.ledger : []);
        } else {
          setCustomerLedger([]);
        }
      } catch (err) {
        if (cancelled) return;

        console.error('Receive Payment customer data load failed:', err);

        setCustomerBalance(0);
        setCustomerLedger([]);
      } finally {
        if (!cancelled) {
          setLedgerLoading(false);
        }
      }
    };

    if (selectedCustomerType === 'party' || customers.length > 0) {
      loadSelectedData();
    }

    return () => {
      cancelled = true;
    };
  }, [selectedCustomerType, formData.customer, formData.partyId, customers, parties, isMobile, local]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    const nextValue = name === 'discountAmount' ? sanitizeMoneyInput(value) : value;
    if (nextValue === null) return;
    setFormData((prev) => ({
      ...prev,
      [name]: nextValue,
    }));
  };

  const handleFileChange = (e) => {
    const newFiles = Array.from(e.target.files || []);
    const oldFiles = formData.attachments || [];

    if (oldFiles.length + newFiles.length > 3) {
      alert('Maximum 3 attachments allowed');
      e.target.value = '';
      return;
    }

    setFormData((prev) => ({
      ...prev,
      attachments: [...oldFiles, ...newFiles],
    }));
  };

  const resetForm = () => {
    createRequestKey.current = null;
    clear();

    setFormData({
      customer: '',
      partyId: '',
      date: getBusinessDateInputValue(),
      time: getBusinessTimeInputValue(),
      amount: '',
      paymentType: 'Cash',
      discountAmount: '',
      account: '',
      description: '',
      attachments: [],
    });

    setCustomerName('');
    setSelectedCustomerType('customer');

    setShowSuggestions(false);
    setCustomerLedger([]);

    const handCash = accounts.find(
      (acc) => acc.name?.toLowerCase() === 'handcash' || acc.category === 'cash'
    );

    setPaymentEntries([
      {
        account: handCash?._id || '',
        amount: '',
        paymentType: 'Cash',
      },
    ]);

    setModalAttachment(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRevert = async () => {
    if (!id) {
      resetForm();
      return;
    }

    try {
      setEditLoading(true);

      const existing = await getReceivePaymentById(id);

      setFormData({
        customer: existing.customer,
        date: existing.date,
        time: existing.time,
        paymentType: existing.paymentType || '',
        description: existing.description || '',
        discountAmount: existing.discountAmount || '',
        attachments: existing.attachments || [],
      });

      setPaymentEntries(
        existing.paymentEntries && existing.paymentEntries.length > 0
          ? existing.paymentEntries.map((p) => ({
              account: p.account || '',
              amount: p.amount || '',
              paymentType:
                (p.paymentType || existing.paymentType) === 'online'
                  ? 'Online'
                  : (p.paymentType || existing.paymentType) === 'cheque'
                    ? 'Cheque'
                    : 'Cash',
            }))
          : [
              {
                account: '',
                amount: '',
                paymentType:
                  existing.paymentType === 'online'
                    ? 'Online'
                    : existing.paymentType === 'cheque'
                      ? 'Cheque'
                      : 'Cash',
              },
            ]
      );
      const customerId =
        typeof existing.customer === 'object' ? existing.customer?._id : existing.customer;

      const partyId =
        typeof existing.partyId === 'object' ? existing.partyId?._id : existing.partyId;

      if (partyId) {
        setSelectedCustomerType('party');

        setFormData((prev) => ({
          ...prev,
          customer: '',
          partyId,
        }));

        const selectedParty = parties.find((party) => String(party._id) === String(partyId));

        setCustomerName(selectedParty?.name || existing.partyId?.name || '');
      } else {
        setSelectedCustomerType('customer');

        setFormData((prev) => ({
          ...prev,
          customer: customerId || '',
          partyId: '',
        }));

        const selectedCustomer = customers.find(
          (customer) => String(customer._id) === String(customerId)
        );

        setCustomerName(selectedCustomer?.name || existing.customer?.name || '');
      }
    } catch (err) {
      console.error('Revert error:', err);
      alert('Receive payment restore failed');
    } finally {
      setEditLoading(false);
    }
  };
  const failMessage = async (response, fallback) => {
    let message = fallback;

    try {
      const errorData = await response.json();
      message = errorData.message || errorData.error || message;
    } catch {
      // the reply was not JSON; keep the generic message
    }

    return message;
  };

  // Print and PDF of a SAVED receipt read the saved record only: nothing is posted. They return whether the output succeeded.
  const printSavedReceipt = async (receiptId, openedWindow = null) => {
    const printWindow = openedWindow || window.open('', '_blank');

    if (!printWindow) {
      alert('Please allow popups to print the receipt');
      return false;
    }

    try {
      printWindow.document.write('<p style="font-family:Arial;padding:20px;">Preparing print...</p>');

      const token = localStorage.getItem('token');

      if (!token) {
        throw new Error('Login token not found. Please login again.');
      }

      const response = await fetch(
        `${process.env.REACT_APP_API_BASE_URL}/api/print/receive-payment/${receiptId}/html?size=${printSize}&lang=${encodeURIComponent(
          getCurrentLanguage()
        )}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!response.ok) {
        throw new Error(await failMessage(response, 'Failed to generate print'));
      }

      const html = await response.text();

      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      return true;
    } catch (error) {
      printWindow.close();

      console.error('❌ Receive Payment Print Error:', error);

      alert(error.message || 'Failed to generate print');
      return false;
    }
  };

  const downloadSavedReceiptPdf = async (receiptId) => {
    try {
      const token = localStorage.getItem('token');

      if (!token) {
        throw new Error('Login token not found. Please login again.');
      }

      const response = await fetch(
        `${process.env.REACT_APP_API_BASE_URL}/api/print/receive-payment/${receiptId}/pdf?size=${printSize}&lang=${encodeURIComponent(
          getCurrentLanguage()
        )}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!response.ok) {
        throw new Error(await failMessage(response, 'Failed to generate PDF'));
      }

      const pdfBlob = await response.blob();

      if (!pdfBlob.size) throw new Error('Failed to generate PDF');

      const pdfUrl = window.URL.createObjectURL(pdfBlob);

      const contentDisposition = response.headers.get('content-disposition');

      let fileName = 'Receive-Payment-Receipt.pdf';

      const fileNameMatch = contentDisposition?.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);

      if (fileNameMatch?.[1]) {
        fileName = fileNameMatch[1].replace(/['"]/g, '').trim();
      }

      const downloadLink = document.createElement('a');

      downloadLink.href = pdfUrl;
      downloadLink.download = fileName;

      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();

      window.URL.revokeObjectURL(pdfUrl);
      return true;
    } catch (error) {
      console.error('❌ Receive Payment PDF Error:', error);

      alert(error.message || 'Failed to generate PDF');
      return false;
    }
  };

  // A saved record prints from its own id. A new receipt is saved exactly once (handleSubmit) and then output from that saved
  // record: its number is the one the server (or the offline writer) issued, never one estimated from the customer's history.
  const handlePrint = async (e) => {
    if (id) {
      await printSavedReceipt(id);
      return;
    }

    await handleSubmit(e, 'print');
  };

  const handleExportPDF = async (e) => {
    if (id) {
      await downloadSavedReceiptPdf(id);
      return;
    }

    await handleSubmit(e, 'pdf');
  };

  const formState = {
    formData: {
      ...formData,
      attachments: [],
    },
    customerName,
    selectedCustomerType,
    paymentEntries,
  };

  const restoreReceivePaymentDraft = useCallback((valueOrUpdater) => {
    const defaultState = {
      formData: {
        customer: '',
        partyId: '',
        date: getBusinessDateInputValue(),
        time: getBusinessTimeInputValue(),
        amount: '',
        paymentType: 'Cash',
        discountAmount: '',
        account: '',
        description: '',
        attachments: [],
      },
      customerName: '',
      selectedCustomerType: 'customer',
      paymentEntries: [
        {
          account: '',
          amount: '',
          paymentType: 'Cash',
        },
      ],
    };

    const data =
      typeof valueOrUpdater === 'function' ? valueOrUpdater(defaultState) : valueOrUpdater;

    if (!data || typeof data !== 'object') return;

    const savedFormData = data.formData || {};

    setFormData({
      customer: savedFormData.customer || '',
      partyId: savedFormData.partyId || '',
      date: savedFormData.date || getBusinessDateInputValue(),
      time: savedFormData.time || getBusinessTimeInputValue(),
      amount: savedFormData.amount || '',
      paymentType: savedFormData.paymentType || 'Cash',
      discountAmount: savedFormData.discountAmount || '',
      account: savedFormData.account || '',
      description: savedFormData.description || '',
      attachments: [],
    });

    setCustomerName(data.customerName || '');

    setSelectedCustomerType(data.selectedCustomerType || 'customer');

    const restoredEntries =
      Array.isArray(data.paymentEntries) && data.paymentEntries.length > 0
        ? data.paymentEntries.map((entry) => ({
            account: entry?.account || '',
            amount: entry?.amount || '',
            paymentType: entry?.paymentType || 'Cash',
          }))
        : [
            {
              account: '',
              amount: '',
              paymentType: 'Cash',
            },
          ];

    setPaymentEntries(restoredEntries);
  }, []);

  const shouldSaveReceivePaymentDraft = useCallback((draft) => {
    if (!draft) return false;

    const hasCustomer =
      Boolean(draft.customerName?.trim()) ||
      Boolean(draft.formData?.customer) ||
      Boolean(draft.formData?.partyId);

    const hasPayments =
      Array.isArray(draft.paymentEntries) &&
      draft.paymentEntries.some((entry) => Boolean(entry?.amount) || Boolean(entry?.account));

    const hasOtherData =
      Boolean(draft.formData?.description?.trim()) ||
      Number(draft.formData?.discountAmount || 0) > 0;

    return hasCustomer || hasPayments || hasOtherData;
  }, []);

  const { clear } = useFormPersist(
    !id ? 'receive_payment_draft' : null,
    formState,
    restoreReceivePaymentDraft,
    {
      expiryHours: 24,
      delay: 500,
      shouldSave: shouldSaveReceivePaymentDraft,
    }
  );
  // A new offline settlement is dated on today's Pakistan business date: a restored draft must not carry an older
  // date into the offline writer (this runs after the draft restore effect declared above). Existing records (id) and offline corrections keep their own date; online is unchanged.
  useEffect(() => {
    if (!local || id || correction.id) return;
    const today = getBusinessDateInputValue();
    setFormData((previous) => (previous.date === today ? previous : { ...previous, date: today, time: getBusinessTimeInputValue() }));
  }, [local, id, correction.id]);

  const filteredSuggestions = useMemo(() => {
    const search = customerName.trim().toLowerCase();

    if (!search) return [];

    return [
      ...customers
        .filter((c) => (c.name || '').toLowerCase().includes(search))
        .map((c) => ({
          ...c,
          selectType: 'customer',
          badge: 'Customer',
        })),

      ...parties
        .filter((p) => (p.name || '').toLowerCase().includes(search))
        .map((p) => ({
          ...p,
          selectType: 'party',
          badge: 'Party',
        })),
    ].slice(0, 10);
  }, [customerName, customers, parties]);

  // Save, Print and PDF share one lock so a receipt can never be submitted twice at the same time.
  const handleSubmit = async (e, type = 'close') => {
    e.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;

    try {
      await submitReceipt(e, type);
    } finally {
      submitLock.current = false;
    }
  };

  // Output of a receipt that has just been saved. Online it reads the saved record; offline it renders the saved local document.
  const deliverSavedReceipt = async (kind, saved, printWindow) => {
    if (!saved || (!saved.id && !saved.localId)) {
      printWindow?.close();
      alert('Receipt saved');
      return false;
    }

    if (local) {
      if (kind === 'print') {
        await localPreview.open(saved.localId, { autoPrint: true, returnTo: '/dashboard' });
        return true;
      }

      try {
        const bytes = await tradingLocal('render', saved.localId, getCurrentLanguage(), 'pdf');
        const url = window.URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `Receive-Payment-${saved.number || saved.localId}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        navigate('/dashboard');
        return true;
      } catch (error) {
        console.error('❌ Receive Payment offline PDF Error:', error);
        alert(error.message || 'Failed to generate PDF');
        return false;
      }
    }

    return kind === 'print' ? printSavedReceipt(saved.id, printWindow) : downloadSavedReceiptPdf(saved.id);
  };

  const submitReceipt = async (e, type) => {

    if (id && !canEditReceivePayments) {
      alert('You do not have permission to edit receive payments');
      return;
    }

    if (!id && !canCreateReceivePayments) {
      alert('You do not have permission to create receive payments');
      return;
    }

    if ((!formData.customer && !formData.partyId) || paymentEntries.length === 0) {
      alert(t('alerts.addAtLeastOnePayment'));
      return;
    }

    const currentBalance = Number(customerBalance || 0);

    const totalAmount = paymentEntries.reduce((sum, p) => sum + Number(p.amount || 0), 0);

    const discountAmount = Number(formData.discountAmount || 0);

    const finalAmount = totalAmount + discountAmount;

    if (currentBalance <= 0 && finalAmount > 0) {
      const ok = window.confirm(
        '⚠️ This customer has no pending balance. This payment will be recorded as advance. Do you want to continue?'
      );
      if (!ok) return;
    }

    const data = new FormData();
    Object.entries(formData).forEach(([key, value]) => {
      if (key !== 'attachments' && value !== null) {
        data.append(key, value);
      }
    });

    (formData.attachments || []).forEach((file) => {
      if (file instanceof File) {
        data.append('attachments', file);
      }
    });

    const keepAttachmentKeys = (formData.attachments || [])
      .filter((f) => !('lastModified' in f))
      .map((f) => f.key);

    data.append('keepAttachmentKeys', JSON.stringify(keepAttachmentKeys));

    data.append('paymentEntries', JSON.stringify(paymentEntries));

    data.append('discountAmount', formData.discountAmount || 0);

    // Print opens its window now, while the click is still being handled, so the browser does not block it after saving.
    if (correction.id && (type === 'print' || type === 'pdf')) {
      alert('Save the correction first; the corrected receipt can then be printed from its saved record.');
      return;
    }

    const outputKind = !id && (type === 'print' || type === 'pdf') ? type : null;
    let printWindow = null;

    if (outputKind === 'print' && !local) {
      printWindow = window.open('', '_blank');

      if (!printWindow) {
        alert('Please allow popups to print the receipt');
        return;
      }
    }

    // Set once the receipt is really saved; output problems after that point never save again.
    let savedReceipt = null;

    try {
      setLoading(true);

      if (local && correction.id) {
        await submitSettlementCorrection(correction, data, false);
        clear();
        navigate('/offline', { replace: true });
        return;
      } else if (local) {
        if (id || createRequestKey.current) throw new Error('Verify the online settlement before re-entering it.');
        const issued = await saveLocalSettlement(offlineTicket, data, false, currentBalance <= 0 && discountAmount === 0);
        savedReceipt = { localId: issued?.source?.id, number: issued?.source?.number };
        clear();
      } else if (id) {
        await updateReceivePayment(id, data);

        alert(t('alerts.paymentUpdated'));
      } else {
        createRequestKey.current ||= Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('');
        const created = await createReceivePayment(data, createRequestKey.current);
        createRequestKey.current = null;
        savedReceipt = { id: created?.data?._id, number: created?.data?.billNo };

        clear();
      }

      if (outputKind) {
        const delivered = await deliverSavedReceipt(outputKind, savedReceipt, printWindow);
        resetForm();

        if (!delivered) {
          // Saved but the output failed: open the saved record, where Print and PDF only read it and can be retried safely.
          if (savedReceipt?.localId) await localPreview.open(savedReceipt.localId, { returnTo: '/dashboard' });
          else if (savedReceipt?.id) navigate(`/receive-payments/edit/${savedReceipt.id}`, { replace: true });
          else navigate('/dashboard');
          return;
        }

        if (!local) navigate('/dashboard');
        return;
      }

      if (type === 'new') {
        if (id) {
          navigate('/receive-payments/new', {
            replace: true,
          });
        }

        resetForm();
        return;
      }

      if (type === 'close') {
        if (!id) {
          resetForm();
        }

        navigate('/dashboard');
        return;
      }
    } catch (err) {
      if (printWindow && !savedReceipt) printWindow.close();

      if (err?.response?.data?.code === 'CONVERTED_HISTORICAL_RECORD') {
        alert('This is a historical record linked to a converted Customer or Party. Historical accounting cannot be edited. You can view, print or close this record.');
        return;
      }
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };
  const totalDebit = customerLedger.reduce((sum, e) => sum + (e.debit || 0), 0);
  const totalCredit = customerLedger.reduce((sum, e) => sum + (e.credit || 0), 0);

  const closingBalance =
    customerLedger.length > 0
      ? Number(customerLedger[customerLedger.length - 1]?.runningBalance || 0)
      : Number(customerBalance || 0);

  return (
    <>
      {editLoading && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/20">
          <div className="rounded-lg bg-white px-6 py-4 shadow-xl font-semibold">
            Receive Payment Loading...
          </div>
        </div>
      )}

      <div className="p-3 md:p-6 bg-gray-50 h-full overflow-auto md:overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* LEFT SIDE - FORM */}
          <form
            onSubmit={(e) => handleSubmit(e, 'close')}
            className="lg:col-span-2 bg-gradient-to-br from-white via-gray-50 to-gray-100 shadow-xl rounded-xl md:rounded-2xl p-3 md:p-4 grid grid-cols-1 md:grid-cols-2 gap-y-2 gap-x-3 border border-gray-200 content-start"
          >
            <h2 className="text-xl font-bold md:col-span-2 mb-2">
              {id ? t('payment.edit') : t('payment.new')}
            </h2>
            <div className="md:col-span-2"><InvoiceCorrectionNotice correction={correction} /></div>

            {/* CUSTOMER (SEARCH + SUGGESTIONS) */}
            <div
              style={{
                position: 'relative',
                overflow: 'visible',
              }}
            >
              <label className="text-xs font-semibold text-gray-600 mb-1 block">
                {t('customer')}
              </label>

              <input
                placeholder={t('customer.search')}
                value={customerName}
                onChange={(e) => {
                  const value = e.target.value;

                  setCustomerName(value);
                  setShowSuggestions(true);

                  setSelectedCustomerType('customer');

                  setFormData((previous) => ({
                    ...previous,
                    customer: '',
                    partyId: '',
                  }));

                  setCustomerLedger([]);
                }}
                onFocus={() => setShowSuggestions(true)}
                className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
              />

              {showSuggestions && customerName && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    left: 0,
                    right: 0,
                    background: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: 8,
                    maxHeight: 180,
                    overflowY: 'auto',
                    zIndex: 50,
                  }}
                >
                  {filteredSuggestions.map((c) => (
                    <div
                      key={c._id}
                      onClick={() => {
                        setCustomerName(c.name);
                        setSelectedCustomerType(c.selectType);

                        setFormData((prev) => ({
                          ...prev,
                          customer: c.selectType === 'customer' ? c._id : '',
                          partyId: c.selectType === 'party' ? c._id : '',
                        }));

                        setShowSuggestions(false);
                      }}
                      style={{
                        padding: '8px 10px',
                        cursor: 'pointer',
                        borderBottom: '1px solid #f1f5f9',
                      }}
                    >
                      {c.name} {c.badge === 'Party' ? '🟣 Party' : ''}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {/* DATE + TIME (MOBILE SAME ROW) */}
            <div className="grid grid-cols-2 gap-2 md:contents">
              {/* DATE */}
              <div>
                <label className="text-xs font-semibold text-gray-600 mb-1 block">
                  {t('date')}
                </label>
                <input
                  type="date"
                  name="date"
                  value={formData.date}
                  onChange={handleChange}
                  className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>

              {/* TIME */}
              <div>
                <label className="text-xs font-semibold text-gray-600 mb-1 block">
                  {t('time')}
                </label>
                <input
                  type="time"
                  name="time"
                  value={formData.time}
                  onChange={handleChange}
                  className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>
            {/* ATTACHMENTS */}
            <div className="md:col-span-2">
              <label className="text-xs font-semibold text-gray-600 mb-1 block">
                {t('attachment')} <span className="text-gray-400">(Max 3)</span>
              </label>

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
                disabled={(formData.attachments || []).length >= 3}
                className={`px-3 py-2 rounded-lg text-sm shadow ${
                  (formData.attachments || []).length >= 3
                    ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                📎 Add Files ({(formData.attachments || []).length}/3)
              </button>

              {formData.attachments?.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap mt-2">
                  {formData.attachments.map((file, index) => {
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
                              setFormData((prev) => ({
                                ...prev,
                                attachments: prev.attachments.filter((_, i) => i !== index),
                              }));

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
              )}
            </div>
            <div className="md:col-span-2">
              <label className="text-xs font-semibold text-gray-600 mb-1 block">
                {t('description')}
              </label>
              <textarea
                name="description"
                value={formData.description}
                onChange={handleChange}
                className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
                rows="2"
              />
            </div>

            {/* PAYMENTS */}
            <div className="md:col-span-2">
              <label className="text-sm font-semibold mb-2 block">{t('payment.payments')}</label>

              {paymentEntries.map((entry, index) => (
                <div
                  key={index}
                  className="grid grid-cols-12 gap-1 md:gap-2 items-center mb-1 md:mb-2"
                >
                  <select
                    className="col-span-5 border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500"
                    value={entry.account}
                    onChange={(e) =>
                      setPaymentEntries((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, account: e.target.value } : item
                        )
                      )
                    }
                    required
                  >
                    <option value="">{t('expense.selectAccount')}</option>
                    {accounts.map((a) => (
                      <option key={a._id} value={a._id}>
                        {a.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="col-span-3 border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm"
                    value={entry.paymentType || formData.paymentType}
                    onChange={(e) =>
                      setPaymentEntries((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, paymentType: e.target.value } : item
                        )
                      )
                    }
                  >
                    <option>{t('payment.cash')}</option>
                    <option>{t('payment.online')}</option>
                    <option>{t('payment.cheque')}</option>
                  </select>

                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={t('amount')}
                    className="col-span-3 border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm text-right shadow-sm no-spinner"
                    value={entry.amount}
                    onChange={(e) =>
                      setPaymentEntries((prev) =>
                        prev.map((item, i) =>
                          i === index
                            ? {
                                ...item,
                                amount:
                                  sanitizeMoneyInput(e.target.value) ?? item.amount,
                              }
                            : item
                        )
                      )
                    }
                    required
                  />

                  <button
                    type="button"
                    onClick={() => setPaymentEntries((prev) => prev.filter((_, i) => i !== index))}
                    className="col-span-1 text-red-500 text-sm md:text-lg"
                  >
                    ✕
                  </button>
                </div>
              ))}

              <button
                type="button"
                onClick={() =>
                  setPaymentEntries((prev) => [
                    ...prev,
                    { account: '', amount: '', paymentType: formData.paymentType },
                  ])
                }
                className="text-blue-600 text-sm mt-1 font-medium hover:text-blue-800"
              >
                + {t('payment.addAnother')}
              </button>

              <div className="flex justify-end mt-2">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Discount"
                  className="w-32 border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 text-xs md:text-sm text-right shadow-sm no-spinner"
                  name="discountAmount"
                  value={formData.discountAmount || ''}
                  onChange={handleChange}
                />
              </div>

              <div className="flex justify-end items-center gap-2 mt-4">
                {canViewReceivePayments && (
                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={loading || pdfLoading}
                    className="bg-gradient-to-r from-gray-700 to-gray-900 text-white px-3 py-2 rounded-xl shadow disabled:opacity-50"
                  >
                    🖨
                  </button>
                )}

                {canViewReceivePayments && (
                  <button
                    type="button"
                    disabled={pdfLoading || loading}
                    onClick={async (e) => {
                      try {
                        setPdfLoading(true);
                        await handleExportPDF(e);
                      } finally {
                        setPdfLoading(false);
                      }
                    }}
                    className="text-white px-3 py-2 rounded-xl shadow"
                    style={{
                      cursor: pdfLoading ? 'not-allowed' : 'pointer',
                      opacity: pdfLoading ? 0.7 : 1,
                      background: pdfLoading
                        ? '#9ca3af'
                        : 'linear-gradient(to right, #ef4444, #b91c1c)',
                    }}
                  >
                    {pdfLoading ? `⏳ ${t('pdf.preparing')}` : 'PDF'}
                  </button>
                )}

                <div className="w-full md:w-56 rounded-lg md:rounded-xl p-2 md:p-3 bg-gradient-to-r from-blue-50 to-blue-100 border border-blue-200 shadow-sm">
                  <div className="flex justify-between font-semibold text-sm">
                    <span>{t('total')}</span>
                    <span>
                      {formatMoneyDisplay(
                        paymentEntries.reduce((sum, p) => sum + Number(p.amount || 0), 0) +
                        Number(formData.discountAmount || 0)
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* ACTION BUTTONS */}
            <div className="md:col-span-2 flex flex-wrap justify-between md:justify-end items-center gap-2 md:gap-3 mt-3 md:mt-4">
              {((id && canEditReceivePayments) || (!id && canCreateReceivePayments)) && (
                <>
                  <button
                    type="submit"
                    disabled={loading || pdfLoading}
                    className={`bg-gradient-to-r from-green-500 to-emerald-600 text-white px-3 py-1.5 rounded-xl shadow ${
                      loading ? 'opacity-50 cursor-not-allowed' : ''
                    }`}
                  >
                    {id ? t('updateClose') : t('saveClose')}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => handleSubmit(e, 'new')}
                    disabled={loading || pdfLoading}
                    className={`bg-gradient-to-r from-blue-500 to-indigo-600 text-white px-3 py-1.5 rounded-xl shadow ${
                      loading ? 'opacity-50 cursor-not-allowed' : ''
                    }`}
                  >
                    {loading ? t('saving') : t('saveNew')}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleRevert}
                className="bg-gradient-to-r from-gray-400 to-gray-500 text-white px-3 py-1.5 rounded-xl shadow"
              >
                {id ? t('common.revert') : t('clear')}
              </button>

              <select
                value={printSize}
                onChange={(e) => {
                  setPrintSize(e.target.value);
                  localStorage.setItem('receivePrintSize', e.target.value);
                }}
                className="border border-gray-200 rounded-xl px-2 py-1 text-sm"
              >
                <option value="standard">A4</option>
                <option value="narrow">A5</option>
                <option value="thermal">Thermal</option>
              </select>
            </div>
          </form>

          {/* RIGHT SIDE - LEDGER */}
          {!isMobile && (
            <div
              ref={printRef}
              className="lg:col-span-2 bg-white shadow-xl rounded-2xl p-4 h-[calc(100vh-120px)] overflow-y-auto"
            >
              <h3 className="text-lg font-semibold mb-3">{t('customer.ledgerPreview')}</h3>

              {ledgerLoading && (
                <div className="text-center text-sm text-gray-500 py-3">Ledger Loading...</div>
              )}

              <table className="w-full text-xs border rounded-xl overflow-hidden">
                <thead className="sticky top-0 bg-gray-100 z-10">
                  <tr>
                    <th className="p-2 border">{t('date')}</th>
                    <th className="p-2 border">{t('billNo')}</th>
                    <th className="p-2 border">{t('description')}</th>
                    <th className="p-2 border">{t('debit')}</th>
                    <th className="p-2 border">{t('credit')}</th>
                    <th className="p-2 border">{t('balance')}</th>
                  </tr>
                </thead>

                <tbody>
                  {customerLedger.map((e, i) => (
                    <tr key={i} className="hover:bg-blue-50 even:bg-gray-50 transition">
                      <td className="p-2 border">{formatBusinessDateForDisplay(e.date)}</td>
                      <td className="p-2 border">{e.billNo || '-'}</td>
                      <td className="p-2 border">{e.description || '-'}</td>
                      <td className="p-2 border text-right font-medium text-green-700">
                        {formatMoneyDisplay(e.credit)}
                      </td>
                      <td className="p-2 border text-right font-medium text-red-600">
                        {formatMoneyDisplay(e.debit)}
                      </td>
                      <td className="p-2 border text-right font-bold text-blue-700">
                        {formatMoneyDisplay(e.runningBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-blue-50 font-semibold">
                    <td className="p-2 border" colSpan="3">
                      Total
                    </td>

                    <td className="p-2 border text-right text-green-700">
                      {formatMoneyDisplay(totalCredit)}
                    </td>

                    <td className="p-2 border text-right text-red-600">{formatMoneyDisplay(totalDebit)}</td>

                    <td className="p-2 border text-right text-blue-700 font-bold">
                      {formatMoneyDisplay(closingBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
        <AttachmentViewerModal
          attachment={modalAttachment}
          onClose={() => setModalAttachment(null)}
        />
      </div>
    </>
  );
};

export default ReceivePaymentForm;
