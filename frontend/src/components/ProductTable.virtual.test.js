import { render, screen, fireEvent } from '@testing-library/react';
import ProductTable from './ProductTable';

jest.mock('react-router-dom', () => ({ useNavigate: () => () => {} }), { virtual: true });
jest.mock('../utils/permissionHelper', () => ({ hasPermission: () => true }));
jest.mock('../utils/inventorySync', () => ({ inventoryChanged: () => {} }));
jest.mock('../services/inventoryService', () => ({ deleteProduct: async () => {} }));
jest.mock('./AttachmentViewerModal', () => () => null);
jest.mock('../utils/backendPrintDocument', () => ({ buildPrintQuery: () => '', downloadBackendPdf: async () => {}, openBackendPrintWindow: async () => {} }));

const products = Array.from({ length: 3000 }, (_, n) => ({
  _id: String(n).padStart(24, '0'), name: `Item ${n}`, unit: 'piece', unitCost: 1, salePrice: 2, stock: n % 4 ? 3 : 0,
  lowStockThreshold: 1, categoryId: null, image: n === 2999 ? { url: 'https://example.invalid/x.webp' } : { url: '' },
}));

test('renders only nearby rows of a large list while search still covers every item', () => {
  global.fetch = jest.fn();
  render(<ProductTable products={products} codeSettings={{ enabled: false }} onEdit={() => {}} />);
  const rendered = screen.getAllByText(/^Item \d+$/).length;
  expect(rendered).toBeGreaterThan(10);
  expect(rendered).toBeLessThan(120);

  fireEvent.change(screen.getByPlaceholderText(/.+/), { target: { value: 'Item 2999' } });
  expect(screen.getAllByText(/^Item \d+$/).map((cell) => cell.textContent)).toEqual(['Item 2999']);
  const image = screen.getByAltText('Item 2999');
  expect(image.getAttribute('loading')).toBe('lazy');
  expect(image.getAttribute('decoding')).toBe('async');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('marks stock as unverified until the server confirms it', () => {
  render(<ProductTable products={products.slice(0, 3)} codeSettings={{ enabled: false }} syncStatus="refreshing" onEdit={() => {}} />);
  expect(screen.getAllByTitle(/verified|تصدیق/).length).toBe(3);
});
