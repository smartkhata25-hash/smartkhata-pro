// Travel Employees page cards: counted from the employee rows the page already shows for the selected tab (Active or Inactive),
// so each tab reports only its own employees and balances. An inactive employee keeps (and shows) any outstanding balance.
// The company-wide summary used by Payroll and Business Value is a separate, unfiltered server calculation and is not touched.
const cents = (value) => Math.round(Number(value || 0) * 100);

export const summarizeTravelEmployeeRows = (rows) => {
  const list = Array.isArray(rows) ? rows : [];
  let payable = 0;
  let recoverable = 0;

  list.forEach((employee) => {
    payable += cents(employee.payableBalance);
    recoverable += cents(employee.recoverableBalance);
  });

  return {
    employeeCount: list.length,
    totalPayable: payable / 100,
    totalRecoverable: recoverable / 100,
    netPosition: (payable - recoverable) / 100,
  };
};
