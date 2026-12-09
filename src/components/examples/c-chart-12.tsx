"use client";

import { Bar, BarChart, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

type InventoryBar = {
  id: string;
  product: string;
  branch: string;
  onHand: number;
  reorderLevel: number;
};

const chartConfig = {
  onHand: { label: "On hand", color: "var(--primary)" },
  reorderLevel: { label: "Reorder level", color: "var(--muted-foreground)" },
} satisfies ChartConfig;

export function ChartVerticalBars({ data }: { data: InventoryBar[] }) {
  const labels = new Map(data.map((item) => [item.id, item]));
  return (
    <ChartContainer config={chartConfig} className="mb-3 h-64 w-full">
      <BarChart accessibilityLayer data={data} layout="vertical" margin={{ right: 12 }}>
        <YAxis
          type="category"
          dataKey="id"
          width={105}
          tickLine={false}
          axisLine={false}
          tickFormatter={(id: string) => {
            const product = labels.get(id)?.product ?? "";
            return product.length > 15 ? `${product.slice(0, 14)}…` : product;
          }}
        />
        <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              indicator="dot"
              labelFormatter={(id) => {
                const item = labels.get(String(id));
                return item ? `${item.product} · ${item.branch}` : "";
              }}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="onHand" fill="var(--color-onHand)" radius={3} isAnimationActive={false} />
        <Bar
          dataKey="reorderLevel"
          fill="var(--color-reorderLevel)"
          radius={3}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  );
}
