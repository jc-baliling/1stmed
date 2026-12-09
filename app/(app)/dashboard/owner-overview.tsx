import Link from "next/link";
import { io } from "next/cache";
import {
  ArrowUpRight,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  Receipt,
} from "lucide-react";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { toCentavos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { branchDateWithOffset, defaultBranchTimeZone } from "@/lib/time-zone";

const countFormat = new Intl.NumberFormat("en-PH");
const dateFormat = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeZone: defaultBranchTimeZone,
});
const timeFormat = new Intl.DateTimeFormat("en-PH", {
  timeStyle: "short",
  timeZone: defaultBranchTimeZone,
});
const linkClass =
  "inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline";

export async function OwnerOverview({ name }: { name: string }) {
  const client = await createClient();
  await io();
  const now = new Date();
  const day = branchDateWithOffset(now, defaultBranchTimeZone, 0);
  const nextDay = branchDateWithOffset(now, defaultBranchTimeZone, 1);
  const [salesToday, lowStock, expiry, orders, branches, recentSales] = await Promise.all([
    client
      .from("sales")
      .select("id", { count: "exact", head: true })
      .neq("status", "voided")
      .gte("completed_at", `${day}T00:00:00+08:00`)
      .lt("completed_at", `${nextDay}T00:00:00+08:00`),
    client.from("v_low_stock").select("product_id", { count: "exact", head: true }),
    client
      .from("v_expiry_board")
      .select("batch_id", { count: "exact", head: true })
      .eq("bucket", "d30"),
    client
      .from("purchase_orders")
      .select("id", { count: "exact", head: true })
      .in("status", ["sent", "partial"]),
    client.from("branches").select("id, name, is_active").order("name"),
    client
      .from("sales")
      .select("id, receipt_no, branch_id, completed_at, grand_total, status")
      .order("completed_at", { ascending: false })
      .order("id")
      .limit(6),
  ]);
  const branchNames = new Map(branches.data?.map((branch) => [branch.id, branch.name]));
  const metrics = [
    {
      label: "Sales today",
      result: salesToday,
      description: "Receipts excluding voids",
      href: "/sales",
      icon: Receipt,
    },
    {
      label: "Low stock",
      result: lowStock,
      description: "Product and branch combinations",
      href: "/inventory?tab=low-stock",
      icon: Boxes,
    },
    {
      label: "Expiring soon",
      result: expiry,
      description: "In-stock batches due within 30 days",
      href: "/inventory?tab=expiry",
      icon: CalendarClock,
    },
    {
      label: "Awaiting stock",
      result: orders,
      description: "Sent or partly received orders",
      href: "/purchasing?tab=orders",
      icon: ClipboardList,
    },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Owner overview
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Welcome, {name}. Here’s what’s happening across your branches.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          <time dateTime={day}>{dateFormat.format(now)}</time> · Philippine time
        </p>
      </header>

      <section
        aria-label="Workspace statistics"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {metrics.map(({ label, result, description, href, icon: Icon }) => (
          <Card key={label}>
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">{label}</CardTitle>
              <CardAction className="rounded-lg bg-primary/10 p-2 text-primary">
                <Icon aria-hidden="true" className="size-4" />
              </CardAction>
              <p className="font-heading text-3xl font-semibold tabular-nums">
                {result.error || result.count === null ? (
                  <span className="text-base">Unavailable</span>
                ) : (
                  countFormat.format(result.count)
                )}
              </p>
            </CardHeader>
            <CardContent className="mt-auto flex flex-wrap items-center justify-between gap-2">
              <CardDescription>{description}</CardDescription>
              <Link href={href} className={linkClass} aria-label={`View ${label.toLowerCase()}`}>
                View <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
            </CardContent>
          </Card>
        ))}
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Recent sales</h2>
            </CardTitle>
            <CardDescription>Latest receipts across branches</CardDescription>
            <CardAction>
              <Link href="/sales" className={linkClass}>
                All sales <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
            </CardAction>
          </CardHeader>
          <CardContent>
            {recentSales.error ? (
              <p role="alert">Could not load recent sales.</p>
            ) : recentSales.data.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b text-muted-foreground">
                    <tr>
                      {["Receipt", "Branch", "Time", "Status", "Total"].map((label) => (
                        <th
                          key={label}
                          scope="col"
                          className={
                            label === "Total"
                              ? "py-2 text-end font-medium"
                              : "py-2 pe-4 text-start font-medium"
                          }
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {recentSales.data.map((sale) => {
                      const completedAt = new Date(sale.completed_at);
                      return (
                        <tr key={sale.id}>
                          <td className="whitespace-nowrap py-3 pe-4">
                            <Link href={`/sales/${sale.id}`} className={linkClass}>
                              {sale.receipt_no}
                            </Link>
                          </td>
                          <td className="py-3 pe-4">{branchNames.get(sale.branch_id) ?? "—"}</td>
                          <td className="whitespace-nowrap py-3 pe-4">
                            <time dateTime={sale.completed_at}>
                              {branchDateWithOffset(completedAt, defaultBranchTimeZone, 0) === day
                                ? timeFormat.format(completedAt)
                                : dateFormat.format(completedAt)}
                            </time>
                          </td>
                          <td className="py-3 pe-4 capitalize">
                            {sale.status.replaceAll("_", " ")}
                          </td>
                          <td className="whitespace-nowrap py-3 text-end">
                            <Money
                              amountInCentavos={toCentavos(sale.grand_total)}
                              locale="en-PH"
                              currency="PHP"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-3 text-muted-foreground">No sales recorded yet.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Branches</h2>
            </CardTitle>
            {!branches.error && (
              <CardDescription>
                {countFormat.format(branches.data.filter((branch) => branch.is_active).length)}{" "}
                active
              </CardDescription>
            )}
            <CardAction>
              <Link href="/branches" className={linkClass}>
                Manage <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
            </CardAction>
          </CardHeader>
          <CardContent>
            {branches.error ? (
              <p role="alert">Could not load branches.</p>
            ) : branches.data.length ? (
              <ul className="divide-y">
                {branches.data.map((branch) => (
                  <li key={branch.id} className="flex items-center gap-2 py-3">
                    <Building2
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 break-words">{branch.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {branch.is_active ? "Active" : "Inactive"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-3 text-muted-foreground">No branches yet.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
