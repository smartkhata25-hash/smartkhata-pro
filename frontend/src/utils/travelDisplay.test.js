import {
  formatTravelCurrencyAmount,
  formatTravelPaymentAccount,
} from './travelDisplay';

describe('Travel display formatting', () => {
  test('omits redundant Pakistani rupee labels but preserves foreign currencies', () => {
    expect(formatTravelCurrencyAmount(70000, 'PKR')).toBe('70,000');
    expect(formatTravelCurrencyAmount(-1500, 'Rs.')).toBe('-1,500');
    expect(formatTravelCurrencyAmount(250, 'SAR')).toBe('SAR 250');
    expect(formatTravelCurrencyAmount(12.5, 'USD')).toBe('USD 12.50');
  });

  test('shows an account name once and only a genuine identifier last four', () => {
    expect(formatTravelPaymentAccount({ name: 'MEEZAN BANK', code: '001234567191' })).toBe(
      'MEEZAN BANK • 7191'
    );
    expect(formatTravelPaymentAccount({ name: 'HANDCASH', code: 'HANDCASH' })).toBe('HANDCASH');
    expect(formatTravelPaymentAccount({ name: 'EASYPAISA', code: 'EASYPAISA' })).toBe('EASYPAISA');
    expect(formatTravelPaymentAccount({ name: 'Alfalah Bank', iban: 'PK00ALFA0000000011' })).toBe(
      'Alfalah Bank • 0011'
    );
  });
});
