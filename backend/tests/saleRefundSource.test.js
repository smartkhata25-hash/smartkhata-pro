const test = require('node:test');
const assert = require('node:assert/strict');
const { allocateSource, validateRequest, sourceResponse } = require('../services/saleRefundSource');
const item = { productId: 'a'.repeat(24), price: 10, quantity: 5, postedProduct: { name: 'Rice' } };
const invoice = { _id: 'b'.repeat(24), customerId: 'c'.repeat(24), items: [item, item], totalAmount: 100 };
const history = [{ items: [{ ...item, quantity: 4 }], totalAmount: 40 }];
const source = { invoice, contact: {}, ...allocateSource(invoice, history) };
const body = { originalInvoiceId: invoice._id, customerId: invoice.customerId, sourceRevision: source.revision,
  paymentType: 'credit', totalAmount: 60 };
test('duplicate lines share remaining six at posted price', () => {
  const {items} = sourceResponse(source);
  assert.deepEqual(items.map(i => i.quantity), [1, 5]);
  assert.equal(validateRequest(source, body, items).amount, 60);
  assert.throws(() => validateRequest(source, body, [item, item]), {refundCode:'quantity'});
  assert.throws(() => validateRequest(source, body, [{...item,price:11}]));
});
test('stale revision, contact substitution and exhausted sale', () => {
  for (const patch of [{sourceRevision:'old'}, {customerId:'other'}, {partyId:'other'}]) {
    assert.throws(() => validateRequest(source, {...body,...patch}, [item]));
  }
  assert.throws(() => allocateSource(invoice,[invoice]), {refundCode:'exhausted'});
});
test('full discount reversal only', () => {
  const discounted = allocateSource({...invoice,discountAmount:5,totalAmount:95},[]);
  assert.throws(()=>validateRequest({...discounted,invoice},{...body,sourceRevision:discounted.revision},[item]),{refundCode:'policy'});
});
