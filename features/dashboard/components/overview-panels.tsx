import Link from "next/link";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { countFormat, percent, peso } from "../format";
import type { Overview } from "../schema";
import { SalesByHourChart } from "./sales-by-hour-chart";

const link =
  "inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300";
const dateTime = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});
const paymentNames = {
  cash: "Cash",
  card: "Card",
  gcash: "GCash",
  maya: "Maya",
  bank_transfer: "Bank transfer",
};

export function OverviewPanels({
  overview,
  branch,
}: {
  overview: Overview;
  branch: string | null;
}) {
  const { payment_mix, attention, top_products, recent_sales, hourly, kpis } = overview;
  const branchQuery = branch ? `&branch=${branch}` : "";
  const tasks = [
    {
      label: "Low stock items",
      value: attention.low_stock,
      href: `/inventory?tab=low-stock${branchQuery}`,
    },
    {
      label: "Batches expiring within 90 days",
      value: attention.expiring_90.batches,
      href: `/inventory?tab=expiry${branchQuery}`,
      detail:
        attention.expiring_90.cost_value === undefined
          ? undefined
          : `${peso(attention.expiring_90.cost_value)} at cost`,
    },
    {
      label: "Prescriptions awaiting verification",
      value: attention.rx_pending.count,
      href: branch ? `/prescriptions?branch=${branch}` : "/prescriptions",
      detail: attention.rx_pending.count
        ? `Oldest: ${countFormat.format(attention.rx_pending.oldest_minutes)} min`
        : undefined,
    },
    { label: "Open shifts", value: attention.open_shifts, href: "/shifts" },
  ];
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>Sales by hour</h2>
            </CardTitle>
            <CardDescription>Philippine time</CardDescription>
          </CardHeader>
          <CardContent>
            {kpis.transactions ? (
              <SalesByHourChart rows={hourly} />
            ) : (
              <p className="py-8 text-sm text-muted-foreground">No sales in this period.</p>
            )}
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>Payment methods</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {payment_mix.length ? (
              <ul className="space-y-4">
                {payment_mix.map((payment) => (
                  <li key={payment.method} className="space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>{paymentNames[payment.method]}</span>
                      <span className="tabular-nums">
                        {peso(payment.amount)} · {percent(payment.pct)}
                      </span>
                    </div>
                    <progress
                      aria-label={paymentNames[payment.method]}
                      value={payment.pct}
                      max={100}
                      className="h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-gray-100 dark:[&::-webkit-progress-bar]:bg-gray-800 [&::-webkit-progress-value]:bg-brand-500 [&::-moz-progress-bar]:bg-brand-500 dark:[&::-webkit-progress-value]:bg-brand-400 dark:[&::-moz-progress-bar]:bg-brand-400"
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-3 text-sm text-muted-foreground">No payments in this period.</p>
            )}
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>Needs attention</h2>
            </CardTitle>
            <CardDescription>Current status</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {tasks.map((task) => (
                <li key={task.label}>
                  <Link
                    href={task.href}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2 hover:underline"
                  >
                    <span>
                      {task.label}
                      {task.detail && (
                        <small className="block text-muted-foreground">{task.detail}</small>
                      )}
                    </span>
                    <span className="rounded-full bg-warning-50 px-2 py-1 text-xs font-medium text-warning-700 dark:bg-warning-500/15 dark:text-warning-300">
                      {countFormat.format(task.value)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>Top sellers</h2>
            </CardTitle>
            <CardDescription>Top five by units sold</CardDescription>
          </CardHeader>
          <CardContent>
            {top_products.length ? (
              <table className="w-full text-sm">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 text-start font-medium">
                      Product
                    </th>
                    <th scope="col" className="px-2 text-end font-medium">
                      Units
                    </th>
                    <th scope="col" className="text-end font-medium">
                      Revenue
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {top_products.map((product) => (
                    <tr key={product.product_id}>
                      <td className="py-3">{product.name}</td>
                      <td className="px-2 text-end tabular-nums">
                        {countFormat.format(product.units)}
                      </td>
                      <td className="text-end tabular-nums">{peso(product.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="py-3 text-sm text-muted-foreground">No products sold in this period.</p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>
            <h2>Recent sales</h2>
          </CardTitle>
          <CardAction>
            <Link className={link} href={branch ? `/sales?branch=${branch}` : "/sales"}>
              All sales
            </Link>
          </CardAction>
        </CardHeader>
        <DataTable
          rows={recent_sales}
          getRowKey={(row) => row.id}
          emptyMessage="No sales in this period."
          columns={[
            {
              key: "receipt",
              label: "Receipt",
              render: (row) => (
                <Link href={`/sales/${row.id}`} className={link}>
                  {row.receipt_no}
                </Link>
              ),
            },
            {
              key: "date",
              label: "Date",
              render: (row) => dateTime.format(new Date(row.completed_at)),
            },
            { key: "cashier", label: "Cashier", render: (row) => row.cashier ?? "—" },
            { key: "items", label: "Items", render: (row) => countFormat.format(row.items) },
            { key: "total", label: "Total", render: (row) => peso(row.total) },
            {
              key: "status",
              label: "Status",
              render: (row) => (
                <span className="capitalize">{row.status.replaceAll("_", " ")}</span>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
