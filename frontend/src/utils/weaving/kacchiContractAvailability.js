const id = (value) => String(value?._id || value || '');

const sumMeter = (rows) =>
  rows.reduce((total, row) => total + Number(row.meter || 0), 0);

export const getKacchiContractAvailableMeter = ({
  contract,
  entryMode,
  availableThans = [],
  manualStock = [],
  currentSources = [],
  currentKacchi = null,
}) => {
  if (!contract) return null;

  const contractId = id(contract);
  const partyId = id(contract.partyId);
  const fabricQualityId = id(contract.itemId);
  const ownershipType = contract.contractType === 'conversion' ? 'party' : 'own';

  if (!contractId || !fabricQualityId) return null;

  if (entryMode === 'manual') {
    const available = sumMeter(
      manualStock.filter(
        (row) =>
          id(row.fabricQualityId) === fabricQualityId &&
          row.category === 'normal' &&
          row.ownershipType === ownershipType &&
          (ownershipType !== 'party' || id(row.ownerPartyId) === partyId) &&
          Number(row.meter || 0) > 0
      )
    );
    const currentMeter =
      currentKacchi?.entryMode === 'manual' &&
      id(currentKacchi.contractId) === contractId
        ? Number(currentKacchi.totalMeter || 0)
        : 0;

    return available + currentMeter;
  }

  const sources = [...availableThans];
  const knownIds = new Set(sources.map((row) => id(row)));
  currentSources.forEach((row) => {
    if (!knownIds.has(id(row))) sources.push(row);
  });

  return sumMeter(
    sources.filter(
      (row) =>
        (!row.grade || row.grade === 'a') &&
        (!row.contractId || id(row.contractId) === contractId) &&
        id(row.fabricQualityId) === fabricQualityId &&
        row.ownershipType === ownershipType &&
        (ownershipType !== 'party' || id(row.ownerPartyId) === partyId) &&
        Number(row.meter || 0) > 0
    )
  );
};

export const getKacchiSourceOptions = ({
  rows = [],
  godowns = [],
  fabricQualityName = '-',
  currentManualKacchi = null,
}) => {
  const options = new Map();
  const ensure = (godownId) => {
    const sourceId = id(godownId) || '__folding__';
    if (!options.has(sourceId)) {
      options.set(sourceId, {
        _id: sourceId,
        sourceName:
          sourceId === '__folding__'
            ? 'Folding / Unassigned'
            : godowns.find((godown) => id(godown) === sourceId)?.name || 'Unknown Location',
        qualityName: fabricQualityName,
        availableMeter: 0,
      });
    }
    return options.get(sourceId);
  };

  rows.forEach((row) => {
    ensure(row.godownId).availableMeter += Number(row.meter || 0);
  });

  if (currentManualKacchi?.entryMode === 'manual') {
    ensure(currentManualKacchi.godownId).availableMeter += Number(currentManualKacchi.totalMeter || 0);
  }

  return [...options.values()];
};

export const getPendingKacchiMeter = (kacchi, pakkis = []) => {
  if (!kacchi) return 0;

  const related = pakkis.filter(
    (pakki) =>
      pakki.status === 'finalized' &&
      id(pakki.kacchiId || pakki.sourceKacchiId) === id(kacchi)
  );
  const awaitingInvoice = related.filter((pakki) => !pakki.invoiceId);

  if (awaitingInvoice.length) {
    return Math.max(
      0,
      awaitingInvoice.reduce(
        (total, pakki) => total + Number(pakki.billableMeter ?? pakki.grossMeter ?? 0),
        0
      )
    );
  }

  const settledGrossMeter = related.reduce(
    (total, pakki) => total + Number(pakki.grossMeter || 0),
    0
  );

  return Math.max(0, Number(kacchi.totalMeter || 0) - settledGrossMeter);
};
