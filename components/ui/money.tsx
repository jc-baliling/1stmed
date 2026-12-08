export function Money({
  amountInCentavos,
  currency,
  locale,
}: {
  amountInCentavos: number;
  currency: string;
  locale: string;
}) {
  const value = new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    amountInCentavos / 100,
  );
  return <span className="font-heading tabular-nums">{value}</span>;
}
