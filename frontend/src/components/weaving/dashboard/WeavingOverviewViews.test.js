import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import WeavingDashboardPage from '../../../pages/weaving/WeavingDashboardPage';
import WeavingRightPanel from '../layout/WeavingRightPanel';
import { useWeavingOverview } from './WeavingOverviewProvider';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }), { virtual: true });
jest.mock('./WeavingOverviewProvider', () => ({ useWeavingOverview: jest.fn() }));
jest.mock('../../../utils/permissionHelper', () => ({ hasPermission: () => true, hasAnyPermission: () => true }));
jest.mock('../profit/WeavingProfitSummaryModal', () => () => null);

test('renders finance and stock card values and retains Employee Finance navigation', () => {
  useWeavingOverview.mockReturnValue({
    data: { employee: { totalRecoverable: 2350, salaryDue: 4150 }, yarn: { totals: { totalKg: 45.359237 } } },
  });
  render(<WeavingDashboardPage />);
  const finance = screen.getByRole('button', { name: /employee finance.*2,350/i });
  expect(screen.getByRole('button', { name: /4,150/ })).toBeTruthy();
  expect(screen.getByText('100 LBS')).toBeTruthy();
  expect(screen.getByText('45.36 KG')).toBeTruthy();
  fireEvent.click(finance);
  expect(mockNavigate).toHaveBeenCalledWith('/weaving/employee-finance', expect.any(Object));
});

test('expands the bank list, opens the exact Weaving account and exposes shared refresh', () => {
  const refresh = jest.fn();
  useWeavingOverview.mockReturnValue({
    data: {
      accounts: Array.from({ length: 5 }, (_, i) => ({ _id: `bank-${i}`, name: `Fixture Bank ${i + 1}`, category: 'bank', balance: i * 200 })),
      sizing: [{ balanceKg: 45.359237 }],
      fabric: { totals: { meter: 500, than: 21, kg: 17, lbs: 37.47, hasRecordedKg: true } },
    },
    loading: false,
    refresh,
  });
  render(<WeavingRightPanel />);
  expect(screen.queryByText('Fixture Bank 5')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show All' }));
  fireEvent.click(screen.getByRole('button', { name: /Fixture Bank 5/ }));
  expect(mockNavigate).toHaveBeenCalledWith('/weaving/accounts/bank?moduleScope=weaving&accountId=bank-4', expect.any(Object));
  fireEvent.click(screen.getByRole('button', { name: 'Show Less' }));
  expect(screen.queryByText('Fixture Bank 5')).toBeNull();
  expect(screen.getByText('100 LBS')).toBeTruthy();
  expect(screen.getByText('21 Than · 17 KG')).toBeTruthy();
  expect(screen.queryByText(/37.47 LBS/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(refresh).toHaveBeenCalledTimes(1);
});
