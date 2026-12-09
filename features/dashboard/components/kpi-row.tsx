import { Banknote, ChartNoAxesCombined, Receipt, ShoppingBasket } from "lucide-react";
import { StatCard } from "@/src/components/stat-card";
import { countFormat, formatDelta, percent, peso } from "../format";
import type { Overview } from "../schema";

export function KpiRow({ kpis }: { kpis?: Overview["kpis"] }) {
  const cards = [
    {
      label: "Sales",
      number: kpis?.sales,
      previous: kpis?.sales_prev,
      format: peso,
      Icon: Banknote,
    },
    {
      label: "Transactions",
      number: kpis?.transactions,
      previous: kpis?.transactions_prev,
      format: (n: number) => countFormat.format(n),
      Icon: Receipt,
    },
    {
      label: "Average basket",
      number: kpis?.avg_basket,
      previous: kpis?.avg_basket_prev,
      format: peso,
      Icon: ShoppingBasket,
    },
    {
      label: "Gross margin",
      number: kpis?.gross_margin_pct,
      previous: kpis?.gross_margin_pct_prev,
      format: percent,
      Icon: ChartNoAxesCombined,
    },
  ];
  return (
    <section
      aria-label="Key performance indicators"
      className={`grid gap-4 lg:grid-cols-2 ${kpis && kpis.gross_margin_pct === undefined ? "xl:grid-cols-3" : "xl:grid-cols-4"}`}
    >
      {cards
        .filter((card) => !kpis || card.number !== undefined)
        .map(({ label, number, previous, format, Icon }) => (
          <StatCard
            key={label}
            label={label}
            loading={!kpis}
            value={number === undefined ? undefined : format(number)}
            {...(number !== undefined && previous !== undefined
              ? formatDelta(number, previous, label === "Gross margin")
              : undefined)}
            hint="vs previous period"
            icon={<Icon aria-hidden="true" className="size-4" />}
          />
        ))}
    </section>
  );
}
