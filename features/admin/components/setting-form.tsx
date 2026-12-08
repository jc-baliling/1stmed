"use client";

import { saveSettingAction } from "@/features/admin/actions";
import {
  ActionFeedback,
  fieldClassName,
  labelClassName,
  useAdminAction,
} from "@/features/admin/components/action-feedback";

type SettingKey = "currency" | "timezone" | "receipt_footer";

export function SettingForm({
  settingKey,
  value,
  branchId,
}: {
  settingKey: SettingKey;
  value: string;
  branchId: string | null;
}) {
  const [state, action, pending] = useAdminAction(saveSettingAction);
  const label =
    settingKey === "receipt_footer"
      ? "Receipt footer"
      : settingKey === "currency"
        ? "Display currency"
        : "Time zone";
  return (
    <form action={action} className="flex flex-col gap-4 sm:flex-row sm:items-end">
      <input name="key" type="hidden" value={settingKey} />
      <input name="branch_id" type="hidden" value={branchId ?? ""} />
      <label className={`${labelClassName} flex-1`}>
        {label}
        <input
          className={fieldClassName}
          defaultValue={value}
          maxLength={500}
          name="value"
          required
        />
      </label>
      <ActionFeedback state={state} />
      <button
        className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 px-4 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
        disabled={pending}
      >
        {pending ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
