import { getKacchiContractAvailableMeter, getKacchiSourceOptions, getPendingKacchiMeter } from './kacchiContractAvailability';

const ownContract = { _id: 'contract-1', itemId: 'quality-1', partyId: 'party-1', contractType: 'sale' };
const conversionContract = { _id: 'contract-2', itemId: 'quality-1', partyId: 'party-2', contractType: 'conversion' };

test('Than availability respects contract, quality, grade and party ownership', () => {
  const availableMeter = getKacchiContractAvailableMeter({
    contract: conversionContract,
    entryMode: 'than',
    availableThans: [
      { _id: '1', meter: 100, fabricQualityId: 'quality-1', contractId: 'contract-2', grade: 'a', ownershipType: 'party', ownerPartyId: 'party-2' },
      { _id: '2', meter: 40, fabricQualityId: 'quality-1', contractId: 'contract-2', grade: 'b', ownershipType: 'party', ownerPartyId: 'party-2' },
      { _id: '3', meter: 70, fabricQualityId: 'quality-1', contractId: 'contract-2', grade: 'a', ownershipType: 'party', ownerPartyId: 'another-party' },
    ],
  });

  expect(availableMeter).toBe(100);
});

test('Manual availability uses reconciled normal stock and restores the edited Kacchi meter', () => {
  const availableMeter = getKacchiContractAvailableMeter({
    contract: ownContract,
    entryMode: 'manual',
    manualStock: [
      { meter: 125.5, fabricQualityId: 'quality-1', category: 'normal', ownershipType: 'own' },
      { meter: 50, fabricQualityId: 'quality-1', category: 'rejected', ownershipType: 'own' },
    ],
    currentKacchi: { contractId: 'contract-1', entryMode: 'manual', totalMeter: 25 },
  });

  expect(availableMeter).toBe(150.5);
});

test('Source options aggregate only supplied scoped rows by location', () => {
  const options = getKacchiSourceOptions({
    rows: [
      { godownId: 'godown-1', meter: 100 },
      { godownId: 'godown-1', meter: 25.5 },
      { godownId: null, meter: 10 },
    ],
    godowns: [{ _id: 'godown-1', name: 'Main Godown' }],
    fabricQualityName: 'Grey Cotton',
  });

  expect(options).toEqual([
    { _id: 'godown-1', sourceName: 'Main Godown', qualityName: 'Grey Cotton', availableMeter: 125.5 },
    { _id: '__folding__', sourceName: 'Folding / Unassigned', qualityName: 'Grey Cotton', availableMeter: 10 },
  ]);
});

test('Pending Kacchi meter uses uninvoiced Pakki billable quantity or subtracts settled gross meter', () => {
  const kacchi = { _id: 'kacchi-1', totalMeter: 200 };

  expect(getPendingKacchiMeter(kacchi, [
    { status: 'finalized', sourceKacchiId: 'kacchi-1', billableMeter: 175, grossMeter: 200, invoiceId: null },
  ])).toBe(175);

  expect(getPendingKacchiMeter(kacchi, [
    { status: 'finalized', sourceKacchiId: 'kacchi-1', grossMeter: 80, invoiceId: 'invoice-1' },
  ])).toBe(120);
});
