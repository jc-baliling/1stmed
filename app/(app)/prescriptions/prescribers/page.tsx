import Link from "next/link";
import { Suspense } from "react";
import { PrescriberForm } from "@/features/compliance/prescription-forms";
import { requirePermission } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

async function Prescribers() {
  await requirePermission("prescriber.manage");
  const client = await createClient();
  const { data, error } = await client
    .from("prescribers")
    .select("id,name,prc_license_no,s2_license_no,ptr_no,clinic,phone,is_active")
    .order("name");
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load prescribers.
      </p>
    );
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">New prescriber</h2>
        <PrescriberForm />
      </section>
      {data.map((item) => (
        <details className="rounded-xl border bg-card p-4" key={item.id}>
          <summary className="cursor-pointer font-medium">
            {item.name} · {item.prc_license_no}
            {!item.is_active && " · Inactive"}
          </summary>
          <div className="mt-3">
            <PrescriberForm prescriber={item} />
          </div>
        </details>
      ))}
    </div>
  );
}
export default function PrescribersPage() {
  return (
    <section className="space-y-4">
      <Link href="/prescriptions" className="text-sm text-primary hover:underline">
        Back to prescriptions
      </Link>
      <h1 className="font-heading text-3xl font-semibold">Prescribers</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading prescribers…
          </p>
        }
      >
        <Prescribers />
      </Suspense>
    </section>
  );
}
