import { useTradingLocal } from '../offline/tradingData';
import useTradingLedger from '../hooks/useTradingLedger';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import PageLayout from '../components/PageLayout';
import LedgerTable from '../components/LedgerTable';

import { fetchParties } from '../services/partyService';
import { fetchTravelParties } from '../services/travelMasterService';
import PartyLedgerHeader from '../components/PartyLedgerHeader';
import { getPartyLedger } from '../services/partyLedgerService';

import { t } from '../i18n/i18n';
import usePageMemory from '../hooks/usePageMemory';
import useTradingLedgerDelete from '../hooks/useTradingLedgerDelete';
import useTravelLedgerDelete from '../hooks/useTravelLedgerDelete';
import useTravelScopedFeedback from '../hooks/useTravelScopedFeedback';
import { resolveTravelLedgerEditPath } from '../utils/travelLedgerActionResolver';
const currentYear = new Date().getFullYear();

const PARTY_LEDGER_DEFAULTS = {
  selectedPartyId: '',
  partyName: '',
  startDate: `${currentYear}-01-01`,
  endDate: `${currentYear}-12-31`,
  search: '',
};

const PartyLedgerPage = () => {
  const { partyId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const moduleScope = searchParams.get('moduleScope') === 'travel' ? 'travel' : '';
  const showLedgerError = useTravelScopedFeedback(moduleScope);
  const isTravelLedger = moduleScope === 'travel';

  const [parties, setParties] = useState([]);
  const [legacyLedger, setLedger] = useState([]);

  const [legacySummary, setSummary] = useState({
    opening: 0,
    debit: 0,
    credit: 0,
    closing: 0,
  });

  const [legacyLoading, setLoading] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const ledgerRequestRef = useRef({ sequence: 0, inFlightKey: '', entityId: '', hasData: false });

  const { state: pageMemory, updateField: updatePageField } = usePageMemory(
    isTravelLedger ? 'travel_party_ledger_page_state' : 'party_ledger_page_state',
    PARTY_LEDGER_DEFAULTS,
    {
      expiryHours: 24,
      delay: 350,
    }
  );

  const { selectedPartyId, partyName, startDate, endDate, search } = pageMemory;

  const offlineWriter = useTradingLocal();
  const online = !isTravelLedger;
  const activeParty = partyId && String(partyId) !== String(selectedPartyId) ? '' : selectedPartyId;
  const trading = useTradingLedger('party', activeParty, startDate, endDate, online);
  const { reload } = trading;
  const ledger = online ? trading.ledger : legacyLedger;
  const loading = online ? trading.loading : legacyLoading;
  const summary = online ? trading : legacySummary;


  const setSelectedPartyId = useCallback(
    (value) => updatePageField('selectedPartyId', value || ''),
    [updatePageField]
  );

  const setPartyName = useCallback(
    (value) => updatePageField('partyName', value || ''),
    [updatePageField]
  );

  const setStartDate = useCallback(
    (value) => updatePageField('startDate', value || ''),
    [updatePageField]
  );

  const setEndDate = useCallback(
    (value) => updatePageField('endDate', value || ''),
    [updatePageField]
  );

  const setSearch = useCallback(
    (value) => updatePageField('search', value || ''),
    [updatePageField]
  );

  useEffect(() => {
    const loadParties = isTravelLedger
      ? fetchTravelParties({ includeBalance: 'false' }, { forceRefresh: true })
      : fetchParties();

    Promise.resolve(loadParties)
      .then((data) => {
        setParties(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        console.error('Party load failed:', err);
        showLedgerError(t('alerts.partyListLoadFailed'));
      });
  }, [isTravelLedger, showLedgerError]);

  const loadLedger = useCallback(
    async (id, start = '', end = '') => {
      if (!id) {
        setLedger([]);

        setSummary({
          opening: 0,
          debit: 0,
          credit: 0,
          closing: 0,
        });

        return;
      }

      const requestKey = `${id}|${start || ''}|${end || ''}|${moduleScope}`;
      if (ledgerRequestRef.current.inFlightKey === requestKey) return;

      const requestId = ledgerRequestRef.current.sequence + 1;
      const changedEntity = ledgerRequestRef.current.entityId !== String(id);
      ledgerRequestRef.current = {
        ...ledgerRequestRef.current,
        sequence: requestId,
        inFlightKey: requestKey,
        entityId: String(id),
        hasData: changedEntity ? false : ledgerRequestRef.current.hasData,
      };

      if (changedEntity) {
        setLedger([]);
        setSummary({ opening: 0, debit: 0, credit: 0, closing: 0 });
      }
      setLoading(!ledgerRequestRef.current.hasData);

      try {
        const data = await getPartyLedger(id, start || '', end || '', {
          moduleScope,
        });

        if (ledgerRequestRef.current.sequence !== requestId) return;

        setLedger(Array.isArray(data?.ledger) ? data.ledger : []);

        setSummary({
          opening: Number(data?.openingBalance || 0),
          debit: Number(data?.totalDebit || 0),
          credit: Number(data?.totalCredit || 0),
          closing: Number(data?.closingBalance || 0),
        });

        setSelectedPartyId(data?.partyId || id);

        if (data?.partyName) {
          setPartyName(data.partyName);
        }
        ledgerRequestRef.current.hasData = true;
      } catch (err) {
        if (ledgerRequestRef.current.sequence !== requestId) return;
        console.error('Party ledger load failed:', err);

        showLedgerError(t('alerts.partyLedgerLoadFailed'));
      } finally {
        if (ledgerRequestRef.current.sequence === requestId) {
          ledgerRequestRef.current.inFlightKey = '';
          setLoading(false);
        }
      }
    },
    [moduleScope, setSelectedPartyId, setPartyName, showLedgerError]
  );

  const handleLedgerDeleted = useCallback(async () => {
    await Promise.all([
      online ? reload() : loadLedger(selectedPartyId, startDate, endDate),
      fetchParties().then((rows) => setParties(Array.isArray(rows) ? rows : [])),
    ]);
  }, [online, reload, selectedPartyId, startDate, endDate, loadLedger]);
  const tradingLedgerDelete = useTradingLedgerDelete({
    enabled: !isTravelLedger,
    onDeleted: handleLedgerDeleted,
  });
  const travelLedgerDelete = useTravelLedgerDelete({
    enabled: isTravelLedger,
    onDeleted: handleLedgerDeleted,
  });
  const ledgerDelete = isTravelLedger ? travelLedgerDelete : tradingLedgerDelete;

  useEffect(() => {
    if (!partyId) return;

    const selected = parties.find((party) => String(party._id) === String(partyId));

    setSelectedPartyId(selected?._id || partyId);

    if (selected?.name) {
      setPartyName(selected.name);
    }
  }, [partyId, parties, setSelectedPartyId, setPartyName]);

  useEffect(() => {
    if (partyId && String(selectedPartyId) !== String(partyId)) return;
    if (!selectedPartyId) {
      setLedger([]);

      setSummary({
        opening: 0,
        debit: 0,
        credit: 0,
        closing: 0,
      });

      return;
    }

    const selected = parties.find((party) => String(party._id) === String(selectedPartyId));

    if (selected?.name) {
      setPartyName(selected.name);
    }

    if (!online) loadLedger(selectedPartyId, startDate, endDate);
  }, [online, partyId, selectedPartyId, parties, startDate, endDate, loadLedger, setPartyName]);
  const totalDebit = summary.debit;
  const totalCredit = summary.credit;
  const closingBalance = summary.closing;
  const opening = summary.opening;

  const balanceStatus =
    closingBalance > 0
      ? t('ledger.receivable')
      : closingBalance < 0
        ? t('ledger.payable')
        : t('ledger.settled');

  const balanceColor = closingBalance > 0 ? '#16a34a' : closingBalance < 0 ? '#dc2626' : '#6b7280';

  const handleRowEdit = (entry) => {
    if (!entry) return;

    const type = entry.sourceType?.toLowerCase();

    if (type === 'travel_booking' && (entry.invoiceId || entry.referenceId)) {
      navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);
      return;
    }

    if (type === 'travel_vendor_cost' && (entry.invoiceId || entry.referenceId)) {
      navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);
      return;
    }

    if (type === 'travel_refund' && entry.referenceId) {
      navigate(`/travel/refunds/${entry.referenceId}`);
      return;
    }

    if (type === 'refund_payment' && entry.originModule === 'travel_refund' && entry.referenceId) {
      navigate(`/travel/refunds/${entry.referenceId}`);
      return;
    }

    if (type === 'travel_vendor_return' && entry.referenceId) {
      navigate(`/travel/vendor-returns/${entry.referenceId}`);
      return;
    }

    if (type === 'purchase_return_payment' && entry.referenceId) {
      navigate(entry.originModule === 'travel_refund'
        ? `/travel/refunds/${entry.referenceId}`
        : `/travel/vendor-returns/${entry.referenceId}`);
      return;
    }

    if (['sale_invoice', 'opening_sale_invoice'].includes(type) && entry.invoiceId) {
      navigate(`/create-sale?invoiceId=${entry.invoiceId}`);

      return;
    }

    if (['purchase_invoice', 'opening_purchase_invoice'].includes(type) && entry.invoiceId) {
      navigate(`/purchase-invoice/${entry.invoiceId}`);

      return;
    }

    if (
      type === 'travel_receive_payment_adjustment' &&
      entry.originModule === 'travel_receive_payment' &&
      entry.referenceId
    ) {
      navigate(`/travel/payments/receive?paymentId=${entry.referenceId}`);
      return;
    }

    if (type === 'receive_payment' && entry.referenceId) {
      navigate(
        entry.originModule === 'travel_invoice'
          ? `/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`
          : entry.originModule === 'travel_receive_payment'
            ? `/travel/payments/receive?paymentId=${entry.referenceId}`
            : `/receive-payments/edit/${entry.referenceId}`
      );

      return;
    }

    if (type === 'pay_bill' && entry.referenceId) {
      if (entry.originModule === 'travel_invoice') {
        navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);
      } else if (entry.originModule === 'travel_vendor_payment') {
        showLedgerError(t('alerts.entryNotEditable'));
      } else {
        navigate(`/pay-bills/edit/${entry.referenceId}`);
      }

      return;
    }

    if (['refund_invoice', 'opening_refund_invoice'].includes(type) && entry.invoiceId) {
      navigate(`/refunds/edit/${entry.invoiceId}`);

      return;
    }

    if (['purchase_return', 'opening_purchase_return'].includes(type) && entry.invoiceId) {
      navigate(`/purchase-returns/edit/${entry.invoiceId}`);

      return;
    }

    showLedgerError(t('alerts.entryNotEditable'));
  };

  return (
    <PageLayout
      headerContent={
        <PartyLedgerHeader
          showBook={trading.book}
          showDays={trading.days}
          ledgerPending={online && Boolean(loading || trading.status)}
          parties={parties}
          partyId={selectedPartyId}
          setPartyId={setSelectedPartyId}
          start={startDate}
          end={endDate}
          setStart={setStartDate}
          setEnd={setEndDate}
          load={(id, start, end) => {
            if (!online) return loadLedger(id || selectedPartyId, start ?? startDate, end ?? endDate);
            if (partyId && id && String(id) !== String(partyId)) {
              navigate('/party-ledger/' + id, { replace: true });
            } else if (id === selectedPartyId && start === startDate && end === endDate) {
              reload();
            }
          }}
          setSearch={setSearch}
          navigate={navigate}
          totalDebit={totalDebit}
          totalCredit={totalCredit}
          closingBalance={closingBalance}
          balanceStatus={online && (loading || trading.status) ? '' : balanceStatus}
          balanceColor={balanceColor}
          isMobile={window.innerWidth <= 768}
          onBack={() => navigate(isTravelLedger ? '/travel/parties' : '/parties')}
          partyName={partyName}
          setPartyName={setPartyName}
          showSuggestions={showSuggestions}
          setShowSuggestions={setShowSuggestions}
          printSize="A5"
          moduleScope={moduleScope}
          showAgingLedger={!isTravelLedger}
        />
      }
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        {loading && ledger.length === 0 && (
          <div
            style={{
              padding: 20,
              textAlign: 'center',
            }}
          >
            {t('common.loading')}
          </div>
        )}

        {!loading && !selectedPartyId && (
          <div
            style={{
              padding: 30,
              textAlign: 'center',
              color: '#6b7280',
            }}
          >
            {t('party.selectToViewLedger')}
          </div>
        )}

        {trading.status && <p role="alert">{t(trading.status)}</p>}
        {!trading.status && !loading && selectedPartyId && ledger.length === 0 && (
          <div
            style={{
              padding: 30,
              textAlign: 'center',
              color: '#6b7280',
            }}
          >
            {t('ledger.noEntries')}
          </div>
        )}

        {selectedPartyId && ledger.length > 0 && (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflow: 'hidden',
            }}
          >
            <LedgerTable
              tradingColumns={trading.columns}
              onSaleRefund={offlineWriter ? undefined : navigate}
              ledgerData={ledger}
              search={search}
              openingBalance={opening}
              onDeleteEntry={ledgerDelete.deleteEntry}
              canDeleteEntry={ledgerDelete.canDeleteEntry}
              deletingEntryId={ledgerDelete.deletingEntryId}
              compactActions={isTravelLedger}
              canEditEntry={isTravelLedger ? (entry) => Boolean(resolveTravelLedgerEditPath(entry)) : undefined}
              onEdit={handleRowEdit}
              onRowClick={handleRowEdit}
            />
          </div>
        )}
      </div>
    </PageLayout>
  );
};

export default PartyLedgerPage;
