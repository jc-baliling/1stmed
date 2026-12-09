"use client";

import { Bar, BarChart, Cell, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { formatHour, peso } from "../format";
import type { Overview } from "../schema";

export default function HourBars({ rows, peak }: { rows: Overview["hourly"]; peak?: number }) {
  return (
    <ChartContainer
      config={{ sales: { label: "Sales", color: "var(--color-brand-500)" } }}
      className="h-64 w-full [&_.recharts-cartesian-axis-tick-value]:fill-gray-600 dark:[&_.recharts-cartesian-axis-tick-value]:fill-gray-300"
    >
      <BarChart accessibilityLayer data={rows} margin={{ right: 8 }}>
        <XAxis
          dataKey="hour"
          tickFormatter={formatHour}
          axisLine={false}
          tickLine={false}
          minTickGap={10}
        />
        <YAxis
          width={55}
          tickFormatter={(amount: number) =>
            new Intl.NumberFormat("en-PH", { notation: "compact" }).format(amount)
          }
          axisLine={false}
          tickLine={false}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(hour) => formatHour(Number(hour))}
              formatter={(amount) => peso(Number(amount))}
            />
          }
        />
        <Bar dataKey="sales" radius={[4, 4, 0, 0]} isAnimationActive={false}>
          {rows.map(({ hour }) => (
            <Cell
              key={hour}
              className={
                hour === peak
                  ? "fill-brand-500 dark:fill-brand-400"
                  : "fill-brand-200 dark:fill-brand-700"
              }
            />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
