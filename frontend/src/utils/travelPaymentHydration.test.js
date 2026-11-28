import {
  getHydratedTravelCounterparty,
  mergeTravelPaymentOptions,
} from './travelPaymentHydration';

test('populated hidden customer remains selectable after active reference list loads later', () => {
  const hidden = { _id: 'hidden-customer', name: 'Historical Customer', isActive: false };
  const merged = mergeTravelPaymentOptions([{ _id: 'active-customer', name: 'Active Customer' }], [hidden]);
  expect(merged.map((row) => row._id)).toEqual(['active-customer', 'hidden-customer']);
  expect(getHydratedTravelCounterparty({ customer: hidden }, 'receive')).toEqual({ type: 'customer', id: 'hidden-customer', record: hidden });
});

test('party and vendor populated objects normalize consistently', () => {
  const party = { _id: 'party-1', name: 'Party Name' };
  const vendor = { _id: 'vendor-1', name: 'Vendor Name' };
  expect(getHydratedTravelCounterparty({ partyId: party, supplier: vendor }, 'vendor')).toEqual({ type: 'party', id: 'party-1', record: party });
  expect(getHydratedTravelCounterparty({ supplier: vendor }, 'vendor')).toEqual({ type: 'vendor', id: 'vendor-1', record: vendor });
});

