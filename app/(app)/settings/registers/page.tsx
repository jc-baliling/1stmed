import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { getInventoryContext } from "@/features/inventory/queries";
import { RegisterForm } from "@/features/pos/settings-forms";
import { scopeFieldClass, type Register } from "@/features/pos/settings-schema";
import { requirePermission } from "@/lib/auth/access";

export default function RegisterSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  return (
    <section className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Registers</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading registers…
          </p>
        }
      >
        <Registers searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Registers({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const [access, search] = await Promise.all([requirePermission("register.manage"), searchParams]);
  const { supabase, branches, branch, error } = await getInventoryContext(access, search.branch);
  if (error || !branch)
    return (
      <p role="alert" className="text-sm text-destructive">
        No active branch could be loaded.
      </p>
    );
  const registers = await supabase
    .from("registers")
    .select("id, branch_id, name, is_active, config")
    .eq("branch_id", branch.id)
    .order("name");
  if (registers.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load registers.
      </p>
    );
  return (
    <>
      {access.role === "owner" && (
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm font-medium">
            Branch
            <select name="branch" className={scopeFieldClass} defaultValue={branch.id}>
              {branches.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" size="lg">
            View branch
          </Button>
        </form>
      )}
      {(registers.data as Register[]).map((register) => (
        <RegisterForm key={register.id} branch={branch.id} register={register} />
      ))}
      <RegisterForm key={branch.id} branch={branch.id} />
    </>
  );
}
