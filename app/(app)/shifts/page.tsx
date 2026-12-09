import Link from "next/link";
import { Suspense } from "react";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Money } from "@/components/ui/money";
import { cashierNames, saleDate } from "@/features/pos/sales-queries";
import { requirePermission } from "@/lib/auth/access";
import { toCentavos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

type Shift = {
  id: string;
  opened_at: string;
  closed_at: string | null;
  status: string;
  variance: number | null;
  cashier: string;
  register: string;
};
const columns: DataColumn<Shift>[] = [
  { key: "open", label: "Opened", render: (row) => saleDate.format(new Date(row.opened_at)) },
  {
    key: "close",
    label: "Closed",
    render: (row) => (row.closed_at ? saleDate.format(new Date(row.closed_at)) : "—"),
  },
  { key: "register", label: "Register", render: (row) => row.register },
  { key: "cashier", label: "Cashier", render: (row) => row.cashier },
  {
    key: "status",
    label: "Status",
    render: (row) => <span className="capitalize">{row.status}</span>,
  },
  {
    key: "variance",
    label: "Variance",
    render: (row) =>
      row.variance === null ? (
        "—"
      ) : (
        <Money amountInCentavos={toCentavos(row.variance)} locale="en-PH" currency="PHP" />
      ),
  },
  {
    key: "report",
    label: "Report",
    render: (row) =>
      row.status === "closed" ? (
        <Link href={`/pos/shift/close?report=${row.id}`} className="text-primary hover:underline">
          View Z-report
        </Link>
      ) : (
        "—"
      ),
  },
];

async function Shifts({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const [, search] = await Promise.all([requirePermission("sale.read"), searchParams]);
  const page = Math.max(1, Math.min(10000, Number.parseInt(search.page ?? "", 10) || 1));
  const client = await createClient();
  const { data, error } = await client
    .from("shifts")
    .select("id, opened_at, closed_at, status, variance, cashier_id, register_id")
    .order("opened_at", { ascending: false })
    .order("id")
    .range((page - 1) * 30, page * 30);
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load shifts.
      </p>
    );
  const shifts = data.slice(0, 30);
  const ids = [...new Set(shifts.map((shift) => shift.register_id))];
  const [staff, registers] = await Promise.all([
    cashierNames(
      client,
      shifts.map((shift) => shift.cashier_id),
    ),
    ids.length ? client.from("registers").select("id, name").in("id", ids) : null,
  ]);
  const names = new Map((registers?.data ?? []).map((register) => [register.id, register.name]));
  return (
    <>
      <div className="rounded-xl border bg-card">
        <DataTable
          columns={columns}
          rows={shifts.map((shift) => ({
            ...shift,
            cashier: staff.get(shift.cashier_id) ?? "—",
            register: names.get(shift.register_id) ?? "—",
          }))}
          getRowKey={(shift) => shift.id}
        />
      </div>
      <nav aria-label="Shift pages" className="flex gap-3 text-sm">
        {page > 1 && (
          <Link className="text-primary hover:underline" href={`/shifts?page=${page - 1}`}>
            Previous
          </Link>
        )}
        {data.length > 30 && (
          <Link className="text-primary hover:underline" href={`/shifts?page=${page + 1}`}>
            Next
          </Link>
        )}
      </nav>
    </>
  );
}

export default function ShiftsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  return (
    <section className="space-y-4">
      <Link href="/sales" className="text-sm text-primary hover:underline">
        Back to sales
      </Link>
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Shift reports</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading shift reports…
          </p>
        }
      >
        <Shifts searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
