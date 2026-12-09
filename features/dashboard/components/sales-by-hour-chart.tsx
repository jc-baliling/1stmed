"use client";

import dynamic from "next/dynamic";
import type { Overview } from "../schema";
import { formatHour, peso } from "../format";

const HourBars = dynamic(() => import("./hour-bars"), {
  ssr: false,
  loading: () => (
    <div
      aria-hidden="true"
      className="h-64 animate-pulse rounded-md bg-gray-100 dark:bg-gray-800"
    />
  ),
});

export function SalesByHourChart({ rows }: { rows: Overview["hourly"] }) {
  const peak = rows.reduce<(typeof rows)[number] | undefined>(
    (best, row) => (!best || row.sales > best.sales ? row : best),
    undefined,
  );
  return (
    <>
      <div
        role="img"
        aria-label={
          peak
            ? `Sales by Manila hour. Peak ${formatHour(peak.hour)} at ${peso(peak.sales)}.`
            : "No hourly sales."
        }
      >
        <HourBars rows={rows} peak={peak?.hour} />
      </div>
      <table className="sr-only">
        <caption>Sales by Manila hour</caption>
        <thead>
          <tr>
            <th scope="col">Hour</th>
            <th scope="col">Sales</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ hour, sales }) => (
            <tr key={hour}>
              <th scope="row">{formatHour(hour)}</th>
              <td>{peso(sales)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
