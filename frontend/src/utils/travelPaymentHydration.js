const getId = (record) => String(typeof record === 'object' ? record?._id || '' : record || '');

export const mergeTravelPaymentOptions = (freshRecords = [], preservedRecords = []) => {
  const result = Array.isArray(freshRecords) ? [...freshRecords] : [];
  const ids = new Set(result.map(getId).filter(Boolean));
  (Array.isArray(preservedRecords) ? preservedRecords : []).forEach((record) => {
    const id = getId(record);
    if (id && !ids.has(id)) {
      result.push(record);
      ids.add(id);
    }
  });
  return result;
};

export const getHydratedTravelCounterparty = (payment = {}, direction = 'receive') => {
  const party = payment?.partyId && typeof payment.partyId === 'object' ? payment.partyId : null;
  const primary = direction === 'vendor' ? payment?.supplier : payment?.customer;
  const counterparty = primary && typeof primary === 'object' ? primary : null;
  return party
    ? { type: 'party', id: getId(party), record: party }
    : { type: direction === 'vendor' ? 'vendor' : 'customer', id: getId(primary), record: counterparty };
};
