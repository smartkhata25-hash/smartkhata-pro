const ONES = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const SCALES = ["", " Thousand", " Million", " Billion", " Trillion"];

// [main singular, main plural, sub-unit singular, sub-unit plural]; every listed currency has 100 sub-units.
const CURRENCY_WORDS = {
  PKR: ["Rupee", "Rupees", "Paisa", "Paisa"],
  SAR: ["Saudi Riyal", "Saudi Riyals", "Halala", "Halalas"],
  AED: ["UAE Dirham", "UAE Dirhams", "Fils", "Fils"],
  USD: ["US Dollar", "US Dollars", "Cent", "Cents"],
};

const belowThousand = (number) => {
  const hundreds = Math.floor(number / 100);
  const rest = number % 100;
  const parts = [];

  if (hundreds) parts.push(`${ONES[hundreds]} Hundred`);
  if (rest && rest < 20) parts.push(ONES[rest]);
  if (rest >= 20) {
    parts.push(TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${ONES[rest % 10]}` : ""));
  }

  return parts.join(" ");
};

const integerToWords = (number) => {
  if (number === 0) return ONES[0];

  const groups = [];
  for (let rest = number, scale = 0; rest > 0; rest = Math.floor(rest / 1000), scale += 1) {
    if (rest % 1000) groups.unshift(belowThousand(rest % 1000) + SCALES[scale]);
  }

  return groups.join(" ");
};

// Returns "" when the amount cannot be written reliably, so callers can omit the line.
const amountInWords = (value, currency = "PKR") => {
  const amount = Number(value);
  const minorUnits = Math.round(Number(Math.abs(amount).toFixed(2)) * 100);

  if (!Number.isSafeInteger(minorUnits)) return "";

  const main = Math.floor(minorUnits / 100);
  const sub = minorUnits % 100;
  const code = String(currency || "PKR").trim().toUpperCase();
  const names = CURRENCY_WORDS[code];
  const sign = amount < 0 && minorUnits > 0 ? "Minus " : "";

  if (!names) {
    return `${sign}${code} ${integerToWords(main)}${sub ? ` and ${sub}/100` : ""} Only`;
  }

  const parts = [];
  if (main || !sub) parts.push(`${integerToWords(main)} ${main === 1 ? names[0] : names[1]}`);
  if (sub) parts.push(`${integerToWords(sub)} ${sub === 1 ? names[2] : names[3]}`);

  return `${sign}${parts.join(" and ")} Only`;
};

module.exports = { amountInWords };
