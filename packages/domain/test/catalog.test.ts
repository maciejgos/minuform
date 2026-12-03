import assert from "node:assert/strict";
import test from "node:test";
import { decimalSeparator, hourlyRateDecimal, parseHourlyMinor } from "../src/catalog.ts";

test("hourly rates round-trip at currency precision without rounding minor units", () => {
  for (const [currency, decimal, hourlyMinor] of [
    ["USD", "90071992547409.01", 9007199254740901],
    ["JPY", "120", 120],
    ["KWD", "1.025", 1025],
    ["EUR", "0.00", 0],
  ] as const) {
    assert.equal(parseHourlyMinor(decimal, currency), hourlyMinor);
    assert.equal(hourlyRateDecimal({ currency, hourlyMinor }), decimal);
  }
  assert.equal(parseHourlyMinor("1.234", "USD"), undefined);
  assert.equal(parseHourlyMinor("1.0", "JPY"), undefined);
  assert.equal(parseHourlyMinor("1.00", "XXX"), undefined);
});

test("localized decimal input preserves currency precision and rejects grouped amounts", () => {
  const separator = decimalSeparator("pl-PL");
  assert.equal(parseHourlyMinor("12,5", "PLN", separator), 1250);
  assert.equal(parseHourlyMinor("12.50", "PLN", separator), 1250);
  assert.equal(parseHourlyMinor("90071992547409,01", "PLN", separator), 9007199254740901);
  assert.equal(parseHourlyMinor("1,234", "PLN", separator), undefined);
  assert.equal(parseHourlyMinor("1.234,56", "PLN", separator), undefined);
  assert.equal(parseHourlyMinor("1 234,56", "PLN", separator), undefined);
});
