import { createEmptyBookingItem, prepareBookingForForm } from '../travelBookingConfig';
import { sanitizeDraftState, calculateUmrahComponentSourceTotals } from './bookingFormUtils';
import { stayNights, updateStay } from './travelInvoiceStay';

test('a manual stay and two independently priced hotels remain independent', () => {
  expect(stayNights('', '')).toBe('');
  expect(stayNights('2028-02-28', '2028-03-01')).toBe(2);
  expect(stayNights('2026-03-03','2026-03-01')).toBe('');
  const stay = { nights: 4, chargePerRoom: true, roomPricing: [{
    roomType: 'double', occupancy: 2, quantity: 2, sellingPrice: 40, costPrice: 21,
  }] };
  const a = updateStay(stay, { checkIn: '2026-05-01' });
  const b = updateStay(a, { checkOut: '2026-05-04' });
  const total = hotelPricing => calculateUmrahComponentSourceTotals({componentType:'hotel',hotelPricing});
  expect(total(a)).toMatchObject({selling:320,cost:168});
  expect(total(b)).toMatchObject({selling:240,cost:126});
  expect(stay.nights).toBe(4);
});

test('planner rate snapshots remain intact; explicit date edits use saved calculator rates', () => {
  const pricing = { city:'makkah', checkIn:'2026-05-06', checkOut:'2026-05-09', nights:3,
    usesNightlyBreakdown:true, markWeekend:true, normalRate:100, weekendRate:150,
    weekendNights:2, normalNights:1, sellingSubtotal:400, costSubtotal:20 };
  expect(updateStay(pricing,{city:'makkah'})).toEqual(pricing);
  expect(updateStay(pricing,{checkOut:'2026-05-10'})).toMatchObject({
    nights:4,weekendNights:2,normalNights:2,sellingSubtotal:500,costSubtotal:20,
  });
});

test('draft and saved form retain the chosen package, planner details and operational fields', () => {
  localStorage.setItem('lang','en');
  const item=createEmptyBookingItem('umrah_package');
  expect(item.umrahDetails.packageName).toBe('Umrah Package');
  expect(item.umrahDetails.components).toHaveLength(0);
  const hotelId='a'.repeat(24);
  const vendorId='b'.repeat(24);
  Object.assign(item.umrahDetails, {packageName:'Private family', packageMode:'custom_component_package',
    plannerInfo:{startCity:'madinah'}, components:[
      {componentType:'hotel',hotelId,vendorId,hotelPricing:{city:'madinah',checkIn:'2026-04-10',checkOut:'2026-04-12',nights:2}},
      {componentType:'air_ticket', operations:{flightNumber:'PK-123',arrivalDateTime:'2026-04-11T01:00'}},
    ]});
  const draft=sanitizeDraftState({bookingItems:[item]});
  const saved=prepareBookingForForm(draft).bookingItems[0];
  expect(saved.umrahDetails.packageName).toBe('Private family');
  expect(saved.umrahDetails.plannerInfo.startCity).toBe('madinah');
  expect(saved.umrahDetails.components[0]).toMatchObject({hotelId,vendorId,hotelPricing:{city:'madinah',nights:2}});
  expect(saved.umrahDetails.components[1].operations.flightNumber).toBe('PK-123');
});
