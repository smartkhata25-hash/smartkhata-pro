import {
  TRAVEL_DASHBOARD_CARD_FIELDS,
  isValidTravelDashboardSummary,
} from '../utils/travelDashboardContract';
import { travelSummaryCards } from '../components/travel/dashboard/travelDashboardConfig';

const completeSummary = Object.fromEntries(
  TRAVEL_DASHBOARD_CARD_FIELDS.map((field, index) => [field, index])
);

test('every Travel dashboard card has a required API response field', () => {
  expect(travelSummaryCards.map((card) => card.key)).toEqual(TRAVEL_DASHBOARD_CARD_FIELDS);
  expect(isValidTravelDashboardSummary(completeSummary)).toBe(true);
});

test('missing employee integration cannot be cached as a genuine zero summary', () => {
  const missingEmployeeFields = { ...completeSummary };
  delete missingEmployeeFields.employeePayable;
  delete missingEmployeeFields.employeeRecoverable;

  expect(isValidTravelDashboardSummary(missingEmployeeFields)).toBe(false);
  expect(isValidTravelDashboardSummary({
    ...completeSummary,
    employeePayable: 0,
    employeeRecoverable: 0,
  })).toBe(true);
});

test('permission-redacted null values remain distinct from missing response fields', () => {
  expect(isValidTravelDashboardSummary({
    ...completeSummary,
    employeePayable: null,
    employeeRecoverable: null,
  })).toBe(true);
});
