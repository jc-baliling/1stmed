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
import { Button } from "@/components/ui/button";
import { toCentavos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { branchDateWithOffset, defaultBranchTimeZone } from "@/lib/time-zone";
import { ChartVerticalBars } from "@/src/components/examples/c-chart-12";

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

export async function OwnerOverview({
  name,
  requestedBranch,
}: {
  name: string;
  requestedBranch?: string;
}) {
  const client = await createClient();
  await io();
  const now = new Date();
  const day = branchDateWithOffset(now, defaultBranchTimeZone, 0);
  const nextDay = branchDateWithOffset(now, defaultBranchTimeZone, 1);
  const branches = await client.from("branches").select("id, name, is_active").order("name");
  const selectedBranch = branches.data?.find((branch) => branch.id === requestedBranch);
  const branchId = selectedBranch?.id;
  const inventoryHref = (tab: string) =>
    `/inventory?${new URLSearchParams({ tab, ...(branchId && { branch: branchId }) })}`;
  const ordersHref = `/purchasing?${new URLSearchParams({ tab: "orders", ...(branchId && { branch: branchId }) })}`;
  const salesHref = (today: boolean) => {
    const query = new URLSearchParams({
      ...(today && { from: day, to: day, excludeVoids: "1" }),
      ...(branchId && { branch: branchId }),
    });
    return query.size ? `/sales?${query}` : "/sales";
  };
  const salesTodayQuery = client
    .from("sales")
    .select("id", { count: "exact", head: true })
    .neq("status", "voided")
    .gte("completed_at", `${day}T00:00:00+08:00`)
    .lt("completed_at", `${nextDay}T00:00:00+08:00`);
  const lowStockQuery = client
    .from("v_low_stock")
    .select("product_id,branch_id,brand_name,sku,on_hand,reorder_level", { count: "exact" })
    .order("on_hand")
    .order("brand_name")
    .order("branch_id")
    .order("product_id")
    .limit(5);
  const expiryQuery = client
    .from("v_expiry_board")
    .select("batch_id,branch_id,brand_name,batch_no,quantity,expiry_date,days_to_expiry", {
      count: "exact",
    })
    .eq("bucket", "d30")
    .order("days_to_expiry")
    .order("batch_id")
    .limit(5);
  const ordersQuery = client
    .from("purchase_orders")
    .select("id", { count: "exact", head: true })
    .in("status", ["sent", "partial"]);
  const recentSalesQuery = client
    .from("sales")
    .select("id, receipt_no, branch_id, completed_at, grand_total, status")
    .order("completed_at", { ascending: false })
    .order("id")
    .limit(6);
  if (branchId) {
    salesTodayQuery.eq("branch_id", branchId);
    lowStockQuery.eq("branch_id", branchId);
    expiryQuery.eq("branch_id", branchId);
    ordersQuery.eq("branch_id", branchId);
    recentSalesQuery.eq("branch_id", branchId);
  }
  const [salesToday, lowStock, expiry, orders, recentSales] = await Promise.all([
    salesTodayQuery,
    lowStockQuery,
    expiryQuery,
    ordersQuery,
    recentSalesQuery,
  ]);
  const branchNames = new Map(branches.data?.map((branch) => [branch.id, branch.name]));
  const metrics = [
    {
      label: "Transactions today",
      result: salesToday,
      description: "Receipts excluding voids",
      href: salesHref(true),
      icon: Receipt,
    },
    {
      label: "Low stock",
      result: lowStock,
      description: branchId
        ? "Products at or below reorder level"
        : "Product and branch combinations at or below reorder level",
      href: inventoryHref("low-stock"),
      icon: Boxes,
    },
    {
      label: "Expiring soon",
      result: expiry,
      description: "In-stock batches due within 30 days",
      href: inventoryHref("expiry"),
      icon: CalendarClock,
    },
    {
      label: "Awaiting stock",
      result: orders,
      description: "Sent or partly received orders",
      href: ordersHref,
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
            Welcome, {name}. Showing statistics for {selectedBranch?.name ?? "all branches"}.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          <time dateTime={day}>{dateFormat.format(now)}</time> · Philippine time
        </p>
      </header>

      {branches.data && branches.data.length > 1 && (
        <form action="/dashboard" className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm font-medium">
            Branch
            <select
              name="branch"
              defaultValue={branchId ?? ""}
              className="h-9 min-w-40 rounded-lg border border-border bg-background px-3 text-sm"
            >
              <option value="">All branches</option>
              {branches.data.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                  {branch.is_active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline">
            Apply
          </Button>
        </form>
      )}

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

      <section aria-label="Inventory attention" className="grid items-start gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Inventory levels</h2>
            </CardTitle>
            <CardDescription>Lowest stock at or below reorder level</CardDescription>
            <CardAction>
              <Link href={inventoryHref("overview")} className={linkClass}>
                All inventory <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
            </CardAction>
          </CardHeader>
          <CardContent>
            {lowStock.error ? (
              <p role="alert">Could not load inventory levels.</p>
            ) : lowStock.data.length ? (
              <>
                <ChartVerticalBars
                  data={lowStock.data.map((item) => ({
                    id: `${item.branch_id}:${item.product_id}`,
                    product: item.brand_name,
                    branch: branchNames.get(item.branch_id) ?? "Branch unavailable",
                    onHand: Number(item.on_hand),
                    reorderLevel: Number(item.reorder_level),
                  }))}
                />
                <ul className="divide-y border-t">
                  {lowStock.data.map((item) => (
                    <li
                      key={`${item.branch_id}:${item.product_id}`}
                      className="flex items-start justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/inventory?${new URLSearchParams({ tab: "low-stock", branch: item.branch_id, product: item.sku })}`}
                          className={linkClass}
                        >
                          {item.brand_name}
                        </Link>
                        <p className="break-words text-xs text-muted-foreground">
                          {branchNames.get(item.branch_id) ?? "Branch unavailable"} · {item.sku}
                        </p>
                      </div>
                      <div className="shrink-0 text-end tabular-nums">
                        <p
                          className={
                            item.on_hand === 0 ? "font-medium text-destructive" : "font-medium"
                          }
                        >
                          {item.on_hand === 0
                            ? "Out of stock"
                            : `${countFormat.format(item.on_hand)} on hand`}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Reorder at {countFormat.format(item.reorder_level)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="py-3 text-muted-foreground">
                No products at or below their reorder level.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Products nearing expiry</h2>
            </CardTitle>
            <CardDescription>In-stock batches expiring in the next 30 days</CardDescription>
            <CardAction>
              <Link href={inventoryHref("expiry")} className={linkClass}>
                Expiry board <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
            </CardAction>
          </CardHeader>
          <CardContent>
            {expiry.error ? (
              <p role="alert">Could not load expiring batches.</p>
            ) : expiry.data.length ? (
              <ul className="divide-y">
                {expiry.data.map((item) => (
                  <li key={item.batch_id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Link
                        href={`/inventory?${new URLSearchParams({ tab: "batches", branch: item.branch_id, batch: item.batch_id })}`}
                        className={linkClass}
                      >
                        {item.brand_name}
                      </Link>
                      <p className="break-words text-xs text-muted-foreground">
                        {branchNames.get(item.branch_id) ?? "Branch unavailable"} · Batch{" "}
                        {item.batch_no}
                      </p>
                    </div>
                    <div className="shrink-0 text-end tabular-nums">
                      <p className="font-medium">
                        {item.days_to_expiry === 0 ? (
                          "Expires today"
                        ) : (
                          <time dateTime={item.expiry_date}>
                            {dateFormat.format(new Date(`${item.expiry_date}T00:00:00+08:00`))}
                          </time>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {countFormat.format(item.quantity)} on hand
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-3 text-muted-foreground">
                No in-stock batches expire in the next 30 days.
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Recent sales</h2>
            </CardTitle>
            <CardDescription>
              Latest receipts for {selectedBranch?.name ?? "all branches"}
            </CardDescription>
            <CardAction>
              <Link href={salesHref(false)} className={linkClass}>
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
