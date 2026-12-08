"use client";

import { saveBranchAction } from "@/features/admin/actions";
import {
  ActionFeedback,
  fieldClassName,
  labelClassName,
  useAdminAction,
} from "@/features/admin/components/action-feedback";

export type BranchFormValue = {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  license_no: string | null;
  pharmacist_in_charge: string | null;
  tax_id: string | null;
  timezone: string;
  is_active: boolean;
};

export function BranchForm({ branch }: { branch?: BranchFormValue }) {
  const [state, action, pending] = useAdminAction(saveBranchAction);
  return (
    <form action={action} className="space-y-4">
      <input name="id" type="hidden" value={branch?.id ?? ""} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClassName}>
          Branch name
          <input
            className={fieldClassName}
            defaultValue={branch?.name ?? ""}
            maxLength={120}
            name="name"
            required
          />
        </label>
        <label className={labelClassName}>
          Branch code
          <input
            className={fieldClassName}
            defaultValue={branch?.code ?? ""}
            maxLength={24}
            name="code"
            required
          />
        </label>
        <label className={labelClassName}>
          Address
          <input
            className={fieldClassName}
            defaultValue={branch?.address ?? ""}
            maxLength={240}
            name="address"
          />
        </label>
        <label className={labelClassName}>
          Phone
          <input
            className={fieldClassName}
            defaultValue={branch?.phone ?? ""}
            maxLength={240}
            name="phone"
          />
        </label>
        <label className={labelClassName}>
          Pharmacy license number
          <input
            className={fieldClassName}
            defaultValue={branch?.license_no ?? ""}
            maxLength={240}
            name="license_no"
          />
        </label>
        <label className={labelClassName}>
          Pharmacist in charge
          <input
            className={fieldClassName}
            defaultValue={branch?.pharmacist_in_charge ?? ""}
            maxLength={240}
            name="pharmacist_in_charge"
          />
        </label>
        <label className={labelClassName}>
          Tax ID
          <input
            className={fieldClassName}
            defaultValue={branch?.tax_id ?? ""}
            maxLength={240}
            name="tax_id"
          />
        </label>
        <label className={labelClassName}>
          Time zone
          <input
            className={fieldClassName}
            defaultValue={branch?.timezone ?? "Asia/Manila"}
            maxLength={80}
            name="timezone"
            required
          />
        </label>
      </div>
      {branch ? (
        <label className="flex min-h-11 items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
          <input
            className="size-4 accent-brand-500"
            defaultChecked={branch.is_active}
            name="is_active"
            type="checkbox"
          />
          Branch is active
        </label>
      ) : (
        <input name="is_active" type="hidden" value="true" />
      )}
      <ActionFeedback state={state} />
      <button
        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:opacity-60"
        disabled={pending}
      >
        {pending ? "Saving…" : branch ? "Save branch" : "Add branch"}
      </button>
    </form>
  );
}
