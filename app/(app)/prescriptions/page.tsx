import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { complianceField, rxStatuses } from "@/features/compliance/schema";
import { requirePermission } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

const filters = z.object({
  tab: z.enum(["queue", "all"]).catch("queue"),
  status: z.enum(rxStatuses).optional().catch(undefined),
  customer: z.uuid().optional().catch(undefined),
  prescriber: z.uuid().optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1),
});
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
type Row = {
  id: string;
  rx_no: string;
  rx_type: string;
  status: string;
  valid_until: string;
  customer: string;
  prescriber: string;
};
type Result = {
  id: string;
  rx_no: string;
  rx_type: string;
  status: string;
  valid_until: string;
  customers: { name: string };
  prescribers: { name: string };
};
const columns: DataColumn<Row>[] = [
  {
    key: "rx",
    label: "Prescription",
    render: (row) => (
      <Link className="text-primary hover:underline" href={`/prescriptions/${row.id}`}>
        {row.rx_no}
      </Link>
    ),
  },
  { key: "customer", label: "Patient", render: (row) => row.customer },
  { key: "prescriber", label: "Prescriber", render: (row) => row.prescriber },
  {
    key: "type",
    label: "Type",
    render: (row) => <span className="capitalize">{row.rx_type}</span>,
  },
  {
    key: "status",
    label: "Status",
    render: (row) => <span className="capitalize">{row.status.replaceAll("_", " ")}</span>,
  },
  { key: "date", label: "Valid until", render: (row) => row.valid_until },
];

async function PrescriptionList({ searchParams }: Props) {
  const [access, params] = await Promise.all([requirePermission("rx.capture"), searchParams]);
  const canRead = hasPermission(access.role, "rx.read");
  const navigation = (
    <nav aria-label="Prescriptions workspace" className="flex flex-wrap gap-2">
      <Link href="/prescriptions/new" className={buttonVariants()}>
        New prescription
      </Link>
      {hasPermission(access.role, "prescriber.manage") && (
        <Link className={buttonVariants({ variant: "outline" })} href="/prescriptions/prescribers">
          Prescribers
        </Link>
      )}
      {hasPermission(access.role, "controlled.register.read") && (
        <Link className={buttonVariants({ variant: "outline" })} href="/prescriptions/register">
          Controlled register
        </Link>
      )}
    </nav>
  );
  if (!canRead) return navigation;
  const filter = filters.parse(params);
  const client = await createClient();
  const offset = (filter.page - 1) * 30;
  const query = client
    .from("prescriptions")
    .select("id,rx_no,rx_type,status,valid_until,customers(name),prescribers(name)");
  if (filter.tab === "queue") query.eq("status", "pending");
  else if (filter.status) query.eq("status", filter.status);
  if (filter.customer) query.eq("customer_id", filter.customer);
  if (filter.prescriber) query.eq("prescriber_id", filter.prescriber);
  if (filter.from) query.gte("rx_date", filter.from);
  if (filter.to) query.lte("rx_date", filter.to);
  const [rows, customers, prescribers] = await Promise.all([
    query
      .order("created_at", { ascending: filter.tab === "queue" })
      .order("id")
      .range(offset, offset + 30),
    client.from("customers").select("id,name").is("deleted_at", null).order("name").limit(500),
    client.from("prescribers").select("id,name").order("name").limit(500),
  ]);
  const data = (rows.data ?? []) as unknown as Result[];
  function pageLink(page: number) {
    const next = new URLSearchParams({ tab: filter.tab, page: String(page) });
    for (const key of ["status", "customer", "prescriber", "from", "to"] as const)
      if (filter[key]) next.set(key, filter[key]);
    return `/prescriptions?${next}`;
  }
  return (
    <>
      {navigation}
      <nav aria-label="Prescription views" className="flex gap-2">
        <Link
          aria-current={filter.tab === "queue" ? "page" : undefined}
          className={buttonVariants({ variant: filter.tab === "queue" ? "secondary" : "ghost" })}
          href="/prescriptions"
        >
          Queue
        </Link>
        <Link
          aria-current={filter.tab === "all" ? "page" : undefined}
          className={buttonVariants({ variant: filter.tab === "all" ? "secondary" : "ghost" })}
          href="/prescriptions?tab=all"
        >
          All
        </Link>
      </nav>
      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="tab" value={filter.tab} />
        {filter.tab === "all" && (
          <label className="grid gap-1 text-sm">
            Status
            <select className={complianceField} name="status" defaultValue={filter.status ?? ""}>
              <option value="">All statuses</option>
              {rxStatuses.map((status) => (
                <option key={status} value={status}>
                  {status.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="grid gap-1 text-sm">
          Patient
          <select className={complianceField} name="customer" defaultValue={filter.customer ?? ""}>
            <option value="">All patients</option>
            {customers.data?.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Prescriber
          <select
            className={complianceField}
            name="prescriber"
            defaultValue={filter.prescriber ?? ""}
          >
            <option value="">All prescribers</option>
            {prescribers.data?.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          From
          <input type="date" className={complianceField} name="from" defaultValue={filter.from} />
        </label>
        <label className="grid gap-1 text-sm">
          To
          <input type="date" className={complianceField} name="to" defaultValue={filter.to} />
        </label>
        <Button type="submit">Apply filters</Button>
      </form>
      {rows.error ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load prescriptions.
        </p>
      ) : (
        <div className="rounded-xl border bg-card">
          <DataTable
            rows={data
              .slice(0, 30)
              .map((row) => ({
                ...row,
                customer: row.customers.name,
                prescriber: row.prescribers.name,
              }))}
            columns={columns}
            getRowKey={(row) => row.id}
            emptyMessage="No prescriptions match these filters."
          />
        </div>
      )}
      <nav aria-label="Prescription pages" className="flex gap-2">
        {filter.page > 1 && (
          <Link className={buttonVariants({ variant: "outline" })} href={pageLink(filter.page - 1)}>
            Previous
          </Link>
        )}
        {data.length > 30 && (
          <Link className={buttonVariants({ variant: "outline" })} href={pageLink(filter.page + 1)}>
            Next
          </Link>
        )}
      </nav>
    </>
  );
}

export default function PrescriptionsPage(props: Props) {
  return (
    <section className="space-y-4">
      <h1 className="font-heading text-3xl font-semibold">Prescriptions</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading prescriptions…
          </p>
        }
      >
        <PrescriptionList {...props} />
      </Suspense>
    </section>
  );
}
