import { requirePermission } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";
import { BranchForm, type BranchFormValue } from "@/features/admin/components/branch-form";

export default async function BranchesPage() {
  await requirePermission("branch.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("branches")
    .select(
      "id, name, code, address, phone, license_no, pharmacist_in_charge, tax_id, timezone, is_active",
    )
    .order("name");
  const branches = (data ?? []) as BranchFormValue[];

  return (
    <>
      <div>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-400">Administration</p>
        <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight text-gray-900 dark:text-white">
          Branches
        </h1>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
          Manage branch details and active status.
        </p>
      </div>
      {error ? (
        <p className="mt-6 rounded-lg bg-error-50 p-4 text-sm text-error-700 dark:bg-error-500/10 dark:text-error-300">
          Could not load branches. Apply the Phase 1 migration and check the owner account.
        </p>
      ) : null}
      <div className="mt-7 grid gap-6 xl:grid-cols-2">
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 sm:p-6">
          <h2 className="font-heading text-base font-semibold text-gray-900 dark:text-white">
            Add a branch
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Create an operating location for staff and inventory.
          </p>
          <div className="mt-5">
            <BranchForm />
          </div>
        </section>
        <section className="space-y-4">
          {branches.map((branch) => (
            <article
              className="rounded-xl border border-gray-200 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 sm:p-6"
              key={branch.id}
            >
              <div className="mb-5 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-heading text-base font-semibold text-gray-900 dark:text-white">
                    {branch.name}
                  </h2>
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{branch.code}</p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${branch.is_active ? "bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-300" : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"}`}
                >
                  {branch.is_active ? "Active" : "Inactive"}
                </span>
              </div>
              <BranchForm branch={branch} />
            </article>
          ))}
          {!error && branches.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 p-6 text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">
              No branches yet. Add your first branch to invite staff.
            </p>
          ) : null}
        </section>
      </div>
    </>
  );
}
