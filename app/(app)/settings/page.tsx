import { requirePermission } from "@/lib/auth/access";
import { SettingForm } from "@/features/admin/components/setting-form";
import { createClient } from "@/lib/supabase/server";

type SettingRow = { id: string; branch_id: string | null; key: string; value: unknown };
type SettingKey = "currency" | "timezone" | "receipt_footer";

function settingValue(value: unknown) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return JSON.stringify(value);
}

export default async function SettingsPage() {
  await requirePermission("settings.manage");
  const supabase = await createClient();
  const [{ data: settings, error }, { data: branches }] = await Promise.all([
    supabase.from("settings").select("id, branch_id, key, value").order("key"),
    supabase.from("branches").select("id, name").order("name"),
  ]);
  const settingRows = (settings ?? []) as SettingRow[];
  const getValue = (key: SettingKey, branchId: string | null) => {
    const match = settingRows.find((row) => row.key === key && row.branch_id === branchId);
    return settingValue(match?.value);
  };
  const globalKeys: SettingKey[] = ["currency", "timezone"];

  return (
    <>
      <div>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-400">Administration</p>
        <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight text-gray-900 dark:text-white">
          Workspace settings
        </h1>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
          Set display preferences and receipt text. Tax and discount rules are not configured here.
        </p>
      </div>
      {error ? (
        <p className="mt-6 rounded-lg bg-error-50 p-4 text-sm text-error-700 dark:bg-error-500/10 dark:text-error-300">
          Could not load settings. Apply the Phase 1 migration before editing settings.
        </p>
      ) : null}
      <section className="mt-7 rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 sm:p-6">
        <h2 className="font-heading text-base font-semibold text-gray-900 dark:text-white">
          Workspace defaults
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Used when a branch has no separate preference.
        </p>
        <div className="mt-5 space-y-5">
          {globalKeys.map((key) => (
            <SettingForm key={key} settingKey={key} value={getValue(key, null)} branchId={null} />
          ))}
        </div>
      </section>
      <section className="mt-7 space-y-4">
        <h2 className="font-heading text-lg font-semibold text-gray-900 dark:text-white">
          Branch receipt details
        </h2>
        {(branches ?? []).map((branch) => (
          <article
            className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 sm:p-6"
            key={branch.id}
          >
            <h3 className="font-heading text-sm font-semibold text-gray-900 dark:text-white">
              {branch.name}
            </h3>
            <div className="mt-4">
              <SettingForm
                settingKey="receipt_footer"
                value={getValue("receipt_footer", branch.id)}
                branchId={branch.id}
              />
            </div>
          </article>
        ))}
      </section>
    </>
  );
}
