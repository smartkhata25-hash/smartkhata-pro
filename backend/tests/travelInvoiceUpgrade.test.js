const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeBookingItem, _test } = require("../services/travel/travelBookingService");
const { buildTravelInvoicePrint } = require("../services/travel/travelPrintBuilder");
const { renderTravelInvoiceHtml } = require("../templates/travelInvoiceTemplate");
const Booking = require("../models/TravelBooking");

const rates = { baseCurrency: "PKR" };
const price = (items) => _test.applyEstimatedTotals(items, rates);
const normalize = (row) => normalizeBookingItem({
  costCurrency: "PKR", sellingCurrency: "PKR", ...row,
}, row.itemType);
const hotel = (city, rate, nights) => ({
  componentType: "hotel", label: city, sellingCurrency: "PKR", costCurrency: "PKR",
  hotelPricing: { city, nights, chargePerRoom: true,
    roomPricing: [{ roomType:"double", occupancy:2, quantity:1, costPrice:10, sellingPrice:rate }] },
});

function invoice(item, mode) {
  return buildTravelInvoicePrint({
    bookingItems: [item], travelers: [], baseCurrency: "PKR",
    sellingTotal: item.estimatedSellingBase, additionalCharges: 40, discountAmount: 20,
    netSale: item.estimatedSellingBase + 20, receivedAmount: 25, customerDue: item.estimatedSellingBase - 5,
  }, { travelInvoice: { header: {}, settings:{packagePriceMode:mode}, layout:{} } });
}

test("two independent city stays, reverse order and a further visit", () => {
  const hotels = [hotel("madinah",20,2),hotel("makkah",30,3),hotel("madinah",10,1)];
  Object.assign(hotels[0].hotelPricing, {checkIn:"2026-05-01",checkOut:"2026-05-03",nights:99});
  const item = normalize({ itemType:"umrah_package", umrahDetails:{
    packageMode:"custom_component_package", packageName:"Family", components:hotels,
  }});
  const priced = price([item]);
  assert.equal(priced.sellingTotal,140);
  assert.equal(priced.costTotal,60);
  const saved = priced.bookingItems[0];
  assert.deepEqual(saved.umrahDetails.components.map(row => row.estimatedSellingBase),[40,90,10]);
  const total = invoice(saved, "total");
  const services = invoice(saved, "services");
  assert.deepEqual(services.totals,total.totals);
  assert.equal(services.items[0].amount,total.items[0].amount);
  assert.equal(services.items[0].paxRateLines.length,3);
  assert.match(services.items[0].paxRateLines[1],/makkah.*90/i);
  assert.doesNotMatch(renderTravelInvoiceHtml(services),/vendor paid|cost price|profit/i);
});

test("complete package notes are non-posting and require exact sale reconciliation", () => {
  const raw = {itemType:"umrah_package", sellingPrice:500, costPrice:320,
    umrahDetails:{packageName:"Saved Eid name",packageMode:"complete_vendor_package"}};
  const baseline=price([normalize(raw)]);
  const allocations=[{label:"Flight",cost:9000,sale:310},{label:"Room",cost:4000,sale:190}];
  const annotated=price([normalize({...raw,umrahDetails:{...raw.umrahDetails, allocations}})]);
  assert.deepEqual(annotated.currencyBreakdown,baseline.currencyBreakdown);
  assert.equal(annotated.costTotal,320);
  assert.equal(annotated.sellingTotal,500);
  const item=annotated.bookingItems[0];
  assert.equal(item.umrahDetails.packageName,"Saved Eid name");
  const doc=invoice(item,"services");
  assert.match(renderTravelInvoiceHtml(doc),/Flight: .*310/);
  assert.doesNotMatch(renderTravelInvoiceHtml(doc),/9,?000|4,?000/);
  const standard=invoice(item);
  assert.doesNotMatch(renderTravelInvoiceHtml(standard),/Flight: .*310/);
  item.umrahDetails.allocations[0].sale = 309;
  assert.deepEqual(invoice(item,"services").items,standard.items);
  assert.equal(item.estimatedSellingBase,500);
});

test("overnight prices from calculator survive with the saved weekend split", () => {
  const room = hotel("makkah",100,3);
  Object.assign(room.hotelPricing,{checkIn:"2026-05-06",checkOut:"2026-05-09",usesNightlyBreakdown:true,
    normalNights:1,weekendNights:2,normalRate:100,weekendRate:150,normalSubtotal:100,weekendSubtotal:300,
    costSubtotal:0,sellingSubtotal:400,markWeekend:true});
  const item = normalize({itemType:"umrah_package",umrahDetails:{packageMode:"custom_component_package",components:[room]}});
  const totals=price([item]);
  assert.equal(totals.sellingTotal,400);
  assert.equal(totals.costTotal,0);
  assert.equal(item.umrahDetails.components[0].hotelPricing.weekendNights,2);
});

test("optional details survive normalization, schema cast and subsequent edit", () => {
  const time="2026-12-04T14:30:00Z";
  const rows=[
    {itemType:"air_ticket",ticketDetails:{flightNumber:"PK-1",arrivalDateTime:time, returnFlightNumber:"PK-2",returnArrivalDateTime:time}},
    {itemType:"visit_visa",visaDetails:{visaNumber:"0011", visaExpiry:"2026-12-25"}},
    {itemType:"appointment",appointmentDetails:{dateTime:time,reference:"Ref-2"}},
    {itemType:"transport",transportDetails:{dateTime:time,pickup:"Airport",dropoff:"Hotel"}},
    {itemType:"hotel",hotelDetails:{nights:4}},
    {itemType:"service",description:"Service",sellingPrice:45},
    {itemType:"umrah_package",umrahDetails:{packageMode:"custom_component_package",components:[
      {componentType:"air_ticket",operations:{flightNumber:"AB-8",arrivalDateTime:time}},
      {componentType:"transport",operations:{pickup:"Gate",dropoff:"Hotel",dateTime:time}},
    ]}},
  ];
  const doc=new Booking({bookingItems:rows.map(normalize)});
  const saved=doc.toObject().bookingItems.map(normalize);
  assert.equal(saved[0].ticketDetails.returnFlightNumber,"PK-2");
  assert.equal(saved[0].ticketDetails.arrivalDateTime.toISOString().slice(0,16),time.slice(0,16));
  assert.equal(saved[1].visaDetails.visaNumber,"0011");
  assert.equal(saved[2].appointmentDetails.reference,"Ref-2");
  assert.equal(saved[3].transportDetails.dropoff,"Hotel");
  assert.equal(saved[4].hotelDetails.nights,4);
  assert.equal(saved[5].sellingPrice,45);
  assert.equal(saved[6].umrahDetails.components[0].operations.flightNumber,"AB-8");
  assert.equal(saved[6].umrahDetails.components[1].operations.pickup,"Gate");
});
