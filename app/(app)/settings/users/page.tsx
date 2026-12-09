import { Suspense } from "react";
import { PharmacistLicenseForm } from "@/features/compliance/customer-forms";
import { requirePermission } from "@/lib/auth/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

async function LicenseSettings() {
  const access = await requirePermission("pharmacist.license.manage");
  const client = access.role === "owner" ? await createClient() : createAdminClient();
  const query = client
    .from("profiles")
    .select("id,full_name,is_licensed_pharmacist,prc_license_no")
    .eq("is_active", true)
    .order("full_name");
  if (access.role === "manager") query.eq("branch_id", access.branchId);
  const { data, error } = await query;
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load staff licenses.
      </p>
    );
  return (
    <div className="max-w-3xl space-y-3">
      {data.map((user) => (
        <PharmacistLicenseForm key={user.id} user={user} />
      ))}
    </div>
  );
}

export default function StaffLicensePage() {
  return (
    <section className="space-y-4">
      <h1 className="font-heading text-3xl font-semibold">Pharmacist licensing</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading staff licenses…
          </p>
        }
      >
        <LicenseSettings />
      </Suspense>
    </section>
  );
}
