import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import ExpenseForm from './ExpenseForm';

let mockParams = {};
let mockPath = '/expenses/add';
jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: mockPath }),
  useNavigate: () => () => {},
  useOutletContext: () => ({}),
  useParams: () => mockParams,
  useSearchParams: () => [new URLSearchParams()],
}), { virtual: true });
jest.mock('jspdf', () => function jsPDF() {});
jest.mock('../utils/permissionHelper', () => ({ hasPermission: () => true }));
jest.mock('../services/expenseTitleService', () => ({ getExpenseTitles: async () => [], createExpenseTitle: () => {} }));
jest.mock('../services/expenseService', () => ({ createExpense: () => {}, updateExpense: () => {}, getExpenseById: async () => mockExisting }));
jest.mock('../services/accountService', () => ({ getAccounts: async () => mockAccounts }));
jest.mock('../offline/tradingData', () => ({
  InvoiceCorrectionNotice: () => null,
  localInvoiceOptions: () => {},
  submitEntryCorrection: () => {},
  tradingLocal: () => {},
  useEntryCorrection: () => ({ draft: null }),
  useTradingLocal: () => null,
}));

let mockExisting = null;
const cash = { _id: 'cash-other', name: 'Counter cash', type: 'Asset', category: 'cash', isActive: true };
const hand = { _id: 'hand', name: 'HANDCASH', code: 'HANDCASH', type: 'Asset', category: 'cash', isActive: true };
const bank = { _id: 'bank', name: 'Meezan', type: 'Asset', category: 'bank', isActive: true };
let mockAccounts = [cash, bank, hand];

// eslint-disable-next-line testing-library/no-node-access
const accountSelect = () => document.querySelector('select[name="account"]');

beforeEach(() => { mockParams = {}; mockPath = '/expenses/add'; mockExisting = null; mockAccounts = [cash, bank, hand]; });

test('a new expense starts with HANDCASH and Cash, can be changed, and returns to HANDCASH after Clear', async () => {
  render(<ExpenseForm />);
  await waitFor(() => expect(accountSelect().value).toBe('hand'));
  expect(screen.getAllByRole('combobox').some((select) => select.value === 'Cash')).toBe(true);
  fireEvent.change(accountSelect(), { target: { value: 'bank' } });
  expect(accountSelect().value).toBe('bank');
  fireEvent.click(screen.getByText(/clear/i, { selector: 'button' }));
  await waitFor(() => expect(accountSelect().value).toBe('hand'));
});

test('without a HANDCASH account the first authorized cash account is used, and nothing else is guessed', async () => {
  mockAccounts = [bank, cash];
  const view = render(<ExpenseForm />);
  await waitFor(() => expect(accountSelect().value).toBe('cash-other'));
  view.unmount();
  mockAccounts = [bank];
  render(<ExpenseForm />);
  await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThan(0));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(accountSelect().value).toBe('');
});

test('a saved expense keeps its own payment account', async () => {
  mockParams = { id: 'e1' };
  mockExisting = { title: 'Rent', category: 'x', creditEntries: [{ account: 'bank', amount: 500, paymentType: 'Online' }] };
  render(<ExpenseForm />);
  await waitFor(() => expect(accountSelect().value).toBe('bank'));
});
