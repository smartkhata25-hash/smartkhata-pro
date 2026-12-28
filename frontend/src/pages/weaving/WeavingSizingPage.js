import { t } from '../../i18n/i18n';
import { formatMoneyDisplay } from '../../utils/money';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FaBoxes,
  FaChevronDown,
  FaChevronUp,
  FaFileInvoiceDollar,
  FaIndustry,
  FaListAlt,
  FaRedoAlt,
  FaTruckLoading,
} from 'react-icons/fa';

import SearchableCreatableSelect from '../../components/weaving/SearchableCreatableSelect';
import WeavingCounterpartySelect from '../../components/weaving/WeavingCounterpartySelect';
import WeavingRecordDetailModal from '../../components/weaving/WeavingRecordDetailModal';
import { useWeavingFeedback } from '../../components/weaving/WeavingFeedbackModal';
import { getYarnStockSummary } from '../../services/weavingYarnStockService';
import {
  autoYarnWeight,
  defaultPackageProfileFor,
  LBS_TO_KG,
  packageProfilesFor,
  roundYarnQuantity,
} from '../../utils/weaving/yarnPackaging';

import {
  createSizingIssue,
  createSizingReceipt,
  createSizingReturn,
  createSizingBill,
  getCommercialMeta,
  getSizingMaterialLedger,
  getSizingMeta,
  getSizingBillById,
  getSizingStock,
  listSizingBills,
  listSizingIssues,
  listSizingReceipts,
  listSizingReturns,
  voidSizingBill,
  voidSizingIssue,
  voidSizingReceipt,
  voidSizingReturn,
  updateSizingBill,
  updateSizingIssue,
  updateSizingReceipt,
  updateSizingReturn,
} from '../../services/weavingCommercialService';

import { formatBusinessDateForDisplay, getBusinessDateInputValue } from '../../utils/localDateTime';
import {
  formatWeavingCount,
  formatWeavingNumber,
} from '../../utils/weaving/numberDisplay';

const control =
  'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 hover:border-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100';

const textarea =
  'mt-1 min-h-[78px] w-full resize-y rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 hover:border-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100';

const today = () => getBusinessDateInputValue();

const money = (value) =>
  `Rs. ${formatMoneyDisplay(value)}`;

const lbsFromKg = (value) => roundYarnQuantity(Number(value || 0) / LBS_TO_KG);

const SignedQuantity = ({ incoming, outgoing }) => {
  const inValue = Number(incoming || 0);
  const outValue = Number(outgoing || 0);
  if (inValue) return <span className="font-bold text-emerald-700">+{formatWeavingCount(inValue)}</span>;
  if (outValue) return <span className="font-bold text-rose-700">-{formatWeavingCount(outValue)}</span>;
  return <span className="text-slate-400">-</span>;
};

const dueFrom = (date, days) => {
  if (!date || !Number(days)) return '';

  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + Number(days));

  return value.toISOString().slice(0, 10);
};

const Field = ({ label, children, className = '' }) => (
  <label className={`block min-w-0 text-sm font-medium text-slate-700 ${className}`}>
    <span className="block min-h-[20px] leading-5">{label}</span>
    {children}
  </label>
);

const WeavingSizingPage = () => {
  const [params, setParams] = useSearchParams();
  const requestedTab = ['issue', 'receiving', 'return', 'bill', 'stock', 'ledger', 'list'].includes(params.get('tab'))
    ? params.get('tab')
    : 'issue';
  const [tab, setTab] = useState(requestedTab);
  const requestedListType = params.get('type') || 'combined';

  const [meta, setMeta] = useState({
    parties: [],
    yarns: [],
    godowns: [],
    contracts: [],
    issues: [],
    receipts: [],
    fabrics: [],
    productionParties: [],
  });

  const [commercial, setCommercial] = useState({
    paymentAccounts: [],
  });

  const [rows, setRows] = useState([]);
  const [listFilters, setListFilters] = useState({
    search: '',
    dateRange: 'all',
    from: '',
    to: '',
    sizingPartyId: params.get('sizingPartyId') || '',
    yarnId: params.get('yarnId') || '',
    ownershipType: params.get('ownershipType') || '',
    ownerPartyId: params.get('ownerPartyId') || '',
    paymentStatus: '',
  });
  const [notice, setNotice] = useState(null);
  useWeavingFeedback(notice, setNotice);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null);

  const [additionalOpen, setAdditionalOpen] = useState(false);
  const [eligibleGodowns, setEligibleGodowns] = useState([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const [receivingMoreOpen, setReceivingMoreOpen] = useState(false);
  const [returnMoreOpen, setReturnMoreOpen] = useState(false);
  const [sameReturnChallan, setSameReturnChallan] = useState(true);
  const [sameBillChallan, setSameBillChallan] = useState(true);
  const returnChallanDraft = useRef('');
  const billInvoiceDraft = useRef('');
  const [billDetail, setBillDetail] = useState(null);

  const [issue, setIssue] = useState({
    issueNo: '',
    date: today(),

    sizingPartyId: '',
    contractId: '',
    fabricQualityId: '',
    ownershipType: 'own',
    ownerPartyId: '',
    productionMode: 'own',

    sourceGodownId: '',
    yarnId: '',

    quantityKg: '',
    quantityLbs: '',

    gatePassNo: '',
    lotReference: '',
    notes: '',

    packageType: '',
    packageQty: '',
    smallCones: '',
    largeCones: '',
    packageWeight: '',
    packageWeightUnit: 'LBS',
    smallConesPerPackage: '',
    largeConesPerPackage: '',
    coneSize: '',
    conesPerPackage: '',
    extraCones: '',
  });

  const [receipt, setReceipt] = useState({
    receiptNo: '',
    partyReceiptNo: '',
    contractId: '',
    fabricQualityId: '',
    ownershipType: '',
    ownerPartyId: '',
    date: today(),

    sizingPartyId: '',
    issueId: '',

    beamCount: '',
    length: '',
    ends: '',

    yarnGrossWeightKg: '',
    gullaWeightKg: '',
    packingWeightKg: '',
    bardanaWeightKg: '',
    netWeightKg: '',

    notes: '',
  });

  const [yarnReturn, setYarnReturn] = useState({
    returnNo: '',
    partyReturnNo: '',
    date: today(),

    sizingPartyId: '',
    yarnId: '',
    destinationGodownId: '',

    returnedKg: '',
    returnedLbs: '',

    packageType: '',
    packageQty: '',

    returnedSmallCones: '',
    returnedLargeCones: '',
    packageWeight: '',
    packageWeightUnit: 'LBS',
    smallConesPerPackage: '',
    largeConesPerPackage: '',

    issueId: '',
    lotReference: '',
    notes: '',
  });

  const [bill, setBill] = useState({
    billNo: '',
    partyInvoiceNo: '',
    billDate: today(),

    sizingPartyId: '',
    receiptId: '',

    billableWeightKg: '',
    ratePerKg: '',
    gstPercent: '',

    creditDays: '',
    dueDate: '',

    paidNow: '',
    paymentMethod: 'cash',
    paymentAccountId: '',
    chequeNo: '',
    chequeBank: '',
    chequeDate: '',

    notes: '',
  });

  const loadMeta = async () => {
    const [sizingMeta, commercialMeta] = await Promise.all([getSizingMeta(), getCommercialMeta()]);

    setMeta(sizingMeta);
    setCommercial(commercialMeta);

    setIssue((value) => ({
      ...value,
      issueNo: value.issueNo || sizingMeta.nextIssueNo || '',
      sizingPartyId:
        value.sizingPartyId || (sizingMeta.parties?.length === 1 ? sizingMeta.parties[0]._id : ''),
    }));

    setReceipt((value) => ({
      ...value,
      receiptNo: value.receiptNo || sizingMeta.nextReceiptNo || '',
      sizingPartyId:
        value.sizingPartyId || (sizingMeta.parties?.length === 1 ? sizingMeta.parties[0]._id : ''),
    }));

    setYarnReturn((value) => ({
      ...value,
      returnNo: value.returnNo || sizingMeta.nextReturnNo || '',
      sizingPartyId: value.sizingPartyId || (sizingMeta.parties?.length === 1 ? sizingMeta.parties[0]._id : ''),
    }));

    setBill((value) => ({
      ...value,
      billNo: value.billNo || sizingMeta.nextBillNo || '',
      sizingPartyId: value.sizingPartyId || (sizingMeta.parties?.length === 1 ? sizingMeta.parties[0]._id : ''),
    }));
    return sizingMeta;
  };

  const refreshCounterparties = async (saved) => {
    setMeta((value) => ({
      ...value,
      parties: [...value.parties.filter((row) => row._id !== saved._id), saved],
    }));
    setCommercial((value) => ({
      ...value,
      parties: [...(value.parties || []).filter((row) => row._id !== saved._id), saved],
    }));
    try {
      const [sizingMeta, commercialMeta] = await Promise.all([
        getSizingMeta(),
        getCommercialMeta({ force: true }),
      ]);
      setMeta((value) => ({ ...value, parties: sizingMeta.parties || [] }));
      setCommercial(commercialMeta);
    } catch {
      setNotice({ error: true, text: 'Sizing Party was saved, but options could not be refreshed' });
    }
  };

  const dateParams = () => {
    const now = new Date();
    const start = (d) => d.toISOString().slice(0, 10);
    const day = (offset) =>
      start(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
    if (listFilters.dateRange === 'today') return { from: day(0), to: day(0) };
    if (listFilters.dateRange === 'yesterday') return { from: day(-1), to: day(-1) };
    if (listFilters.dateRange === 'thisWeek') {
      const first = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - ((now.getDay() + 6) % 7)
      );
      return { from: start(first), to: day(0) };
    }
    if (listFilters.dateRange === 'lastWeek') {
      const last = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - ((now.getDay() + 6) % 7) - 7
      );
      return {
        from: start(last),
        to: start(new Date(last.getFullYear(), last.getMonth(), last.getDate() + 6)),
      };
    }
    if (listFilters.dateRange === 'thisMonth')
      return { from: start(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(0) };
    if (listFilters.dateRange === 'lastMonth')
      return {
        from: start(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: start(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
    if (listFilters.dateRange === 'thisYear')
      return { from: start(new Date(now.getFullYear(), 0, 1)), to: day(0) };
    if (listFilters.dateRange === 'lastYear')
      return {
        from: start(new Date(now.getFullYear() - 1, 0, 1)),
        to: start(new Date(now.getFullYear() - 1, 11, 31)),
      };
    return listFilters.dateRange === 'custom' ? { from: listFilters.from, to: listFilters.to } : {};
  };
  const loadRows = async (nextTab = tab) => {
    const query = {
      ...dateParams(),
      sizingPartyId: listFilters.sizingPartyId || undefined,
      yarnId: listFilters.yarnId || undefined,
      ownershipType: listFilters.ownershipType || undefined,
      ownerPartyId: listFilters.ownerPartyId || undefined,
    };
    if (nextTab === 'list') {
      const type = requestedListType;
      if (type === 'issue') setRows(await listSizingIssues(query));
      else if (type === 'receipt' || type === 'combined') setRows(await listSizingReceipts(query));
      else if (type === 'return') setRows(await listSizingReturns(query));
      else
        setRows(
          await listSizingBills({ ...query, paymentStatus: listFilters.paymentStatus || undefined })
        );
      return;
    }
    if (nextTab === 'stock') {
      setRows(await getSizingStock(query));
      return;
    }

    if (nextTab === 'ledger') {
      setRows(await getSizingMaterialLedger(query));
      return;
    }

    setRows([]);
  };

  useEffect(() => {
    loadMeta().catch((error) =>
      setNotice({
        error: true,
        text: error.response?.data?.message || 'Could not load Sizing',
      })
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadRows(tab).catch(() => setRows([]));
  }, [ // eslint-disable-line react-hooks/exhaustive-deps
    tab,
    requestedListType,
    listFilters.dateRange,
    listFilters.from,
    listFilters.to,
    listFilters.sizingPartyId,
    listFilters.yarnId,
    listFilters.ownershipType,
    listFilters.ownerPartyId,
    listFilters.paymentStatus,
  ]);

  useEffect(() => {
    if (requestedTab !== tab) setTab(requestedTab);
  }, [requestedTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const urlSizingPartyId = params.get('sizingPartyId') || '';
  const urlYarnId = params.get('yarnId') || '';
  const urlOwnershipType = params.get('ownershipType') || '';
  const urlOwnerPartyId = params.get('ownerPartyId') || '';

  useEffect(() => {
    if (!['stock', 'ledger'].includes(requestedTab)) return;
    setListFilters((current) => {
      if (
        current.sizingPartyId === urlSizingPartyId &&
        current.yarnId === urlYarnId &&
        current.ownershipType === urlOwnershipType &&
        current.ownerPartyId === urlOwnerPartyId
      ) return current;
      return {
        ...current,
        sizingPartyId: urlSizingPartyId,
        yarnId: urlYarnId,
        ownershipType: urlOwnershipType,
        ownerPartyId: urlOwnerPartyId,
      };
    });
  }, [requestedTab, urlOwnerPartyId, urlOwnershipType, urlSizingPartyId, urlYarnId]);

  useEffect(() => {
    const billId = params.get('billId');
    if (!billId) {
      setBillDetail(null);
      return;
    }
    getSizingBillById(billId)
      .then(setBillDetail)
      .catch((error) =>
        setNotice({
          error: true,
          text:
            error.response?.status === 404
              ? 'Source record is no longer available.'
              : error.response?.data?.message || 'Could not load Sizing bill',
        })
      );
  }, [params]);

  useEffect(() => {
    const editId = params.get('editId');
    const editType = params.get('editType');
    if (!editId || !editType) return;
    (async () => {
      if (editType === 'issue') {
        const row = (await listSizingIssues()).find((item) => item._id === editId);
        if (!row) return;
        const line = row.lines?.[0] || {};
        setIssue({
          ...issue,
          ...row,
          yarnId: line.yarnId?._id || line.yarnId || '',
          sourceGodownId: line.sourceGodownId || '',
          quantityKg: line.quantityKg || '',
          quantityLbs:
            line.quantityLbs ||
            (line.quantityKg ? String(Number(line.quantityKg) / 0.45359237) : ''),
          packageType: line.packageType || '',
          packageQty: line.packageQty || '',
          coneSize: line.coneSize || '',
          conesPerPackage: line.conesPerPackage || '',
          extraCones: line.extraCones || '',
          smallCones: line.smallCones ?? (line.coneSize === 'small' ? line.extraCones || 0 : 0),
          largeCones: line.largeCones ?? (line.coneSize === 'large' ? line.extraCones || 0 : 0),
          packageWeight: line.packageWeight || '',
          packageWeightUnit: line.packageWeightUnit || 'LBS',
          smallConesPerPackage: line.smallConesPerPackage || '',
          largeConesPerPackage: line.largeConesPerPackage || '',
          lotReference: line.lotReference || '',
          ownershipType: row.ownershipType || line.ownershipType || '',
          ownerPartyId: row.ownerPartyId || line.ownerPartyId || '',
          productionMode: row.contractId
            ? 'contract'
            : row.ownershipType === 'own'
              ? 'own'
              : 'manual',
        });
        const stock = await getYarnStockSummary({
          yarnId: line.yarnId?._id || line.yarnId,
          ownershipType: row.ownershipType || line.ownershipType || 'own',
        });
        setEligibleGodowns(
          (stock.stockRows || []).filter(
            (stockRow) =>
              stockRow.ownershipType === (row.ownershipType || line.ownershipType || 'own') &&
              String(stockRow.ownerPartyId || '') ===
                String(
                  (row.ownerPartyId || line.ownerPartyId || '')?._id ||
                    row.ownerPartyId ||
                    line.ownerPartyId ||
                    ''
                ) &&
              Number(stockRow.kg) > 0
          )
        );
        setEditing({ type: 'issue', id: editId });
        setTab('issue');
      } else if (editType === 'receipt') {
        const row = (await listSizingReceipts()).find((item) => item._id === editId);
        if (!row) return;
        setReceipt({
          ...receipt,
          ...row,
          sizingPartyId: row.sizingPartyId?._id || row.sizingPartyId,
          issueId: row.issueId?._id || row.issueId || '',
        });
        const [returns, bills] = await Promise.all([listSizingReturns(), listSizingBills()]);
        const linkedReturn = returns.find(
          (item) => String(item.sizingReceiptId?._id || item.sizingReceiptId) === editId
        );
        const linkedBill = bills.find(
          (item) => String(item.receiptId?._id || item.receiptId) === editId
        );
        if (linkedReturn) {
          setYarnReturn({
            ...yarnReturn,
            ...linkedReturn,
            sizingPartyId: linkedReturn.sizingPartyId?._id || linkedReturn.sizingPartyId,
            yarnId: linkedReturn.yarnId?._id || linkedReturn.yarnId,
            destinationGodownId: linkedReturn.godownId?._id || linkedReturn.godownId || '',
            returnedKg: linkedReturn.quantityKg || '',
            returnedLbs:
              linkedReturn.quantityLbs ||
              (linkedReturn.quantityKg ? String(Number(linkedReturn.quantityKg) / 0.45359237) : ''),
            returnedSmallCones: linkedReturn.smallCones || '',
            returnedLargeCones: linkedReturn.largeCones || '',
            packageWeight: linkedReturn.packageWeight || '',
            packageWeightUnit: linkedReturn.packageWeightUnit || 'LBS',
            smallConesPerPackage: linkedReturn.smallConesPerPackage || '',
            largeConesPerPackage: linkedReturn.largeConesPerPackage || '',
          });
          setSameReturnChallan(linkedReturn.partyReturnNo === row.partyReceiptNo);
          setReturnOpen(true);
        }
        if (linkedBill) {
          const payment =
            linkedBill.paymentTransactionIds?.find((item) => item.status === 'posted') || {};
          setBill({
            ...bill,
            ...linkedBill,
            sizingPartyId: linkedBill.sizingPartyId?._id || linkedBill.sizingPartyId,
            receiptId: editId,
            paidNow: linkedBill.paidAmount || '',
            paymentMethod: payment.paymentMethod || 'cash',
            paymentAccountId: payment.paymentAccountId || '',
            chequeNo: payment.chequeNo || '',
            chequeBank: payment.chequeBank || '',
            chequeDate: payment.chequeDate || '',
          });
          setSameBillChallan(linkedBill.partyInvoiceNo === row.partyReceiptNo);
          setBillOpen(true);
        }
        setEditing({ type: 'receipt', id: editId });
        setTab('receiving');
      } else if (editType === 'return') {
        const row = (await listSizingReturns()).find((item) => item._id === editId);
        if (!row) return;
        const receiptId = row.sizingReceiptId?._id || row.sizingReceiptId;
        if (receiptId) {
          setParams({ tab: 'receiving', editType: 'receipt', editId: receiptId });
          return;
        }
        setYarnReturn({
          ...yarnReturn,
          ...row,
          sizingPartyId: row.sizingPartyId?._id || row.sizingPartyId,
          yarnId: row.yarnId?._id || row.yarnId,
          destinationGodownId: row.godownId?._id || row.godownId || '',
          returnedKg: row.quantityKg || '',
        });
        setReturnOpen(true);
        setEditing({ type: 'return', id: editId });
        setTab('return');
      } else if (editType === 'bill') {
        const row = (await listSizingBills()).find((item) => item._id === editId);
        const receiptId = row?.receiptId?._id || row?.receiptId;
        if (receiptId) {
          setParams({ tab: 'receiving', editType: 'receipt', editId: receiptId });
          return;
        }
        if (!row) return;
        const payment = row.paymentTransactionIds?.find((item) => item.status === 'posted') || {};
        setBill({
          ...bill,
          ...row,
          sizingPartyId: row.sizingPartyId?._id || row.sizingPartyId,
          paidNow: row.paidAmount || '',
          paymentMethod: payment.paymentMethod || 'cash',
          paymentAccountId: payment.paymentAccountId || '',
          chequeNo: payment.chequeNo || '',
          chequeBank: payment.chequeBank || '',
          chequeDate: payment.chequeDate || '',
        });
        setBillOpen(true);
        setEditing({ type: 'bill', id: editId });
        setTab('bill');
      }
    })().catch((error) =>
      setNotice({
        error: true,
        text: error.response?.data?.message || 'Could not load source transaction',
      })
    );
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeBillDetail = () => {
    const next = new URLSearchParams(params);
    next.delete('billId');
    setParams(next, { replace: true });
    setBillDetail(null);
  };
  const voidSizingRow = async (type, id, event) => {
    event.stopPropagation();
    if (!window.confirm('Delete this posted record by safely voiding its active effects?')) return;
    const actions = {
      issue: voidSizingIssue,
      receipt: voidSizingReceipt,
      combined: voidSizingReceipt,
      return: voidSizingReturn,
      bill: voidSizingBill,
    };
    try {
      await actions[type](id, 'Deleted from Sizing list');
      await Promise.all([loadRows('list'), loadMeta()]);
      setNotice({ text: 'Record safely voided.' });
    } catch (error) {
      setNotice({
        error: true,
        text: error.response?.data?.message || 'Could not void this record.',
      });
    }
  };

  const gross = Number(bill.billableWeightKg || 0) * Number(bill.ratePerKg || 0);

  const gstAmount = gross * (Number(bill.gstPercent || 0) / 100);

  const billTotal = gross + gstAmount;

  const options = (items, label = 'name') =>
    items.map((row) => (
      <option key={row._id} value={row._id}>
        {row[label] || row.name}
      </option>
    ));

  const selectIssueYarn = async (yarnId, yarn) => {
    const profile = defaultPackageProfileFor(yarn);
    setIssue((current) => ({
      ...current,
      yarnId,
      sourceGodownId: '',
      packageType: profile?.packageType || '',
      packageWeight: profile?.packageWeight || '',
      packageWeightUnit: profile?.packageWeightUnit || 'LBS',
      smallConesPerPackage: profile?.smallConesPerPackage || '',
      largeConesPerPackage: profile?.largeConesPerPackage || '',
    }));
    setEligibleGodowns([]);
    if (!yarnId) return;
    setStockLoading(true);
    try {
      const summary = await getYarnStockSummary({ yarnId, ownershipType: 'own' });
      const rows = (summary.stockRows || []).filter(
        (row) => row.ownershipType === 'own' && Number(row.kg) > 0
      );
      setEligibleGodowns(rows);
      if (rows.length === 1)
        setIssue((current) => ({ ...current, sourceGodownId: rows[0].godownId }));
    } catch (error) {
      setNotice({
        error: true,
        text: error.response?.data?.message || 'Could not load available Yarn stock.',
      });
    } finally {
      setStockLoading(false);
    }
  };

  const updateIssuePacking = (changes) =>
    setIssue((current) => {
      const yarn = meta.yarns.find((row) => String(row._id) === String(current.yarnId));
      const next = { ...current, ...changes };
      if (Object.prototype.hasOwnProperty.call(changes, 'packageType')) {
        const profile = packageProfilesFor(yarn).find(
          (row) => row.packageType === changes.packageType
        );
        Object.assign(next, {
          packageWeight: profile?.packageWeight || '',
          packageWeightUnit: profile?.packageWeightUnit || 'LBS',
          smallConesPerPackage: profile?.smallConesPerPackage || '',
          largeConesPerPackage: profile?.largeConesPerPackage || '',
        });
      }
      const weight = autoYarnWeight(next);
      return { ...next, quantityLbs: weight.lbs ?? '', quantityKg: weight.kg ?? '' };
    });

  const productionDefaults = (contractId, selectedIssue) => {
    const context =
      selectedIssue?.productionContext ||
      meta.contracts.find((row) => String(row._id) === String(contractId))?.productionContext;
    return {
      contractId: context?.contractId || '',
      fabricQualityId: context?.fabricQualityId || '',
      ownershipType: context?.ownershipType || '',
      ownerPartyId: context?.ownerPartyId || '',
    };
  };

  const eligibleReceivingIssues = (sizingPartyId) => {
    const used = new Set(
      (meta.receipts || [])
        .map((row) => String(row.issueId?._id || row.issueId || ''))
        .filter(Boolean)
    );

    return (meta.issues || [])
      .filter(
        (row) =>
          String(row.sizingPartyId?._id || row.sizingPartyId) === String(sizingPartyId) &&
          !used.has(String(row._id))
      )
      .sort(
        (a, b) =>
          String(a.date || '').localeCompare(String(b.date || '')) ||
          String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      );
  };

  const selectReceivingIssue = (issueId) => {
    const selected = (meta.issues || []).find(
      (row) => String(row._id) === String(issueId)
    );
    const yarnId = selected?.lines?.[0]?.yarnId?._id || selected?.lines?.[0]?.yarnId || '';
    const yarn = meta.yarns.find((row) => String(row._id) === String(yarnId));
    const profile = defaultPackageProfileFor(yarn);

    setReceipt((current) => ({
      ...current,
      issueId: selected?._id || '',
      ...(selected ? productionDefaults(selected.contractId, selected) : {}),
    }));
    setYarnReturn((current) => ({
      ...current,
      issueId: selected?._id || '',
      yarnId,
      packageType: current.packageType || profile?.packageType || '',
      packageWeight: profile?.packageWeight || '',
      packageWeightUnit: profile?.packageWeightUnit || 'LBS',
      smallConesPerPackage: profile?.smallConesPerPackage || '',
      largeConesPerPackage: profile?.largeConesPerPackage || '',
    }));
  };

  const chooseReceivingSizing = (sizingPartyId) => {
    const candidates = eligibleReceivingIssues(sizingPartyId);
    setReceipt((current) => ({
      ...current,
      sizingPartyId,
      issueId: '',
      contractId: '',
      fabricQualityId: '',
      ownershipType: '',
      ownerPartyId: '',
    }));
    setYarnReturn((current) => ({
      ...current,
      sizingPartyId,
      issueId: '',
      yarnId: '',
    }));
    setBill((current) => ({ ...current, sizingPartyId }));

    if (candidates.length === 1) selectReceivingIssue(candidates[0]._id);
  };

  const updateReturnPacking = (changes) =>
    setYarnReturn((current) => {
      const yarn = meta.yarns.find((row) => String(row._id) === String(current.yarnId));
      const next = { ...current, ...changes };
      if (Object.prototype.hasOwnProperty.call(changes, 'packageType')) {
        const profile = packageProfilesFor(yarn).find(
          (row) => row.packageType === changes.packageType
        );
        Object.assign(next, {
          packageWeight: profile?.packageWeight || '',
          packageWeightUnit: profile?.packageWeightUnit || 'LBS',
          smallConesPerPackage: profile?.smallConesPerPackage || '',
          largeConesPerPackage: profile?.largeConesPerPackage || '',
        });
      }
      const weight = autoYarnWeight({
        ...next,
        smallCones: next.returnedSmallCones,
        largeCones: next.returnedLargeCones,
      });
      return { ...next, returnedLbs: weight.lbs ?? '', returnedKg: weight.kg ?? '' };
    });

  useEffect(() => {
    if (!editing && receipt.sizingPartyId && !receipt.issueId && meta.issues.length)
      chooseReceivingSizing(receipt.sizingPartyId);
  }, [receipt.sizingPartyId, receipt.issueId, meta.issues, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (sameReturnChallan)
      setYarnReturn((current) =>
        current.partyReturnNo === receipt.partyReceiptNo
          ? current
          : { ...current, partyReturnNo: receipt.partyReceiptNo }
      );
    if (sameBillChallan)
      setBill((current) =>
        current.partyInvoiceNo === receipt.partyReceiptNo
          ? current
          : { ...current, partyInvoiceNo: receipt.partyReceiptNo }
      );
  }, [receipt.partyReceiptNo, sameReturnChallan, sameBillChallan]);

  const clearReceiving = (numbers = meta) => {
    setReturnOpen(false);
    setBillOpen(false);
    setReceivingMoreOpen(false);
    setReturnMoreOpen(false);
    setSameReturnChallan(true);
    setSameBillChallan(true);

    setReceipt({
      receiptNo: numbers.nextReceiptNo || '',
      date: today(),

      sizingPartyId: meta.parties.length === 1 ? meta.parties[0]._id : '',
      issueId: '',
      partyReceiptNo: '',
      contractId: '',
      fabricQualityId: '',
      ownershipType: '',
      ownerPartyId: '',

      beamCount: '',
      length: '',
      ends: '',

      yarnGrossWeightKg: '',
      gullaWeightKg: '',
      packingWeightKg: '',
      bardanaWeightKg: '',
      netWeightKg: '',

      notes: '',
    });

    setYarnReturn({
      returnNo: numbers.nextReturnNo || '',
      partyReturnNo: '',
      date: today(),

      sizingPartyId: meta.parties.length === 1 ? meta.parties[0]._id : '',
      yarnId: '',
      destinationGodownId: '',

      returnedKg: '',
      returnedLbs: '',

      packageType: '',
      packageQty: '',

      returnedSmallCones: '',
      returnedLargeCones: '',
      packageWeight: '',
      packageWeightUnit: 'LBS',
      smallConesPerPackage: '',
      largeConesPerPackage: '',

      issueId: '',
      lotReference: '',
      notes: '',
    });

    setBill({
      billNo: numbers.nextBillNo || '',
      partyInvoiceNo: '',
      billDate: today(),

      sizingPartyId: meta.parties.length === 1 ? meta.parties[0]._id : '',
      receiptId: '',

      billableWeightKg: '',
      ratePerKg: '',
      gstPercent: '',

      creditDays: '',
      dueDate: '',

      paidNow: '',
      paymentMethod: 'cash',
      paymentAccountId: '',
      chequeNo: '',
      chequeBank: '',
      chequeDate: '',

      notes: '',
    });
  };

  const clearIssue = (numbers = meta) =>
    setIssue({
      issueNo: numbers.nextIssueNo || '',
      date: today(),
      sizingPartyId: meta.parties.length === 1 ? meta.parties[0]._id : '',
      contractId: '',
      fabricQualityId: '',
      ownershipType: 'own',
      ownerPartyId: '',
      productionMode: 'own',
      sourceGodownId: '',
      yarnId: '',
      quantityKg: '',
      quantityLbs: '',
      gatePassNo: '',
      lotReference: '',
      notes: '',
      packageType: '',
      packageQty: '',
      coneSize: '',
      conesPerPackage: '',
      extraCones: '',
      smallCones: '',
      largeCones: '',
      packageWeight: '',
      packageWeightUnit: 'LBS',
      smallConesPerPackage: '',
      largeConesPerPackage: '',
    });
  const cancelEdit = async () => {
    setEditing(null);
    setParams({ tab: tab === 'issue' ? 'issue' : 'receiving' }, { replace: true });
    const freshMeta = await loadMeta();
    clearIssue(freshMeta);
    clearReceiving(freshMeta);
  };

  const saveIssue = async () => {
    if (!issue.sourceGodownId) {
      setNotice({
        error: true,
        text:
          issue.yarnId && !stockLoading && !eligibleGodowns.length
            ? 'No available stock found for this Yarn.'
            : 'Select a Source Godown.',
      });
      return;
    }
    setSaving(true);
    setNotice(null);

    try {
      const payload = {
        ...issue,

        lines: [
          {
            yarnId: issue.yarnId,

            quantityKg: issue.quantityKg,
            quantityLbs: issue.quantityLbs,

            packageType: issue.packageType,

            packageQty: issue.packageQty,
            smallCones: issue.smallCones,
            largeCones: issue.largeCones,

            coneSize: issue.coneSize,

            conesPerPackage: issue.conesPerPackage,

            extraCones: issue.extraCones,

            sourceGodownId: issue.sourceGodownId,

            ownershipType: issue.ownershipType || 'own',
            ownerPartyId: issue.ownerPartyId || '',

            lotReference: issue.lotReference,
          },
        ],
      };
      if (editing?.type === 'issue') await updateSizingIssue(editing.id, payload);
      else await createSizingIssue(payload);

      setNotice({
        text:
          editing?.type === 'issue'
            ? 'Yarn Issue updated successfully'
            : 'Yarn Issue saved successfully',
      });

      setEditing(null);
      setParams({ tab: 'issue' }, { replace: true });

      // The create/update response confirms the Issue. Do not make the form wait on
      // optional metadata that also fetches unrelated commercial data.
      clearIssue({});
      getSizingMeta()
        .then((freshMeta) => {
          setMeta(freshMeta);
          setIssue((value) => ({
            ...value,
            issueNo: value.issueNo || freshMeta?.nextIssueNo || '',
          }));
        })
        .catch((refreshError) => {
          console.error('Sizing Issue metadata refresh failed:', refreshError);
          setNotice({
            error: true,
            text: 'Yarn Issue was saved, but the next issue number could not refresh. Reload before adding another Issue.',
          });
        });
    } catch (error) {
      setNotice({
        error: true,
        text: error.response?.data?.message || 'Could not save Yarn Issue',
      });
    } finally {
      setSaving(false);
    }
  };

  const totalDeductions =
    Number(receipt.gullaWeightKg || 0) +
    Number(receipt.packingWeightKg || 0) +
    Number(receipt.bardanaWeightKg || 0);
  const calculatedNetKg =
    receipt.yarnGrossWeightKg === ''
      ? ''
      : Math.round((Number(receipt.yarnGrossWeightKg || 0) - totalDeductions) * 1000000) / 1000000;
  const invalidReceivingWeight = totalDeductions > Number(receipt.yarnGrossWeightKg || 0);
  const linkedReceivingIssue = meta.issues.find((row) => String(row._id) === String(receipt.issueId));
  const linkedReceivingYarnId = linkedReceivingIssue?.lines?.[0]?.yarnId?._id || linkedReceivingIssue?.lines?.[0]?.yarnId || yarnReturn.yarnId || '';
  const linkedReceivingYarn = meta.yarns.find((row) => String(row._id) === String(linkedReceivingYarnId));
  const receivingIssueOptions = eligibleReceivingIssues(receipt.sizingPartyId);
  if (
    editing?.type === 'receipt' &&
    linkedReceivingIssue &&
    !receivingIssueOptions.some((row) => String(row._id) === String(linkedReceivingIssue._id))
  )
    receivingIssueOptions.push(linkedReceivingIssue);
  const receivingIssueLabel = (row) => {
    const yarnId = row?.lines?.[0]?.yarnId?._id || row?.lines?.[0]?.yarnId || '';
    const yarnName =
      row?.lines?.[0]?.yarnId?.name ||
      meta.yarns.find((item) => String(item._id) === String(yarnId))?.name ||
      '';
    return [row?.issueNo, yarnName].filter(Boolean).join(' — ');
  };
  const standaloneReturnIssues = (meta.issues || []).filter((row) => String(row.sizingPartyId?._id || row.sizingPartyId) === String(yarnReturn.sizingPartyId));
  const standaloneBillReceipts = (meta.receipts || []).filter((row) => String(row.sizingPartyId?._id || row.sizingPartyId) === String(bill.sizingPartyId));
  const standaloneBillReceipt = meta.receipts.find((row) => String(row._id) === String(bill.receiptId));
  const billSourceChallan = tab === 'receiving' ? receipt.partyReceiptNo : standaloneBillReceipt?.partyReceiptNo || '';

  const selectStandaloneReturnYarn = (yarnId, yarn) => {
    const profile = defaultPackageProfileFor(yarn);
    const matchingIssues = standaloneReturnIssues.filter((row) => (row.lines || []).some((line) => String(line.yarnId?._id || line.yarnId) === String(yarnId)));
    setYarnReturn((current) => ({ ...current, yarnId, issueId: matchingIssues.length === 1 ? matchingIssues[0]._id : '', packageType: profile?.packageType || '',
      packageWeight: profile?.packageWeight || '', packageWeightUnit: profile?.packageWeightUnit || 'LBS',
      smallConesPerPackage: profile?.smallConesPerPackage || '', largeConesPerPackage: profile?.largeConesPerPackage || '',
      returnedKg: '', returnedLbs: '', packageQty: '', returnedSmallCones: '', returnedLargeCones: '' }));
  };
  const selectStandaloneReturnIssue = (issueId) => {
    const source = meta.issues.find((row) => String(row._id) === String(issueId));
    const yarnId = source?.lines?.[0]?.yarnId?._id || source?.lines?.[0]?.yarnId || '';
    selectStandaloneReturnYarn(yarnId, meta.yarns.find((row) => String(row._id) === String(yarnId)));
    setYarnReturn((current) => ({ ...current, issueId, sizingPartyId: source?.sizingPartyId?._id || source?.sizingPartyId || current.sizingPartyId }));
  };
  const selectStandaloneBillReceipt = (receiptId) => {
    const source = meta.receipts.find((row) => String(row._id) === String(receiptId));
    setBill((current) => ({ ...current, receiptId, sizingPartyId: source?.sizingPartyId?._id || source?.sizingPartyId || current.sizingPartyId,
      billableWeightKg: source?.netWeightKg ?? current.billableWeightKg,
      partyInvoiceNo: sameBillChallan && source?.partyReceiptNo ? source.partyReceiptNo : current.partyInvoiceNo }));
  };
  const chooseStandaloneReturnSizing = (sizingPartyId) => {
    const candidates = (meta.issues || []).filter((row) => String(row.sizingPartyId?._id || row.sizingPartyId) === String(sizingPartyId));
    setYarnReturn((current) => ({ ...current, sizingPartyId, issueId: '', yarnId: '' }));
    if (candidates.length === 1) selectStandaloneReturnIssue(candidates[0]._id);
  };
  const chooseStandaloneBillSizing = (sizingPartyId) => {
    const candidates = (meta.receipts || []).filter((row) => String(row.sizingPartyId?._id || row.sizingPartyId) === String(sizingPartyId));
    setBill((current) => ({ ...current, sizingPartyId, receiptId: '' }));
    if (candidates.length === 1) selectStandaloneBillReceipt(candidates[0]._id);
  };

  useEffect(() => {
    if (tab === 'return' && meta.godowns.length === 1 && !yarnReturn.destinationGodownId)
      setYarnReturn((current) => ({ ...current, destinationGodownId: meta.godowns[0]._id }));
    if (
      tab === 'return' &&
      yarnReturn.sizingPartyId &&
      !yarnReturn.issueId &&
      !yarnReturn.yarnId &&
      standaloneReturnIssues.length === 1
    )
      selectStandaloneReturnIssue(standaloneReturnIssues[0]._id);
    if (
      tab === 'bill' &&
      bill.sizingPartyId &&
      !bill.receiptId &&
      standaloneBillReceipts.length === 1
    )
      selectStandaloneBillReceipt(standaloneBillReceipts[0]._id);
  // The selectors intentionally key this effect by candidate counts; the arrays
  // and local selector functions are recreated on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tab,
    meta.godowns,
    yarnReturn.destinationGodownId,
    yarnReturn.sizingPartyId,
    yarnReturn.issueId,
    yarnReturn.yarnId,
    bill.sizingPartyId,
    bill.receiptId,
    standaloneReturnIssues.length,
    standaloneBillReceipts.length,
  ]);

  const saveReceivingAll = async () => {
    if (tab === 'receiving' && !receipt.issueId) {
      setNotice({ error: true, text: 'Select a Yarn Issue for this Receiving.' });
      return;
    }
    if ((!editing || editing.type === 'receipt') && invalidReceivingWeight) {
      setNotice({ error: true, text: t('weaving.sizingUx.invalidDeductions') });
      return;
    }
    setSaving(true);
    setNotice(null);

    try {
      if (tab === 'return' && !editing) {
        await createSizingReturn(yarnReturn);
      } else if (tab === 'bill' && !editing) {
        await createSizingBill(bill);
      } else if (editing?.type === 'return') {
        await updateSizingReturn(editing.id, {
          ...yarnReturn,
          receiptId: yarnReturn.sizingReceiptId?._id || yarnReturn.sizingReceiptId || '',
        });
      } else if (editing?.type === 'bill') {
        await updateSizingBill(editing.id, bill);
      } else if (editing?.type === 'receipt') {
        await updateSizingReceipt(editing.id, {
          receipt: { ...receipt, netWeightKg: calculatedNetKg },
          return: returnOpen
            ? {
                ...yarnReturn,
                date: yarnReturn.date || receipt.date,
                sizingPartyId: yarnReturn.sizingPartyId || receipt.sizingPartyId,
                issueId: yarnReturn.issueId || receipt.issueId,
              }
            : null,
          bill: billOpen
            ? {
                ...bill,
                billDate: bill.billDate || receipt.date,
                sizingPartyId: bill.sizingPartyId || receipt.sizingPartyId,
                billableWeightKg: bill.billableWeightKg || calculatedNetKg,
              }
            : null,
        });
      } else {
        await createSizingReceipt({
          receipt: { ...receipt, netWeightKg: calculatedNetKg },
          return: returnOpen
            ? {
                ...yarnReturn,
                date: yarnReturn.date || receipt.date,
                sizingPartyId: yarnReturn.sizingPartyId || receipt.sizingPartyId,
                issueId: yarnReturn.issueId || receipt.issueId,
              }
            : null,
          bill: billOpen
            ? {
                ...bill,
                billDate: bill.billDate || receipt.date,
                sizingPartyId: bill.sizingPartyId || receipt.sizingPartyId,
                billableWeightKg: bill.billableWeightKg || calculatedNetKg,
              }
            : null,
        });
      }

      setNotice({
        text: editing
          ? 'Sizing record updated successfully'
          : returnOpen && billOpen
            ? 'Receiving, Yarn Return and Bill saved successfully'
            : returnOpen
              ? 'Receiving and Yarn Return saved successfully'
              : billOpen
                ? 'Receiving and Bill saved successfully'
                : 'Receiving saved successfully',
      });

      setEditing(null);
      setParams({ tab: tab === 'return' ? 'return' : tab === 'bill' ? 'bill' : 'receiving' }, { replace: true });

      // The receipt and its beams are already atomically committed. Reset without
      // waiting for optional commercial metadata so the form cannot remain stuck.
      clearReceiving({});
      getSizingMeta()
        .then((freshMeta) => {
          setMeta(freshMeta);
          setReceipt((value) => ({
            ...value,
            receiptNo: value.receiptNo || freshMeta?.nextReceiptNo || '',
          }));
          setYarnReturn((value) => ({
            ...value,
            returnNo: value.returnNo || freshMeta?.nextReturnNo || '',
          }));
          setBill((value) => ({
            ...value,
            billNo: value.billNo || freshMeta?.nextBillNo || '',
          }));
        })
        .catch((refreshError) => {
          console.error('Sizing Receipt metadata refresh failed:', refreshError);
          setNotice({
            error: true,
            text: 'Sizing Receiving was saved, but the next receipt number could not refresh. Reload before adding another Receiving.',
          });
        });
    } catch (error) {
      setNotice({
        error: true,
        text: error.response?.data?.message || 'Could not save Sizing Receiving',
      });
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    ['issue', 'Yarn Issue', FaTruckLoading],
    ['receiving', 'Sizing Receiving', FaIndustry],
    ['return', 'Sizing Return', FaRedoAlt],
    ['bill', 'Sizing Bill', FaFileInvoiceDollar],
    ['stock', 'Stock at Sizing', FaBoxes],
    ['ledger', 'Material Ledger', FaListAlt],
  ];

  const filteredRows = useMemo(() => {
    const term = listFilters.search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) =>
      [
        row.movementLabel,
        row.sizingParty?.name,
        row.sizingPartyId?.name,
        row.yarn?.name,
        row.yarnId?.name,
        row.owner?.name,
        row.ownerPartyId?.name,
        row.returnNo,
      ].some((value) => String(value || '').toLowerCase().includes(term))
    );
  }, [listFilters.search, rows]);

  const stockTotals = useMemo(
    () =>
      filteredRows.reduce(
        (total, row) => ({
          kg: total.kg + Number(row.balanceKg || 0),
          lbs: total.lbs + Number(row.balanceLbs ?? lbsFromKg(row.balanceKg)),
          packages: total.packages + Number(row.balancePackages ?? row.packageBalance ?? 0),
          small: total.small + Number(row.balanceSmallCones ?? row.smallConeBalance ?? 0),
          large: total.large + Number(row.balanceLargeCones ?? row.largeConeBalance ?? 0),
        }),
        { kg: 0, lbs: 0, packages: 0, small: 0, large: 0 }
      ),
    [filteredRows]
  );

  const ledgerTotals = useMemo(() => {
    const closingByIdentity = new Map();
    const total = filteredRows.reduce(
      (value, row) => {
        closingByIdentity.set(
          row.stockIdentity ||
            `${row.sizingPartyId?._id}:${row.yarnId?._id}:${row.ownershipType}:${row.ownerPartyId?._id || 'own'}`,
          row
        );
        return {
          inLbs: value.inLbs + Number(row.inLbs || 0),
          outLbs: value.outLbs + Number(row.outLbs || 0),
          packages: value.packages + Number(row.packageIn || 0) - Number(row.packageOut || 0),
          smallIn: value.smallIn + Number(row.smallConesIn || 0),
          smallOut: value.smallOut + Number(row.smallConesOut || 0),
          largeIn: value.largeIn + Number(row.largeConesIn || 0),
          largeOut: value.largeOut + Number(row.largeConesOut || 0),
        };
      },
      { inLbs: 0, outLbs: 0, packages: 0, smallIn: 0, smallOut: 0, largeIn: 0, largeOut: 0 }
    );
    const closing = [...closingByIdentity.values()].reduce(
      (value, row) => ({
        kg: value.kg + Number(row.balanceKg || 0),
        lbs: value.lbs + Number(row.balanceLbs ?? lbsFromKg(row.balanceKg)),
      }),
      { kg: 0, lbs: 0 }
    );
    return { ...total, ...closing };
  }, [filteredRows]);

  const clearStockLedgerFilters = () => {
    setListFilters({
      search: '',
      dateRange: 'all',
      from: '',
      to: '',
      sizingPartyId: '',
      yarnId: '',
      ownershipType: '',
      ownerPartyId: '',
      paymentStatus: '',
    });
    setParams({ tab });
  };

  const compactLedgerLayout = ['stock', 'ledger'].includes(tab);

  return (
    <div className={`bg-gradient-to-br from-slate-50 via-white to-teal-50/60 px-3 pb-3 pt-0 sm:px-5 sm:pb-5 ${compactLedgerLayout ? 'h-full min-h-0 overflow-hidden' : 'min-h-full pt-3 sm:pt-5'}`}>
      <div className={`mx-auto max-w-[1650px] ${compactLedgerLayout ? 'flex h-full min-h-0 flex-col gap-2' : 'space-y-4'}`}>
        {/* ===================================================
            TOP HEADER
        =================================================== */}
        <header className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-teal-200 to-emerald-100 text-teal-800">
            <FaIndustry className="text-xl" />
          </div>

          <h1 className="mr-auto text-xl font-bold text-slate-900">Sizing</h1>

          <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
            {tabs.map(([key, label, Icon]) => (
              <button
                type="button"
                key={key}
                onClick={() => {
                  setTab(key);
                  setParams({ tab: key });
                }}
                className={`flex shrink-0 items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition ${
                  tab === key
                    ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-md'
                    : 'text-slate-600 hover:bg-white hover:text-teal-700'
                }`}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
        </header>

        {/* ===================================================
            YARN ISSUE
        =================================================== */}
        {tab === 'issue' && (
          <section className="overflow-visible rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-teal-200 bg-gradient-to-r from-teal-200 via-cyan-100 to-emerald-100 px-4 py-3">
              <h2 className="font-bold text-teal-950">Yarn Issue to Sizing</h2>
            </div>

            <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Issue No.">
                <input
                  className={control}
                  value={formatDocumentReference(issue.issueNo)}
                  placeholder="e.g. SI-00001"
                  disabled
                />
              </Field>

              <Field label="Date *">
                <input
                  type="date"
                  className={control}
                  value={issue.date}
                  onChange={(e) =>
                    setIssue({
                      ...issue,
                      date: e.target.value,
                    })
                  }
                />
              </Field>

              <WeavingCounterpartySelect
                label="Sizing"
                required
                placeholder="Search sizing"
                parties={commercial.parties || []}
                context="sizing"
                value={issue.sizingPartyId}
                onChange={(sizingPartyId) =>
                  setIssue({
                    ...issue,
                    sizingPartyId,
                  })
                }
                onPartySaved={refreshCounterparties}
                onError={(text) => setNotice({ error: true, text })}
              />

              <SearchableCreatableSelect
                label="Yarn"
                required
                placeholder="Search yarn"
                options={meta.yarns}
                value={issue.yarnId}
                onChange={selectIssueYarn}
              />
            </div>
            <div className="grid gap-4 border-t border-slate-100 px-4 py-4 sm:grid-cols-2 lg:grid-cols-6">
              <Field label="Package Type">
                <select
                  className={control}
                  value={issue.packageType}
                  onChange={(e) => updateIssuePacking({ packageType: e.target.value })}
                >
                  {packageProfilesFor(
                    meta.yarns.find((row) => String(row._id) === String(issue.yarnId))
                  ).map((profile) => (
                    <option key={profile.packageType} value={profile.packageType}>
                      {profile.packageType.replace(/^./, (value) => value.toUpperCase())}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Quantity">
                <input
                  type="number"
                  min="0"
                  className={control}
                  placeholder="e.g. 10"
                  value={issue.packageQty}
                  step="1"
                  onChange={(e) => updateIssuePacking({ packageQty: e.target.value })}
                />
              </Field>
              <Field label="Small Cones">
                <input
                  type="number"
                  min="0"
                  className={control}
                  placeholder="e.g. 15"
                  value={issue.smallCones}
                  onChange={(e) => updateIssuePacking({ smallCones: e.target.value })}
                />
              </Field>
              <Field label="Large Cones">
                <input
                  type="number"
                  min="0"
                  className={control}
                  placeholder="e.g. 4"
                  value={issue.largeCones}
                  onChange={(e) => updateIssuePacking({ largeCones: e.target.value })}
                />
              </Field>
              <Field label="Total LBS">
                <input
                  className={`${control} bg-teal-50 font-semibold`}
                  value={issue.quantityLbs}
                  readOnly
                />
              </Field>
              <Field label="Total KG">
                <input
                  className={`${control} bg-teal-50 font-semibold`}
                  value={issue.quantityKg}
                  readOnly
                />
              </Field>
            </div>
            {issue.yarnId && stockLoading && (
              <p className="px-4 pb-3 text-sm text-slate-500">Checking available stock...</p>
            )}
            {issue.yarnId && !stockLoading && eligibleGodowns.length === 0 && (
              <p className="px-4 pb-3 text-sm font-medium text-rose-600">
                No available stock found for this Yarn.
              </p>
            )}
            {eligibleGodowns.length > 1 && (
              <div className="px-4 pb-4 sm:max-w-md">
                <Field label="Source Godown *">
                  <select
                    className={control}
                    value={issue.sourceGodownId}
                    onChange={(e) => setIssue({ ...issue, sourceGodownId: e.target.value })}
                  >
                    <option value="">Select Godown</option>
                    {eligibleGodowns.map((row) => (
                      <option key={row.godownId} value={row.godownId}>
                        {row.godownName} ({formatWeavingNumber(row.kg)} KG)
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            <div className="border-t border-slate-100 px-4 py-3">
              <button
                type="button"
                onClick={() => setAdditionalOpen((current) => !current)}
                className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-left text-sm font-bold text-slate-700"
              >
                <span>Additional Details</span>
                {additionalOpen ? <FaChevronUp /> : <FaChevronDown />}
              </button>
              {additionalOpen && (
                <div className="mt-3 grid gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
                  <Field label="Gate Pass">
                    <input
                      className={control}
                      placeholder="Optional"
                      value={issue.gatePassNo}
                      onChange={(e) => setIssue({ ...issue, gatePassNo: e.target.value })}
                    />
                  </Field>
                  <Field label="Lot / Reference">
                    <input
                      className={control}
                      placeholder="Optional"
                      value={issue.lotReference}
                      onChange={(e) => setIssue({ ...issue, lotReference: e.target.value })}
                    />
                  </Field>
                  <Field label="Notes" className="sm:col-span-2">
                    <textarea
                      className={textarea}
                      placeholder="Optional note"
                      value={issue.notes}
                      onChange={(e) => setIssue({ ...issue, notes: e.target.value })}
                    />
                  </Field>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
              {editing?.type === 'issue' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={cancelEdit}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                >
                  Cancel Edit
                </button>
              )}
              {!editing && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => clearIssue()}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                >
                  {t('weaving.sizingUx.clear')}
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={saveIssue}
                className="rounded-md bg-gradient-to-r from-teal-600 to-emerald-600 px-5 py-2 text-sm font-bold text-white shadow-sm transition hover:from-teal-700 hover:to-emerald-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : editing?.type === 'issue' ? 'Update Issue' : 'Save Issue'}
              </button>
            </div>
          </section>
        )}

        {tab === 'list' &&
          (() => {
            const type = params.get('type') || 'combined';

            const title =
              {
                combined: 'Combined Receiving List',
                issue: 'Yarn Issue List',
                receipt: 'Sizing Receiving List',
                return: 'Yarn Return List',
                bill: 'Sizing Bill List',
              }[type] || 'Sizing List';

            const filtered = rows.filter((row) => {
              const term = listFilters.search.trim().toLowerCase();

              if (!term) return true;

              return [
                row.issueNo,
                row.receiptNo,
                row.returnNo,
                row.billNo,
                row.partyReceiptNo,
                row.partyReturnNo,
                row.partyInvoiceNo,
                row.sizingPartyId?.name,
                row.yarnId?.name,
              ].some((value) =>
                String(value || '')
                  .toLowerCase()
                  .includes(term)
              );
            });

            const clearFilters = () =>
              setListFilters({
                search: '',
                dateRange: 'all',
                from: '',
                to: '',
                sizingPartyId: '',
                yarnId: '',
                ownershipType: '',
                paymentStatus: '',
              });

            const shortCombinedDate = (value) => {
              const [year, month] = String(value || '').slice(0, 10).split('-');
              return year && month ? `${year.slice(-2)}-${Number(month)}` : '-';
            };

            const combinedYarnName = (row) => {
              const issueId = row.issueId?._id || row.issueId;
              const linkedIssue = (meta.issues || []).find(
                (issueRow) => String(issueRow._id) === String(issueId)
              );
              const yarn = linkedIssue?.lines?.[0]?.yarnId;
              const yarnId = yarn?._id || yarn;

              return (
                yarn?.name ||
                meta.yarns.find((yarnRow) => String(yarnRow._id) === String(yarnId))?.name ||
                '-'
              );
            };

            return (
              <section className="overflow-hidden rounded-2xl border border-teal-100 bg-white shadow-lg shadow-slate-200/60">
                {/* HEADER */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-teal-600 via-cyan-600 to-emerald-600 px-4 py-3 text-white">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/25">
                      <FaListAlt />
                    </div>

                    <div>
                      <h2 className="text-base font-bold sm:text-lg">{title}</h2>

                      <p className="text-[11px] font-medium text-white/80">
                        Click a row to open and edit the original record
                      </p>
                    </div>
                  </div>

                  <div className="rounded-full border border-white/25 bg-white/15 px-3 py-1 text-xs font-bold">
                    {filtered.length} {filtered.length === 1 ? 'Record' : 'Records'}
                  </div>
                </div>

                {/* FILTERS */}
                <div className="border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-teal-50/70 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                    <input
                      className="h-10 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none transition hover:border-teal-300 focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                      placeholder="Search number, party or yarn..."
                      value={listFilters.search}
                      onChange={(e) =>
                        setListFilters((v) => ({
                          ...v,
                          search: e.target.value,
                        }))
                      }
                    />

                    <select
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none sm:w-[150px]"
                      value={listFilters.dateRange}
                      onChange={(e) =>
                        setListFilters((v) => ({
                          ...v,
                          dateRange: e.target.value,
                        }))
                      }
                    >
                      <option value="all">All Dates</option>
                      <option value="today">Today</option>
                      <option value="yesterday">Yesterday</option>
                      <option value="thisMonth">This Month</option>
                      <option value="thisYear">This Year</option>
                      <option value="custom">Custom</option>
                    </select>

                    <select
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none sm:w-[195px]"
                      value={listFilters.sizingPartyId}
                      onChange={(e) =>
                        setListFilters((v) => ({
                          ...v,
                          sizingPartyId: e.target.value,
                        }))
                      }
                    >
                      <option value="">All Sizing Parties</option>

                      {meta.parties.map((party) => (
                        <option key={party._id} value={party._id}>
                          {party.name}
                        </option>
                      ))}
                    </select>

                    {(type === 'return' || type === 'issue') && (
                      <select
                        className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none sm:w-[165px]"
                        value={listFilters.yarnId}
                        onChange={(e) =>
                          setListFilters((v) => ({
                            ...v,
                            yarnId: e.target.value,
                          }))
                        }
                      >
                        <option value="">All Yarn</option>

                        {meta.yarns.map((yarn) => (
                          <option key={yarn._id} value={yarn._id}>
                            {yarn.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {type === 'bill' && (
                      <select
                        className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none sm:w-[175px]"
                        value={listFilters.paymentStatus}
                        onChange={(e) =>
                          setListFilters((v) => ({
                            ...v,
                            paymentStatus: e.target.value,
                          }))
                        }
                      >
                        <option value="">All Payment Status</option>
                        <option value="paid">Paid</option>
                        <option value="partial">Partial</option>
                        <option value="unpaid">Unpaid</option>
                      </select>
                    )}

                    {listFilters.dateRange === 'custom' && (
                      <>
                        <input
                          type="date"
                          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none sm:w-[145px]"
                          value={listFilters.from}
                          onChange={(e) =>
                            setListFilters((v) => ({
                              ...v,
                              from: e.target.value,
                            }))
                          }
                        />

                        <input
                          type="date"
                          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none sm:w-[145px]"
                          value={listFilters.to}
                          onChange={(e) =>
                            setListFilters((v) => ({
                              ...v,
                              to: e.target.value,
                            }))
                          }
                        />
                      </>
                    )}

                    <button
                      type="button"
                      onClick={clearFilters}
                      className="h-10 shrink-0 rounded-lg bg-gradient-to-r from-slate-700 to-slate-900 px-4 text-sm font-bold text-white shadow-sm transition hover:from-slate-800 hover:to-black"
                    >
                      Clear Filters
                    </button>
                  </div>
                </div>

                {/* TABLE */}
                <div className="overflow-x-auto">
                  <table data-wv-grid={type === 'combined' ? 'sizing-combined' : 'sizing'} data-wv-actions="" className="min-w-full border-collapse text-sm">
                    <thead className="bg-gradient-to-r from-slate-800 via-teal-800 to-emerald-800 text-[11px] font-bold uppercase tracking-wide text-white">
                      <tr>
                        {(type === 'combined'
                          ? [
                              'Date',
                              'Receiving No.',
                              'Yarn',
                              'Sizing Party',
                              'Linked Issue',
                              'Amount / Weight',
                              'Actions',
                            ]
                          : [
                              'No.',
                              'Date',
                              'Sizing Party',
                              'Yarn / Linked Issue',
                              'Amount / Weight',
                              'Status',
                              'Actions',
                            ]
                        ).map((head) => (
                          <th
                            key={head}
                            className="whitespace-nowrap border-r border-white/10 px-3 py-3 text-center last:border-r-0"
                          >
                            {head}
                          </th>
                        ))}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-100">
                      {filtered.map((row, index) => {
                        const externalNo =
                          row.partyReceiptNo || row.partyReturnNo || row.partyInvoiceNo || '';

                        const status = row.paymentStatus || row.status || 'posted';

                        const statusClass =
                          status === 'paid'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : status === 'partial'
                              ? 'border-amber-200 bg-amber-50 text-amber-700'
                              : status === 'unpaid'
                                ? 'border-rose-200 bg-rose-50 text-rose-700'
                                : 'border-sky-200 bg-sky-50 text-sky-700';

                        if (type === 'combined')
                          return (
                            <tr
                              key={row._id}
                              className={`cursor-pointer transition hover:bg-teal-50 ${
                                index % 2 ? 'bg-slate-50/60' : 'bg-white'
                              }`}
                              onClick={() =>
                                setParams({
                                  tab: 'receiving',
                                  editType: 'receipt',
                                  editId: row._id,
                                })
                              }
                            >
                              <td className="whitespace-nowrap px-3 py-3 text-center text-slate-600">
                                {shortCombinedDate(row.date)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 text-center font-bold text-slate-800">
                                {formatDocumentReference(row.receiptNo) || '-'}
                              </td>
                              <td className="px-3 py-3 text-center font-semibold text-slate-800">
                                {combinedYarnName(row)}
                              </td>
                              <td className="px-3 py-3 text-center font-semibold text-slate-800">
                                {row.sizingPartyId?.name || '-'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 text-center text-slate-600">
                                {formatDocumentReference(row.issueId?.issueNo) || '-'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 text-center font-bold text-slate-800">
                                {row.netWeightKg == null ? '-' : `${formatWeavingNumber(row.netWeightKg)} KG`}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 text-center">
                                <button
                                  type="button"
                                  onClick={(event) => voidSizingRow(type, row._id, event)}
                                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
                                >
                                  Delete
                                </button>
                              </td>
                            </tr>
                          );

                        return (
                          <tr
                            key={row._id}
                            className={`cursor-pointer transition hover:bg-teal-50 ${
                              index % 2 ? 'bg-slate-50/60' : 'bg-white'
                            }`}
                            onClick={() =>
                              setParams({
                                tab: type === 'issue' ? 'issue' : 'receiving',
                                editType: type === 'combined' ? 'receipt' : type,
                                editId: row._id,
                              })
                            }
                          >
                            <td className="whitespace-nowrap px-3 py-3">
                              <div className="font-bold text-slate-800">
                                {formatDocumentReference(row.issueNo || row.receiptNo || row.returnNo || row.billNo)}
                              </div>

                              {externalNo && (
                                <div className="mt-0.5 text-[11px] font-medium text-slate-500">
                                  Party: {externalNo}
                                </div>
                              )}
                            </td>

                            <td className="whitespace-nowrap px-3 py-3 text-center text-slate-600">
                              {row.date || row.billDate}
                            </td>

                            <td className="px-3 py-3 font-semibold text-slate-800">
                              {row.sizingPartyId?.name || '-'}
                            </td>

                            <td className="px-3 py-3 text-slate-600">
                              {type === 'issue'
                                ? [
                                    ...new Set(
                                      (row.lines || [])
                                        .map((line) => line.yarnId?.name)
                                        .filter(Boolean)
                                    ),
                                  ].join(', ') || '-'
                                : row.yarnId?.name ||
                                  formatDocumentReference(row.issueId?.issueNo || row.receiptId?.receiptNo) ||
                                  '-'}
                            </td>

                            <td className="whitespace-nowrap px-3 py-3 text-right font-bold text-slate-800">
                              {type === 'issue'
                                ? `${money((row.lines || []).reduce((total, line) => total + Number(line.quantityKg || 0), 0))} KG`
                                : row.billAmount
                                  ? money(row.billAmount)
                                  : `${row.quantityKg || row.netWeightKg ? formatWeavingNumber(row.quantityKg || row.netWeightKg) : '-'} KG`}
                            </td>

                            <td className="whitespace-nowrap px-3 py-3 text-center">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold capitalize ${statusClass}`}
                              >
                                {status}
                              </span>
                            </td>

                            <td className="whitespace-nowrap px-3 py-3 text-center">
                              <button
                                type="button"
                                onClick={(event) => voidSizingRow(type, row._id, event)}
                                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {!filtered.length && (
                    <div className="bg-gradient-to-r from-slate-50 via-white to-teal-50/50 px-4 py-10 text-center">
                      <div className="font-semibold text-slate-500">No records found</div>

                      <div className="mt-1 text-xs text-slate-400">
                        Change or clear the filters.
                      </div>
                    </div>
                  )}
                </div>
              </section>
            );
          })()}

        {/* ===================================================
            COMBINED SIZING RECEIVING
        =================================================== */}
        {['receiving', 'return', 'bill'].includes(tab) && (
          <section className="overflow-visible rounded-xl border border-slate-200 bg-white shadow-sm">
            {/* MAIN HEADER */}
            <div className="border-b border-teal-200 bg-gradient-to-r from-teal-200 via-cyan-100 to-emerald-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <FaIndustry className="text-teal-800" />

                <div>
                  <h2 className="font-bold text-teal-950">{tab === 'return' ? 'Sizing Return' : tab === 'bill' ? 'Sizing Bill' : 'Sizing Receiving'}</h2>
                </div>
              </div>
            </div>

            {/* =================================================
                RECEIVING DETAILS
            ================================================= */}
            {tab === 'receiving' && <div className="border-b border-slate-100">
              <div className="bg-gradient-to-r from-slate-50 to-white px-4 py-2.5">
                <h3 className="font-bold text-slate-800">Receiving Details</h3>
              </div>

              <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
                <Field label="Receipt No.">
                  <input className={control} value={formatDocumentReference(receipt.receiptNo)} disabled />
                </Field>

                <Field label="Date *">
                  <input
                    type="date"
                    className={control}
                    value={receipt.date}
                    onChange={(e) => {
                      const date = e.target.value;
                      setReceipt({ ...receipt, date });
                      setYarnReturn((current) => ({ ...current, date }));
                      setBill((current) => ({
                        ...current,
                        billDate: date,
                        dueDate: dueFrom(date, current.creditDays),
                      }));
                    }}
                  />
                </Field>

                <WeavingCounterpartySelect
                  label="Sizing"
                  required
                  placeholder="Search sizing party"
                  parties={commercial.parties || []}
                  context="sizing"
                  value={receipt.sizingPartyId}
                  onChange={chooseReceivingSizing}
                  onPartySaved={refreshCounterparties}
                  onError={(text) => setNotice({ error: true, text })}
                />
                <Field label="Receiving Challan No. *">
                  <input
                    className={control}
                    value={receipt.partyReceiptNo}
                    onChange={(e) => setReceipt({ ...receipt, partyReceiptNo: e.target.value })}
                  />
                </Field>

                {receivingIssueOptions.length > 1 ? (
                  <SearchableCreatableSelect
                    label="Yarn / Issue"
                    required
                    placeholder="Search issue or yarn"
                    options={receivingIssueOptions}
                    value={receipt.issueId}
                    onChange={selectReceivingIssue}
                    getLabel={receivingIssueLabel}
                  />
                ) : (
                  <Field label="Yarn / Issue">
                    <input
                      className={`${control} bg-slate-50`}
                      value={linkedReceivingIssue ? receivingIssueLabel(linkedReceivingIssue) : ''}
                      readOnly
                      placeholder="Linked from Sizing Issue"
                    />
                    {receipt.sizingPartyId && receivingIssueOptions.length === 0 && (
                      <span className="mt-1 block text-xs font-medium text-rose-600">
                        No open Yarn Issue found for this Sizing.
                      </span>
                    )}
                  </Field>
                )}

                <Field label="Beam Count *">
                  <input
                    type="number"
                    min="0"
                    className={control}
                    placeholder="e.g. 8"
                    value={receipt.beamCount}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        beamCount: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Length">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={control}
                    placeholder="e.g. 13400"
                    value={receipt.length}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        length: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Ends / Taars">
                  <input
                    type="number"
                    min="0"
                    className={control}
                    placeholder="e.g. 6880"
                    value={receipt.ends}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        ends: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Gross Weight KG">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={control}
                    placeholder="e.g. 1684.160"
                    value={receipt.yarnGrossWeightKg}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        yarnGrossWeightKg: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Gulla Weight KG">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={control}
                    placeholder="e.g. 105"
                    value={receipt.gullaWeightKg}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        gullaWeightKg: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Packing Weight KG">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={control}
                    placeholder="e.g. 2"
                    value={receipt.packingWeightKg}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        packingWeightKg: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Bardana Weight KG">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={control}
                    placeholder="e.g. 1"
                    value={receipt.bardanaWeightKg}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        bardanaWeightKg: e.target.value,
                      })
                    }
                  />
                </Field>

                <Field label="Net Weight KG">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={control}
                    placeholder="e.g. 1576.160"
                    value={calculatedNetKg}
                    readOnly
                    aria-invalid={invalidReceivingWeight}
                  />
                </Field>

                <div className="sm:col-span-2 xl:col-span-4 text-xs text-slate-600">
                  {t('weaving.sizingUx.totalDeductions')}: {money(totalDeductions)} KG
                  {invalidReceivingWeight && (
                    <p role="alert" className="mt-1 font-bold text-rose-700">
                      {t('weaving.sizingUx.invalidDeductions')}
                    </p>
                  )}
                </div>
                <div className="sm:col-span-2 xl:col-span-4">
                  <button
                    type="button"
                    onClick={() => setReceivingMoreOpen((value) => !value)}
                    className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700"
                  >
                    <span>Additional / More</span>
                    {receivingMoreOpen ? <FaChevronUp /> : <FaChevronDown />}
                  </button>
                  {receivingMoreOpen && (
                    <Field label="Notes" className="mt-3">
                      <textarea
                        className={textarea}
                        placeholder="Optional receiving note"
                        value={receipt.notes}
                        onChange={(e) => setReceipt({ ...receipt, notes: e.target.value })}
                      />
                    </Field>
                  )}
                </div>
              </div>
            </div>}

            {/* =================================================
                OPTIONAL YARN RETURN
            ================================================= */}
            {tab !== 'bill' && <div className="border-b border-slate-100 p-4">
              <button
                type="button"
                hidden={tab === 'return'}
                onClick={() =>
                  setReturnOpen((current) => {
                    const opening = !current;
                    if (opening && meta.godowns.length === 1)
                      setYarnReturn((row) => ({
                        ...row,
                        destinationGodownId: row.destinationGodownId || meta.godowns[0]._id,
                      }));
                    return opening;
                  })
                }
                className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left transition ${
                  returnOpen
                    ? 'border-amber-200 bg-gradient-to-r from-amber-100 via-yellow-50 to-orange-100 text-amber-950'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-amber-50'
                }`}
              >
                <span className="flex items-center gap-2 font-bold">
                  <FaRedoAlt />
                  {t('weaving.sizingUx.returnTitle')}
                  <span className="text-xs font-normal opacity-70">Optional</span>
                </span>

                {returnOpen ? <FaChevronUp /> : <FaChevronDown />}
              </button>
              <p className="mt-2 text-xs text-amber-800">{t('weaving.sizingUx.returnHelp')}</p>

              {(returnOpen || tab === 'return') && (
                <div className="mt-3 rounded-lg border border-amber-100 bg-amber-50/30 p-4">
                  <div className="mb-4">
                    <h3 className="font-bold text-slate-800">Returned Yarn Details</h3>

                    <p className="mt-1 text-xs text-slate-500">
                      Yarn, bags or loose cones returned from this Sizing
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <Field label="Return No.">
                      <input
                        className={control}
                        value={formatDocumentReference(yarnReturn.returnNo)}
                        placeholder="e.g. SRN-00001"
                        disabled
                      />
                    </Field>

                    {tab === 'return' && <>
                      <Field label="Date *"><input type="date" className={control} value={yarnReturn.date} onChange={(e) => setYarnReturn({ ...yarnReturn, date: e.target.value })} /></Field>
                      <WeavingCounterpartySelect label="Sizing" required placeholder="Search sizing" parties={commercial.parties || []} context="sizing" value={yarnReturn.sizingPartyId} onChange={chooseStandaloneReturnSizing} onPartySaved={refreshCounterparties} onError={(text) => setNotice({ error: true, text })} />
                    </>}

                    <Field
                      label={
                        <span className="flex items-center justify-between gap-2">
                          <span>Return Challan No. *</span>

                          {tab === 'receiving' && <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                            <input
                              type="checkbox"
                              checked={sameReturnChallan}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setSameReturnChallan(checked);

                                setYarnReturn((row) => {
                                  if (checked) {
                                    if (row.partyReturnNo !== receipt.partyReceiptNo)
                                      returnChallanDraft.current = row.partyReturnNo;

                                    return {
                                      ...row,
                                      partyReturnNo: receipt.partyReceiptNo,
                                    };
                                  }

                                  return {
                                    ...row,
                                    partyReturnNo: returnChallanDraft.current || row.partyReturnNo,
                                  };
                                });
                              }}
                            />
                            Same
                          </span>}
                        </span>
                      }
                    >
                      <input
                        className={control}
                        value={yarnReturn.partyReturnNo}
                        readOnly={tab === 'receiving' && sameReturnChallan}
                        onChange={(e) => {
                          returnChallanDraft.current = e.target.value;

                          setYarnReturn({
                            ...yarnReturn,
                            partyReturnNo: e.target.value,
                          });
                        }}
                      />
                    </Field>

                    {tab === 'return' && standaloneReturnIssues.length > 1 && <Field label="Source Issue"><select className={control} value={yarnReturn.issueId} onChange={(e) => selectStandaloneReturnIssue(e.target.value)}><option value="">Select Issue</option>{standaloneReturnIssues.map((row) => <option key={row._id} value={row._id}>{row.issueNo}</option>)}</select></Field>}
                    {tab === 'return' && <SearchableCreatableSelect label="Yarn" required placeholder="Search yarn" options={meta.yarns} value={yarnReturn.yarnId} onChange={selectStandaloneReturnYarn} />}
                    {tab === 'receiving' && <Field label="Yarn"><input className={`${control} bg-slate-50`} value={linkedReceivingYarn?.name || ''} readOnly /></Field>}

                    {meta.godowns.length > 1 && (
                      <Field label="Destination Godown *">
                        <select
                          className={control}
                          value={yarnReturn.destinationGodownId}
                          onChange={(e) =>
                            setYarnReturn({
                              ...yarnReturn,
                              destinationGodownId: e.target.value,
                            })
                          }
                        >
                          <option value="">Select Godown</option>

                          {options(meta.godowns)}
                        </select>
                      </Field>
                    )}

                    <Field label="Package Type">
                      <select
                        className={control}
                        value={yarnReturn.packageType}
                        onChange={(e) => updateReturnPacking({ packageType: e.target.value })}
                      >
                        {packageProfilesFor(
                          meta.yarns.find((row) => String(row._id) === String(yarnReturn.yarnId))
                        ).map((profile) => (
                          <option key={profile.packageType} value={profile.packageType}>
                            {profile.packageType.replace(/^./, (value) => value.toUpperCase())}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Quantity">
                      <input
                        type="number"
                        min="0"
                        className={control}
                        value={yarnReturn.packageQty}
                        step="1"
                        onChange={(e) => updateReturnPacking({ packageQty: e.target.value })}
                      />
                    </Field>

                    <Field label="Small Cones">
                      <input
                        type="number"
                        min="0"
                        className={control}
                        value={yarnReturn.returnedSmallCones}
                        onChange={(e) =>
                          updateReturnPacking({ returnedSmallCones: e.target.value })
                        }
                      />
                    </Field>

                    <Field label="Large Cones">
                      <input
                        type="number"
                        min="0"
                        className={control}
                        value={yarnReturn.returnedLargeCones}
                        onChange={(e) =>
                          updateReturnPacking({ returnedLargeCones: e.target.value })
                        }
                      />
                    </Field>

                    <Field label="Total LBS">
                      <input
                        className={`${control} bg-amber-50 font-semibold`}
                        value={yarnReturn.returnedLbs}
                        readOnly
                      />
                    </Field>
                    <Field label="Total KG">
                      <input
                        className={`${control} bg-amber-50 font-semibold`}
                        value={yarnReturn.returnedKg}
                        readOnly
                      />
                    </Field>
                    <div className="sm:col-span-2 xl:col-span-4">
                      <button
                        type="button"
                        onClick={() => setReturnMoreOpen((value) => !value)}
                        className="flex w-full items-center justify-between rounded-md border border-amber-100 bg-white px-3 py-2 text-sm font-semibold text-slate-700"
                      >
                        <span>More / Additional Details</span>
                        {returnMoreOpen ? <FaChevronUp /> : <FaChevronDown />}
                      </button>
                      {returnMoreOpen && (
                        <div className="mt-3 grid gap-4 sm:grid-cols-2">
                          <Field label="Lot / Reference">
                            <input
                              className={control}
                              value={yarnReturn.lotReference}
                              onChange={(e) =>
                                setYarnReturn({ ...yarnReturn, lotReference: e.target.value })
                              }
                            />
                          </Field>
                          <Field label="Return Notes">
                            <textarea
                              className={textarea}
                              value={yarnReturn.notes}
                              onChange={(e) =>
                                setYarnReturn({ ...yarnReturn, notes: e.target.value })
                              }
                            />
                          </Field>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>}

            {/* =================================================
                OPTIONAL BILL
            ================================================= */}
            {tab !== 'return' && <div className="border-b border-slate-100 p-4">
              <button
                type="button"
                hidden={tab === 'bill'}
                onClick={() =>
                  setBillOpen((current) => {
                    const opening = !current;
                    if (opening)
                      setBill((row) => ({
                        ...row,
                        billDate: row.billDate || receipt.date,
                        billableWeightKg: row.billableWeightKg || calculatedNetKg,
                      }));
                    return opening;
                  })
                }
                className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left transition ${
                  billOpen
                    ? 'border-blue-200 bg-gradient-to-r from-blue-100 via-cyan-50 to-indigo-100 text-blue-950'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50'
                }`}
              >
                <span className="flex items-center gap-2 font-bold">
                  <FaFileInvoiceDollar />
                  Sizing Bill
                  <span className="text-xs font-normal opacity-70">Optional</span>
                </span>

                {billOpen ? <FaChevronUp /> : <FaChevronDown />}
              </button>

              {(billOpen || tab === 'bill') && (
                <div className="mt-3 rounded-lg border border-blue-100 bg-blue-50/30 p-4">
                  <div className="mb-4">
                    <h3 className="font-bold text-slate-800">Bill Details</h3>

                    <p className="mt-1 text-xs text-slate-500">
                      Bill will remain linked with this Receiving
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <Field label="Bill No. *">
                      <input className={control} value={formatDocumentReference(bill.billNo)} disabled />
                    </Field>

                    <Field label="Bill Date *">
                      <input
                        type="date"
                        className={control}
                        value={bill.billDate}
                        onChange={(e) =>
                          setBill({
                            ...bill,
                            billDate: e.target.value,

                            dueDate: dueFrom(e.target.value, bill.creditDays),
                          })
                        }
                      />
                    </Field>

                    {tab === 'bill' && <WeavingCounterpartySelect label="Sizing" required placeholder="Search sizing" parties={commercial.parties || []} context="sizing" value={bill.sizingPartyId} onChange={chooseStandaloneBillSizing} onPartySaved={refreshCounterparties} onError={(text) => setNotice({ error: true, text })} />}
                    {tab === 'bill' && standaloneBillReceipts.length > 1 && <Field label="Receiving"><select className={control} value={bill.receiptId} onChange={(e) => selectStandaloneBillReceipt(e.target.value)}><option value="">Select Receiving</option>{standaloneBillReceipts.map((row) => <option key={row._id} value={row._id}>{row.receiptNo} — {row.partyReceiptNo || row.date}</option>)}</select></Field>}

                    <Field
                      label={
                        <span className="flex items-center justify-between gap-2">
                          <span>Party Invoice No.</span>

                          {(tab === 'receiving' || billSourceChallan) && <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                            <input
                              type="checkbox"
                              checked={sameBillChallan}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setSameBillChallan(checked);

                                setBill((row) => {
                                  if (checked) {
                                    if (row.partyInvoiceNo !== billSourceChallan)
                                      billInvoiceDraft.current = row.partyInvoiceNo;

                                    return {
                                      ...row,
                                      partyInvoiceNo: billSourceChallan,
                                    };
                                  }

                                  return {
                                    ...row,
                                    partyInvoiceNo: billInvoiceDraft.current || row.partyInvoiceNo,
                                  };
                                });
                              }}
                            />
                            Same
                          </span>}
                        </span>
                      }
                    >
                      <input
                        className={control}
                        value={bill.partyInvoiceNo}
                        readOnly={Boolean(billSourceChallan && sameBillChallan)}
                        onChange={(e) => {
                          billInvoiceDraft.current = e.target.value;

                          setBill({
                            ...bill,
                            partyInvoiceNo: e.target.value,
                          });
                        }}
                      />
                    </Field>

                    <Field label="Weight KG *">
                      <input
                        type="number"
                        min="0"
                        step="0.001"
                        className={control}
                        placeholder="e.g. 1576.160"
                        value={bill.billableWeightKg}
                        onChange={(e) =>
                          setBill({
                            ...bill,
                            billableWeightKg: e.target.value,
                          })
                        }
                      />
                    </Field>

                    <Field label="Rate / KG *">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={control}
                        placeholder="e.g. 40"
                        value={bill.ratePerKg}
                        onChange={(e) =>
                          setBill({
                            ...bill,
                            ratePerKg: e.target.value,
                          })
                        }
                      />
                    </Field>

                    <Field
                      label={
                        <span className="flex items-center justify-between gap-2">
                          <span>GST %</span>

                          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                            <input
                              type="checkbox"
                              checked={Number(bill.gstPercent || 0) > 0}
                              onChange={(e) =>
                                setBill({
                                  ...bill,
                                  gstPercent: e.target.checked ? Number(bill.gstPercent || 18) : 0,
                                })
                              }
                            />
                            Apply
                          </span>
                        </span>
                      }
                    >
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={control}
                        value={bill.gstPercent}
                        disabled={Number(bill.gstPercent || 0) === 0}
                        placeholder="18"
                        onChange={(e) =>
                          setBill({
                            ...bill,
                            gstPercent: e.target.value,
                          })
                        }
                      />
                    </Field>

                    <div>
                      <span className="block min-h-[20px] text-sm font-medium text-slate-700">
                        Gross Amount
                      </span>

                      <div className="mt-1 flex h-10 items-center rounded-md border border-slate-200 bg-white px-3 font-bold text-slate-800">
                        {money(gross)}
                      </div>
                    </div>

                    <div>
                      <span className="block min-h-[20px] text-sm font-medium text-slate-700">
                        GST Amount
                      </span>

                      <div className="mt-1 flex h-10 items-center rounded-md border border-blue-100 bg-blue-50 px-3 font-bold text-blue-900">
                        {money(gstAmount)}
                      </div>
                    </div>

                    <div>
                      <span className="block min-h-[20px] text-sm font-medium text-slate-700">
                        Bill Total
                      </span>

                      <div className="mt-1 flex h-10 items-center rounded-md border border-teal-200 bg-teal-50 px-3 font-bold text-teal-950">
                        {money(billTotal)}
                      </div>
                    </div>

                    <Field label="Paid Now">
                      <input
                        type="number"
                        min="0"
                        className={control}
                        placeholder="Optional"
                        value={bill.paidNow}
                        onChange={(e) =>
                          setBill({
                            ...bill,
                            paidNow: e.target.value,
                          })
                        }
                      />
                    </Field>

                    {Number(bill.paidNow || 0) > 0 && (
                      <>
                        <Field label="Payment Method">
                          <select
                            className={control}
                            value={bill.paymentMethod}
                            onChange={(e) =>
                              setBill({
                                ...bill,
                                paymentMethod: e.target.value,
                                ...(e.target.value === 'cheque'
                                  ? {}
                                  : { chequeNo: '', chequeBank: '', chequeDate: '' }),
                              })
                            }
                          >
                            <option value="cash">Cash</option>

                            <option value="bank">Bank</option>

                            <option value="online">Online</option>

                            <option value="cheque">Cheque</option>
                          </select>
                        </Field>

                        <Field label="Payment Account">
                          <select
                            className={control}
                            value={bill.paymentAccountId}
                            onChange={(e) =>
                              setBill({
                                ...bill,
                                paymentAccountId: e.target.value,
                              })
                            }
                          >
                            <option value="">Select Account</option>

                            {options(commercial.paymentAccounts)}
                          </select>
                        </Field>

                        {bill.paymentMethod === 'cheque' && (
                          <>
                            <Field label="Cheque Number *">
                              <input
                                className={control}
                                value={bill.chequeNo}
                                onChange={(e) => setBill({ ...bill, chequeNo: e.target.value })}
                              />
                            </Field>
                            <Field label="Bank Name">
                              <input
                                className={control}
                                value={bill.chequeBank}
                                onChange={(e) => setBill({ ...bill, chequeBank: e.target.value })}
                              />
                            </Field>
                            <Field label="Cheque Date *">
                              <input
                                type="date"
                                className={control}
                                value={bill.chequeDate}
                                onChange={(e) => setBill({ ...bill, chequeDate: e.target.value })}
                              />
                            </Field>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>}

            {/* =================================================
                ONE SAVE FOR COMPLETE RECEIVING
            ================================================= */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-50 to-teal-50/50 px-4 py-4">
              <div className="text-sm text-slate-500">
                {tab === 'return' ? 'Save this Yarn Return without creating a new Receiving' : tab === 'bill' ? 'Save this Sizing Bill without creating a new Receiving' : editing ? (
                  <>Updating the existing posted Sizing record and its active linked sections</>
                ) : returnOpen || billOpen ? (
                  <>
                    Saving will create <strong className="text-slate-700">Receiving</strong>
                    {returnOpen && (
                      <>
                        {' + '}
                        <strong className="text-amber-700">Yarn Return</strong>
                      </>
                    )}
                    {billOpen && (
                      <>
                        {' + '}
                        <strong className="text-blue-700">Sizing Bill</strong>
                      </>
                    )}
                  </>
                ) : (
                  'Only Receiving will be saved'
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={editing ? cancelEdit : clearReceiving}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {editing ? 'Cancel Edit' : 'Clear'}
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={saveReceivingAll}
                  className="rounded-md bg-gradient-to-r from-teal-600 to-emerald-600 px-5 py-2 text-sm font-bold text-white shadow-md transition hover:from-teal-700 hover:to-emerald-700 disabled:opacity-60"
                >
                  {saving
                    ? 'Saving...'
                    : editing
                      ? editing.type === 'return'
                        ? 'Update Yarn Return'
                        : editing.type === 'bill'
                          ? 'Update Sizing Bill'
                          : 'Update Receiving'
                      : tab === 'return'
                        ? 'Save Return'
                        : tab === 'bill'
                          ? 'Save Bill'
                          : 'Save Receiving'}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* ===================================================
            STOCK AT SIZING
        =================================================== */}
        {tab === 'stock' && (
          <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-teal-100 bg-white shadow-sm">
            <div className="shrink-0 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-teal-50/70 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                <input
                  className="h-10 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                  placeholder="Search stock..."
                  value={listFilters.search}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      search: e.target.value,
                    }))
                  }
                />

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[195px]"
                  value={listFilters.sizingPartyId}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      sizingPartyId: e.target.value,
                    }))
                  }
                >
                  <option value="">All Sizing Parties</option>

                  {meta.parties.map((party) => (
                    <option key={party._id} value={party._id}>
                      {party.name}
                    </option>
                  ))}
                </select>

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[165px]"
                  value={listFilters.yarnId}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      yarnId: e.target.value,
                    }))
                  }
                >
                  <option value="">All Yarn</option>

                  {meta.yarns.map((yarn) => (
                    <option key={yarn._id} value={yarn._id}>
                      {yarn.name}
                    </option>
                  ))}
                </select>

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[160px]"
                  value={listFilters.ownershipType}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      ownershipType: e.target.value,
                      ownerPartyId: e.target.value === 'party' ? v.ownerPartyId : '',
                    }))
                  }
                >
                  <option value="">All Ownership</option>
                  <option value="own">Own</option>
                  <option value="party">Party</option>
                </select>

                {listFilters.ownershipType === 'party' && (
                  <select
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[180px]"
                    value={listFilters.ownerPartyId}
                    onChange={(e) =>
                      setListFilters((v) => ({ ...v, ownerPartyId: e.target.value }))
                    }
                  >
                    <option value="">All Owners</option>
                    {meta.productionParties.map((party) => (
                      <option key={party._id} value={party._id}>{party.name}</option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  className="h-10 shrink-0 rounded-lg bg-gradient-to-r from-slate-700 to-slate-900 px-4 text-sm font-bold text-white shadow-sm hover:from-slate-800 hover:to-black"
                  onClick={clearStockLedgerFilters}
                >
                  Clear Filters
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <table data-wv-grid="sizing-stock" className="min-w-full border-collapse border border-slate-200 text-[13px]">
                <thead className="sticky top-0 z-20 bg-gradient-to-r from-slate-800 via-teal-800 to-emerald-800 text-[11px] font-bold uppercase tracking-wide text-white shadow-sm">
                  <tr>
                    {[
                      'Sizing Party',
                      'Yarn',
                      'Owner',
                      'Balance LBS',
                      'Balance KG',
                      'Packages',
                      'Small Cones',
                      'Large Cones',
                    ].map((head) => (
                      <th
                        key={head}
                        className="whitespace-nowrap border-r border-white/10 px-3 py-2 text-center last:border-r-0"
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row, index) => (
                      <tr
                        key={index}
                        className={`cursor-pointer transition hover:bg-teal-50 ${
                          index % 2 ? 'bg-slate-50/60' : 'bg-white'
                        }`}
                        onClick={() => {
                          setListFilters((value) => ({
                            ...value,
                            sizingPartyId: row.sizingParty?._id || '',
                            yarnId: row.yarn?._id || '',
                            ownershipType: row.ownershipType || '',
                            ownerPartyId: row.owner?._id || '',
                          }));
                          setParams({
                            tab: 'ledger',
                            sizingPartyId: row.sizingParty?._id || '',
                            yarnId: row.yarn?._id || '',
                            ownershipType: row.ownershipType || '',
                            ownerPartyId: row.owner?._id || '',
                          });
                        }}
                      >
                        <td className="px-3 py-2 font-semibold text-slate-800">
                          {row.sizingParty?.name || '-'}
                        </td>

                        <td className="px-3 py-2">{row.yarn?.name || '-'}</td>

                        <td className="px-3 py-2 font-semibold">
                          {row.ownershipType === 'own' ? 'Own' : row.owner?.name || '-'}
                        </td>

                        <td className={`px-3 py-2 text-right font-bold ${Number(row.balanceLbs ?? lbsFromKg(row.balanceKg)) < 0 ? 'text-rose-700' : 'text-blue-700'}`}>
                          {formatWeavingNumber(row.balanceLbs ?? lbsFromKg(row.balanceKg))}
                        </td>

                        <td className={`px-3 py-2 text-right font-bold ${Number(row.balanceKg || 0) < 0 ? 'text-rose-700' : 'text-blue-700'}`}>
                          {formatWeavingNumber(row.balanceKg)}
                        </td>

                        <td className={`px-3 py-2 text-right font-semibold ${Number(row.balancePackages ?? row.packageBalance ?? 0) < 0 ? 'text-rose-700' : ''}`}>
                          {formatWeavingCount(row.balancePackages ?? row.packageBalance)}
                        </td>

                        <td className={`px-3 py-2 text-right ${Number(row.balanceSmallCones ?? row.smallConeBalance ?? 0) < 0 ? 'font-semibold text-rose-700' : ''}`}>
                          {formatWeavingCount(row.balanceSmallCones ?? row.smallConeBalance)}
                        </td>

                        <td className={`px-3 py-2 text-right ${Number(row.balanceLargeCones ?? row.largeConeBalance ?? 0) < 0 ? 'font-semibold text-rose-700' : ''}`}>
                          {formatWeavingCount(row.balanceLargeCones ?? row.largeConeBalance)}
                        </td>
                      </tr>
                    ))}
                </tbody>
                <tfoot className="sticky bottom-0 z-20 bg-slate-900 text-xs font-black text-white shadow-[0_-2px_6px_rgba(15,23,42,0.2)]">
                  <tr>
                    <td className="px-3 py-2" colSpan="3">Filtered Totals ({filteredRows.length})</td>
                    <td className="px-3 py-2 text-right">{formatWeavingNumber(stockTotals.lbs)}</td>
                    <td className="px-3 py-2 text-right">{formatWeavingNumber(stockTotals.kg)}</td>
                    <td className="px-3 py-2 text-right">{formatWeavingCount(stockTotals.packages)}</td>
                    <td className="px-3 py-2 text-right">{formatWeavingCount(stockTotals.small)}</td>
                    <td className="px-3 py-2 text-right">{formatWeavingCount(stockTotals.large)}</td>
                  </tr>
                </tfoot>
              </table>

              {!filteredRows.length && (
                <div className="bg-gradient-to-r from-slate-50 via-white to-teal-50/50 p-10 text-center text-sm text-slate-400">
                  No Stock Found
                </div>
              )}
            </div>
          </section>
        )}
        {/* ===================================================
            MATERIAL LEDGER
        =================================================== */}
        {tab === 'ledger' && (
          <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-teal-100 bg-white shadow-sm">
            <div className="shrink-0 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-teal-50/70 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                <input
                  className="h-10 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                  placeholder="Search ledger..."
                  value={listFilters.search}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      search: e.target.value,
                    }))
                  }
                />

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[150px]"
                  value={listFilters.dateRange}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      dateRange: e.target.value,
                    }))
                  }
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="thisMonth">This Month</option>
                  <option value="thisYear">This Year</option>
                  <option value="custom">Custom</option>
                </select>

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[150px]"
                  value={listFilters.ownershipType}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      ownershipType: e.target.value,
                      ownerPartyId: e.target.value === 'party' ? v.ownerPartyId : '',
                    }))
                  }
                >
                  <option value="">All Ownership</option>
                  <option value="own">Own</option>
                  <option value="party">Party</option>
                </select>

                {listFilters.ownershipType === 'party' && (
                  <select
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[180px]"
                    value={listFilters.ownerPartyId}
                    onChange={(e) =>
                      setListFilters((v) => ({ ...v, ownerPartyId: e.target.value }))
                    }
                  >
                    <option value="">All Owners</option>
                    {meta.productionParties.map((party) => (
                      <option key={party._id} value={party._id}>{party.name}</option>
                    ))}
                  </select>
                )}

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[195px]"
                  value={listFilters.sizingPartyId}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      sizingPartyId: e.target.value,
                    }))
                  }
                >
                  <option value="">All Sizing Parties</option>

                  {meta.parties.map((party) => (
                    <option key={party._id} value={party._id}>
                      {party.name}
                    </option>
                  ))}
                </select>

                <select
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm sm:w-[165px]"
                  value={listFilters.yarnId}
                  onChange={(e) =>
                    setListFilters((v) => ({
                      ...v,
                      yarnId: e.target.value,
                    }))
                  }
                >
                  <option value="">All Yarn</option>

                  {meta.yarns.map((yarn) => (
                    <option key={yarn._id} value={yarn._id}>
                      {yarn.name}
                    </option>
                  ))}
                </select>

                {listFilters.dateRange === 'custom' && (
                  <>
                    <input
                      type="date"
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm sm:w-[145px]"
                      value={listFilters.from}
                      onChange={(e) =>
                        setListFilters((v) => ({
                          ...v,
                          from: e.target.value,
                        }))
                      }
                    />

                    <input
                      type="date"
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm sm:w-[145px]"
                      value={listFilters.to}
                      onChange={(e) =>
                        setListFilters((v) => ({
                          ...v,
                          to: e.target.value,
                        }))
                      }
                    />
                  </>
                )}

                <button
                  type="button"
                  className="h-10 shrink-0 rounded-lg bg-gradient-to-r from-slate-700 to-slate-900 px-4 text-sm font-bold text-white shadow-sm hover:from-slate-800 hover:to-black"
                  onClick={clearStockLedgerFilters}
                >
                  Clear Filters
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <table data-wv-grid="movements" className="min-w-full border-collapse text-sm">
                <thead className="sticky top-0 z-20 bg-gradient-to-r from-slate-800 via-teal-800 to-emerald-800 text-[11px] font-bold uppercase tracking-wide text-white shadow-sm">
                  <tr>
                    {[
                      'Date',
                      'Movement',
                      'Sizing Party',
                      'Yarn',
                      'Owner',
                      'In LBS',
                      'Out LBS',
                      'Packages',
                      'S In',
                      'S Out',
                      'L In',
                      'L Out',
                      'Balance LBS',
                      'Balance KG',
                      'Contract',
                    ].map((head) => (
                      <th
                        key={head}
                        className="whitespace-nowrap border-r border-white/25 px-2 py-1.5 text-center last:border-r-0"
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {filteredRows.map((row, index) => (
                      <tr
                        key={row._id || index}
                        className={`cursor-pointer transition hover:bg-teal-50 ${
                          index % 2 ? 'bg-slate-50/60' : 'bg-white'
                        }`}
                        onClick={() => {
                          const type =
                            row.movementType === 'sizing_issue'
                              ? 'issue'
                              : row.movementType === 'sizing_return'
                                ? 'return'
                                : 'receipt';

                          const id =
                            type === 'issue'
                              ? row.sizingIssueId
                              : type === 'return'
                                ? row._id
                                : row.sizingReceiptId;

                          if (id) {
                            setParams({
                              tab: type === 'issue' ? 'issue' : 'receiving',
                              editType: type,
                              editId: String(id),
                            });
                          } else {
                            setNotice({
                              text: 'This historical ledger row has no editable source record.',
                            });
                          }
                        }}
                      >
                        <td className="whitespace-nowrap border-b border-r border-slate-200 px-2 py-1.5 text-center text-slate-600">
                          {formatBusinessDateForDisplay(row.date, { month: '2-digit' })}
                        </td>

                        <td className="whitespace-nowrap border-b border-r border-slate-200 px-2 py-1.5 text-center">
                          <span className="inline-flex rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] font-bold text-cyan-800">
                            {row.movementLabel}
                          </span>
                        </td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center font-semibold text-slate-800">
                          {row.sizingPartyId?.name || '-'}
                        </td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center">{row.yarnId?.name || '-'}</td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center font-semibold">
                          {row.ownershipType === 'own' ? 'Own' : row.ownerPartyId?.name || '-'}
                        </td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center font-bold text-emerald-700">
                          {row.inLbs ? formatWeavingNumber(row.inLbs) : '-'}
                        </td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center font-bold text-rose-700">
                          {row.outLbs ? formatWeavingNumber(row.outLbs) : '-'}
                        </td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center"><SignedQuantity incoming={row.packageIn} outgoing={row.packageOut} /></td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center text-emerald-700">{row.smallConesIn ? formatWeavingCount(row.smallConesIn) : '-'}</td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center text-rose-700">{row.smallConesOut ? formatWeavingCount(row.smallConesOut) : '-'}</td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center text-emerald-700">{row.largeConesIn ? formatWeavingCount(row.largeConesIn) : '-'}</td>

                        <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center text-rose-700">{row.largeConesOut ? formatWeavingCount(row.largeConesOut) : '-'}</td>

                        <td className={`border-b border-r border-slate-200 px-2 py-1.5 text-center font-black ${Number(row.balanceLbs || 0) < 0 ? 'text-rose-700' : 'text-blue-700'}`}>
                          {formatWeavingNumber(row.balanceLbs ?? lbsFromKg(row.balanceKg))}
                        </td>

                        <td className={`border-b border-r border-slate-200 px-2 py-1.5 text-center font-black ${Number(row.balanceKg || 0) < 0 ? 'text-rose-700' : 'text-blue-700'}`}>
                          {row.balanceKg === null || row.balanceKg === undefined ? '-' : formatWeavingNumber(row.balanceKg)}
                        </td>

                        <td className="border-b border-slate-200 px-2 py-1.5 text-center">{formatDocumentReference(row.contractId?.contractNo) || '-'}</td>
                      </tr>
                    ))}
                </tbody>
                <tfoot className="sticky bottom-0 z-20 bg-slate-900 text-xs font-black text-white shadow-[0_-2px_6px_rgba(15,23,42,0.2)]">
                  <tr>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center" colSpan="5">Filtered Totals ({filteredRows.length})</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center text-emerald-300">{formatWeavingNumber(ledgerTotals.inLbs)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center text-rose-300">{formatWeavingNumber(ledgerTotals.outLbs)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center">{formatWeavingCount(ledgerTotals.packages)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center text-emerald-300">{formatWeavingCount(ledgerTotals.smallIn)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center text-rose-300">{formatWeavingCount(ledgerTotals.smallOut)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center text-emerald-300">{formatWeavingCount(ledgerTotals.largeIn)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center text-rose-300">{formatWeavingCount(ledgerTotals.largeOut)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center">{formatWeavingNumber(ledgerTotals.lbs)}</td>
                    <td className="border-r border-slate-700 px-2 py-1.5 text-center">{formatWeavingNumber(ledgerTotals.kg)}</td>
                    <td className="px-2 py-1.5 text-center">-</td>
                  </tr>
                </tfoot>
              </table>

              {!filteredRows.length && (
                <div className="bg-gradient-to-r from-slate-50 via-white to-teal-50/50 p-10 text-center text-sm text-slate-400">
                  No Ledger Movements Found
                </div>
              )}
            </div>
          </section>
        )}
        {billDetail && (
          <WeavingRecordDetailModal
            title={`Sizing Bill ${formatDocumentReference(billDetail.billNo)}`}
            fields={[
              ['Bill Date', billDetail.billDate],
              ['Sizing Party', billDetail.sizingPartyId?.name],
              ['Linked Receipt', formatDocumentReference(billDetail.receiptId?.receiptNo)],
              ['Billable KG', billDetail.billableWeightKg],
              ['Rate / KG', money(billDetail.ratePerKg)],
              ['Gross Amount', money(billDetail.grossAmount)],
              ['GST', `${billDetail.gstPercent || 0}% (${money(billDetail.gstAmount)})`],
              ['Total', money(billDetail.billAmount)],
              ['Paid', money(billDetail.paidAmount)],
              ['Balance', money(billDetail.balanceDue)],
              ['Payment Status', billDetail.paymentStatus],
              ['Due Date', billDetail.dueDate],
              ['Document Status', billDetail.status],
              ['Notes', billDetail.notes],
            ]}
            onClose={closeBillDetail}
          />
        )}
      </div>
    </div>
  );
};

export default WeavingSizingPage;
