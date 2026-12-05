import { currencyPlaces } from "@minuform/domain/catalog";

export function formatMinorUnits(amount: bigint, currency: string) {
  const places = currencyPlaces(currency) ?? 2;
  const scale = 10n ** BigInt(places);
  const fraction = (amount % scale).toString().padStart(places, "0");
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency, currencyDisplay: "code" });
  const digits = new Intl.NumberFormat(undefined, { useGrouping: false });
  return format.formatToParts(amount / scale).map(part => part.type === "fraction"
    ? Array.from(fraction, digit => digits.format(Number(digit))).join("")
    : part.value).join("");
}
