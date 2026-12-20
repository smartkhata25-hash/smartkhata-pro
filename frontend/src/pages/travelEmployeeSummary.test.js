import { summarizeTravelEmployeeRows } from './travelEmployeeSummary';

test('each tab counts only its own employees and balances, including an inactive employee with an outstanding balance', () => {
  const active = [{ payableBalance: 1000.1, recoverableBalance: 0 }, { payableBalance: 0, recoverableBalance: 250.2 }];
  const inactive = [{ payableBalance: 4500, recoverableBalance: 0 }];
  expect(summarizeTravelEmployeeRows(active)).toEqual({ employeeCount: 2, totalPayable: 1000.1, totalRecoverable: 250.2, netPosition: 749.9 });
  expect(summarizeTravelEmployeeRows(inactive)).toEqual({ employeeCount: 1, totalPayable: 4500, totalRecoverable: 0, netPosition: 4500 });
});

test('zero employees show zero everywhere', () => {
  const zero = { employeeCount: 0, totalPayable: 0, totalRecoverable: 0, netPosition: 0 };
  expect(summarizeTravelEmployeeRows([])).toEqual(zero);
  expect(summarizeTravelEmployeeRows(undefined)).toEqual(zero);
});
