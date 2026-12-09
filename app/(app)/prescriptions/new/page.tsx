import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { Button } from "@/components/ui/button";
import { PrescriptionCaptureForm } from "@/features/compliance/prescription-forms";
import { complianceField } from "@/features/compliance/schema";
import { getInventoryContext } from "@/features/inventory/queries";
import { requirePermission } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { branchDateWithOffset } from "@/lib/time-zone";

type Props = { searchParams: Promise<{ branch?: string }> };
async function Capture({ searchParams }: Props) {
  const [search, access] = await Promise.all([searchParams, requirePermission("rx.capture")]);
  const { supabase, branches, branch, error } = await getInventoryContext(access, search.branch);
  if (error || !branch)
    return (
      <p role="alert" className="text-sm text-destructive">
        No active branch is available.
      </p>
    );
  const { data: prescribers, error: prescriberError } = await supabase
    .from("prescribers")
    .select("id,name")
    .eq("is_active", true)
    .order("name");
  if (prescriberError)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load prescribers.
      </p>
    );
  await io();
  return (
    <>
      {access.role === "owner" && (
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">
            Branch
            <select className={complianceField} name="branch" defaultValue={branch.id}>
              {branches.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline">
            Change branch
          </Button>
        </form>
      )}
      <div className="max-w-3xl rounded-xl border bg-card p-4">
        <PrescriptionCaptureForm
          branch={branch.id}
          prescribers={prescribers}
          canManagePrescribers={hasPermission(access.role, "prescriber.manage")}
          canRead={hasPermission(access.role, "rx.read")}
          today={branchDateWithOffset(new Date(), branch.timezone, 0)}
          key={branch.id}
        />
      </div>
    </>
  );
}
export default function CapturePage(props: Props) {
  return (
    <section className="space-y-4">
      <Link href="/prescriptions" className="text-sm text-primary hover:underline">
        Back to prescriptions
      </Link>
      <h1 className="font-heading text-3xl font-semibold">New prescription</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading capture form…
          </p>
        }
      >
        <Capture {...props} />
      </Suspense>
    </section>
  );
}
