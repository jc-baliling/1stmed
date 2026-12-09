import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { getInventoryContext } from "@/features/inventory/queries";
import { PosSettingForm } from "@/features/pos/settings-forms";
import {
  posSettingKeys,
  posSettingSchemas,
  posSettings,
  scopeFieldClass,
} from "@/features/pos/settings-schema";
import { requirePermission } from "@/lib/auth/access";

export default function PosSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  return (
    <section className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">POS and receipts</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading settings…
          </p>
        }
      >
        <Settings searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Settings({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const [access, search] = await Promise.all([requirePermission("settings.pos"), searchParams]);
  const { supabase, branches, branch, error } = await getInventoryContext(access, search.branch);
  if (error || (access.role !== "owner" && !branch)) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load the settings scope.
      </p>
    );
  }
  const scope = access.role === "owner" && !search.branch ? "" : (branch?.id ?? "");
  const { data, error: settingsError } = await supabase
    .from("settings")
    .select("key, value, branch_id")
    .in("key", posSettingKeys);
  if (settingsError)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load POS settings.
      </p>
    );
  return (
    <>
      {access.role === "owner" && (
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm font-medium">
            Scope
            <select name="branch" className={scopeFieldClass} defaultValue={scope}>
              <option value="">Workspace defaults</option>
              {branches.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" size="lg">
            View settings
          </Button>
        </form>
      )}
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {posSettingKeys.map((key) => {
          const branchValue = data.find(
            (setting) => setting.key === key && setting.branch_id === scope,
          );
          const workspaceValue = data.find(
            (setting) => setting.key === key && setting.branch_id === null,
          );
          const value = posSettingSchemas[key].safeParse(
            branchValue?.value ?? workspaceValue?.value,
          );
          return (
            <PosSettingForm
              key={`${scope}:${key}`}
              setting={key}
              branch={scope}
              value={value.success ? value.data : posSettings[key].defaultValue}
            />
          );
        })}
      </div>
    </>
  );
}
