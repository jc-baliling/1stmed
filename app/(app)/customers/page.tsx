import Link from "next/link";
import { Suspense } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { findCustomers } from "@/features/compliance/customer-actions";
import { CustomerForm } from "@/features/compliance/customer-forms";
import { complianceField, type CustomerChoice } from "@/features/compliance/schema";
import { requirePermission } from "@/lib/auth/access";

const columns: DataColumn<CustomerChoice>[] = [
  {
    key: "name",
    label: "Customer",
    render: (customer) => (
      <Link className="text-primary hover:underline" href={`/customers/${customer.id}`}>
        {customer.name}
      </Link>
    ),
  },
  { key: "phone", label: "Phone", render: (customer) => customer.phone ?? "—" },
  { key: "birthdate", label: "Birthdate", render: (customer) => customer.birthdate ?? "—" },
  {
    key: "allergies",
    label: "Allergies",
    render: (customer) =>
      customer.has_allergies && (
        <span className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">
          On record
        </span>
      ),
  },
];
type Props = { searchParams: Promise<{ q?: string; create?: string }> };

async function Customers({ searchParams }: Props) {
  const [, search] = await Promise.all([requirePermission("customer.read"), searchParams]);
  const query = typeof search.q === "string" ? search.q.slice(0, 120) : "";
  const customers = await findCustomers(query);
  return (
    <>
      <form className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Search name or phone
          <input
            className={complianceField}
            name="q"
            type="search"
            maxLength={120}
            defaultValue={query}
          />
        </label>
        <Button type="submit">Search</Button>
        <Link className={buttonVariants({ variant: "outline" })} href="/customers?create=1">
          New customer
        </Link>
      </form>
      {search.create === "1" && (
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">New customer</h2>
          <CustomerForm />
        </section>
      )}
      {customers.ok ? (
        <div className="rounded-xl border bg-card">
          <DataTable
            rows={customers.data}
            columns={columns}
            getRowKey={(customer) => customer.id}
            emptyMessage="No matching customers."
          />
        </div>
      ) : (
        <p role="alert" className="text-sm text-destructive">
          {customers.message}
        </p>
      )}
    </>
  );
}

export default function CustomersPage(props: Props) {
  return (
    <section className="space-y-4">
      <h1 className="font-heading text-3xl font-semibold">Customers</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading customers…
          </p>
        }
      >
        <Customers {...props} />
      </Suspense>
    </section>
  );
}
