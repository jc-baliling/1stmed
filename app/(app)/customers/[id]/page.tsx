import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import {
  AllergyForm,
  CustomerForm,
  SensitiveCustomerForm,
  type AllergyRow,
} from "@/features/compliance/customer-forms";
import { customerFields } from "@/features/compliance/schema";
import { requirePermission } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> };

async function Customer({ params, searchParams }: Props) {
  const [{ id }, search, access] = await Promise.all([
    params,
    searchParams,
    requirePermission("customer.read"),
  ]);
  if (!z.uuid().safeParse(id).success) notFound();
  const client = await createClient();
  const { data: customer, error } = await client
    .from("customers")
    .select(customerFields)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load the customer.
      </p>
    );
  if (!customer) notFound();
  const canManage = hasPermission(access.role, "customer.manage");
  if (!canManage)
    return (
      <>
        <h1 className="font-heading text-3xl font-semibold">{customer.name}</h1>
        <p className="text-sm text-muted-foreground">{customer.phone || "No phone number"}</p>
      </>
    );
  const tab = search.tab === "allergies" || search.tab === "sensitive" ? search.tab : "details";
  const [ingredientQuery, allergyQuery] =
    tab === "allergies"
      ? await Promise.all([
          client.from("active_ingredients").select("id,name").order("name"),
          client
            .from("customer_allergies")
            .select("id,severity,reaction,active_ingredients(name)")
            .eq("customer_id", id)
            .order("created_at"),
        ])
      : [null, null];
  return (
    <>
      <h1 className="font-heading text-3xl font-semibold">{customer.name}</h1>
      <nav aria-label="Customer sections" className="flex gap-3 border-b pb-2 text-sm">
        {["details", "allergies", "sensitive"].map((item) => (
          <Link
            key={item}
            aria-current={tab === item ? "page" : undefined}
            className={`capitalize ${tab === item ? "font-semibold text-primary" : "text-muted-foreground"}`}
            href={`/customers/${id}?tab=${item}`}
          >
            {item}
          </Link>
        ))}
      </nav>
      <div className="max-w-3xl rounded-xl border bg-card p-4">
        {tab === "details" && <CustomerForm customer={customer} />}
        {tab === "sensitive" && <SensitiveCustomerForm customer={id} />}
        {tab === "allergies" &&
          (ingredientQuery?.error || allergyQuery?.error ? (
            <p role="alert" className="text-sm text-destructive">
              Could not load allergies.
            </p>
          ) : (
            <AllergyForm
              customer={id}
              ingredients={ingredientQuery?.data ?? []}
              rows={(allergyQuery?.data ?? []) as unknown as AllergyRow[]}
            />
          ))}
      </div>
    </>
  );
}

export default function CustomerPage(props: Props) {
  return (
    <section className="space-y-4">
      <Link href="/customers" className="text-sm text-primary hover:underline">
        Back to customers
      </Link>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading customer…
          </p>
        }
      >
        <Customer {...props} />
      </Suspense>
    </section>
  );
}
