import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import InvoiceTable from './InvoiceTable';
import { updatePurchaseItemMoney, serializePurchaseItems } from '../utils/money';

jest.mock('./ProductDropdown', () => function MockProductDropdown() {
  return <input aria-label="product" />;
});

jest.mock('../i18n/i18n', () => ({
  t: (key) => key,
}));

const populatedItem = (overrides = {}) => ({
  search: 'Test product',
  name: 'Test product',
  productId: 'product-1',
  description: '',
  cost: 750,
  quantity: 3,
  rate: 20,
  amount: 60,
  ...overrides,
});

const PurchaseTableHarness = ({ initialItem }) => {
  const [items, setItems] = useState([initialItem]);

  const handleQtyRateChange = (index, field, value) => {
    setItems(current => current.map((item, row) => row === index ? updatePurchaseItemMoney(item, field, value) : item));
  };

  return (
    <InvoiceTable
      items={items}
      setItems={setItems}
      products={[]}
      handleQtyRateChange={handleQtyRateChange}
      clearOnFocus={() => {}}
      mode="purchase"
    />
  );
};

const purchaseInputs = () => screen.getAllByRole('spinbutton').slice(0, 4);

describe('purchase invoice amount editing', () => {
  test.each([[144, 1300, 9.03], [3, 100, 33.33], [12, 1200, 100], [7, 100, 14.29]])(
    'shows two decimals for quantity %s and amount %s', (quantity, amount, displayedCost) => {
    render(<PurchaseTableHarness initialItem={populatedItem({ quantity })} />);

    const [, , amountInput] = purchaseInputs();
    fireEvent.change(amountInput, { target: { value: String(amount) } });

    const [, costInput, updatedAmountInput, salePriceInput] = purchaseInputs();
    expect(costInput).toHaveValue(displayedCost);
    expect(updatedAmountInput).toHaveValue(amount);
    expect(salePriceInput).toHaveValue(750);
  });

  test('recalculates amount when quantity or purchase cost changes', () => {
    render(
      <PurchaseTableHarness
        initialItem={populatedItem({ quantity: 5, rate: 20, amount: 100 })}
      />
    );

    const [, costInput] = purchaseInputs();
    fireEvent.change(costInput, { target: { value: '250' } });

    expect(purchaseInputs()[2]).toHaveValue(1250);
  });

  test('handles zero quantity without producing an invalid purchase cost', () => {
    render(
      <PurchaseTableHarness
        initialItem={populatedItem({ quantity: 0, rate: 0, amount: 0 })}
      />
    );

    fireEvent.change(purchaseInputs()[2], { target: { value: '500' } });

    const [, costInput, amountInput] = purchaseInputs();
    expect(costInput).toHaveValue(null);
    expect(amountInput).toHaveValue(500);
  });
});

test('focus and blur preserve the precise price used for quantity changes', () => {
  render(<PurchaseTableHarness initialItem={populatedItem({ quantity: 144, rate: 1300 / 144, amount: 1300 })} />);
  const [quantity, price, amount] = purchaseInputs();
  expect(price).toHaveValue(9.03);
  fireEvent.focus(price);
  fireEvent.blur(price);
  fireEvent.change(quantity, { target: { value: '288' } });
  expect(amount).toHaveValue(2600);
  fireEvent.change(price, { target: { value: '9.05' } });
  expect(amount).toHaveValue(2606.4);
});

test('fractional quantities, draft round-trip, and print share the precise purchase values', () => {
  const item = updatePurchaseItemMoney(populatedItem({ quantity: 1.5 }), 'amount', 100);
  const restored = JSON.parse(JSON.stringify(item));
  const [saved] = serializePurchaseItems([restored]);
  const [printed] = serializePurchaseItems([restored], { includeDetails: true });
  expect(saved.price).toBe(100 / 1.5);
  expect(saved.total).toBe(100);
  expect(printed).toMatchObject(saved);
  expect(updatePurchaseItemMoney(item, 'quantity', 3).amount).toBe(200);
  expect(updatePurchaseItemMoney(item, 'rate', Infinity)).toBe(item);
  expect(updatePurchaseItemMoney(item, 'amount', -1)).toBe(item);
});
