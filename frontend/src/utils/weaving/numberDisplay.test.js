import {
  formatWeavingCount,
  formatWeavingMoney,
  formatWeavingNumber,
} from './numberDisplay';

test('Weaving numeric display uses separators, at most two decimals and no trailing zeros', () => {
  expect(formatWeavingNumber(1102.311311)).toBe('1,102.31');
  expect(formatWeavingNumber(220.462262)).toBe('220.46');
  expect(formatWeavingNumber(500.000000)).toBe('500');
  expect(formatWeavingNumber(10.500000)).toBe('10.5');
  expect(formatWeavingNumber(-1102.311)).toBe('-1,102.31');
  expect(formatWeavingMoney(1234.5)).toBe('1,234.5');
});

test('Weaving count display remains whole-number formatted', () => {
  expect(formatWeavingCount(1200)).toBe('1,200');
  expect(formatWeavingCount(10.49)).toBe('10');
});
