import Link from "next/link";
import { Suspense } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Money } from "@/components/ui/money";
import {
  cashierNames,
  loadSales,
  saleDate,
  salesFilters,
  salesSearch,
  salesStatuses,
} from "@/features/pos/sales-queries";
import { paymentLabels } from "@/features/pos/terminal-schema";
import { requirePermission } from "@/lib/auth/access";
import { toCentavos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<Record<string, string | string[] | undefined>>;
type Sale = Awaited<ReturnType<typeof loadSales>>["rows"][number];
const field = "h-9 min-w-0 rounded-lg border border-border bg-background px-3 text-sm";
const size = 30;
const columns: DataColumn<Sale>[] = [
  {
    key: "receipt",
    label: "Receipt",
    render: (sale) => (
      <Link href={`/sales/${sale.id}`} className="text-primary hover:underline">
        {sale.receipt_no}
      </Link>
    ),
  },
  { key: "date", label: "Date", render: (sale) => saleDate.format(new Date(sale.completed_at)) },
  { key: "register", label: "Register", render: (sale) => sale.register },
  { key: "cashier", label: "Cashier", render: (sale) => sale.cashier },
  {
    key: "status",
    label: "Status",
    render: (sale) => <span className="capitalize">{sale.status.replaceAll("_", " ")}</span>,
  },
  {
    key: "total",
    label: "Total",
    render: (sale) => (
      <Money amountInCentavos={toCentavos(sale.grand_total)} locale="en-PH" currency="PHP" />
    ),
  },
  {
    key: "payment",
    label: "Payment",
    render: (sale) => sale.methods.map((method) => paymentLabels[method]).join(", "),
  },
];

async function Sales({ searchParams }: { searchParams: Params }) {
  const [access, params] = await Promise.all([requirePermission("sale.read"), searchParams]);
  const filters = salesFilters.parse(params);
  const client = await createClient();
  const [sales, shifts, branches] = await Promise.all([
    loadSales(client, filters, (filters.page - 1) * size, size + 1),
    client.from("shifts").select("cashier_id").order("opened_at", { ascending: false }).limit(1000),
    access.role === "owner" ? client.from("branches").select("id,name").order("name") : null,
  ]);
  const cashiers = await cashierNames(
    client,
    (shifts.data ?? []).map((shift) => shift.cashier_id),
  );
  if (sales.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load sales.
      </p>
    );
  return (
    <>
      <form className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          Receipt number
          <input className={field} name="q" defaultValue={filters.q} maxLength={80} />
        </label>
        <label className="grid gap-1 text-sm">
          From
          <input className={field} type="date" name="from" defaultValue={filters.from} />
        </label>
        <label className="grid gap-1 text-sm">
          To
          <input className={field} type="date" name="to" defaultValue={filters.to} />
        </label>
        {branches?.data?.length ? (
          <label className="grid gap-1 text-sm">
            Branch
            <select className={field} name="branch" defaultValue={filters.branch ?? ""}>
              <option value="">All branches</option>
              {branches.data.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          filters.branch && <input type="hidden" name="branch" value={filters.branch} />
        )}
        <label className="grid gap-1 text-sm">
          Cashier
          <select className={field} name="cashier" defaultValue={filters.cashier ?? ""}>
            <option value="">All cashiers</option>
            {[...cashiers]
              .toSorted((a, b) => a[1].localeCompare(b[1]))
              .map(([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Status
          <select className={field} name="status" defaultValue={filters.status ?? ""}>
            <option value="">All statuses</option>
            {salesStatuses.map((status) => (
              <option key={status} value={status}>
                {status[0].toUpperCase() + status.slice(1).replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="excludeVoids"
            value="1"
            defaultChecked={filters.excludeVoids === "1"}
          />
          Exclude voids
        </label>
        <Button type="submit" size="lg">
          Apply filters
        </Button>
        <Link className={buttonVariants({ variant: "outline", size: "lg" })} href="/sales">
          Clear
        </Link>
      </form>
      <div className="flex flex-wrap gap-2">
        <a
          href={`/sales/export?${salesSearch(filters)}`}
          className={buttonVariants({ variant: "outline" })}
        >
          Export CSV
        </a>
        <Link href="/shifts" className={buttonVariants({ variant: "outline" })}>
          Shift reports
        </Link>
      </div>
      <div className="rounded-xl border bg-card">
        <DataTable
          rows={sales.rows.slice(0, size)}
          columns={columns}
          getRowKey={(row) => row.id}
          emptyMessage="No sales match these filters."
        />
      </div>
      <nav aria-label="Sales pages" className="flex gap-3">
        {filters.page > 1 && (
          <Link
            href={`/sales?${salesSearch(filters, filters.page - 1)}`}
            className={buttonVariants({ variant: "outline" })}
          >
            Previous
          </Link>
        )}
        {sales.rows.length > size && (
          <Link
            href={`/sales?${salesSearch(filters, filters.page + 1)}`}
            className={buttonVariants({ variant: "outline" })}
          >
            Next
          </Link>
        )}
      </nav>
    </>
  );
}

export default function SalesPage({ searchParams }: { searchParams: Params }) {
  return (
    <section className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Sales</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading sales…
          </p>
        }
      >
        <Sales searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
