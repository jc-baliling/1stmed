"use client";

import { inviteUserAction } from "@/features/admin/actions";
import {
  ActionFeedback,
  fieldClassName,
  labelClassName,
  useAdminAction,
} from "@/features/admin/components/action-feedback";

type BranchOption = { id: string; name: string; code: string };

export function InviteUserForm({ branches }: { branches: BranchOption[] }) {
  const [state, action, pending] = useAdminAction(inviteUserAction);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClassName}>
          Staff name
          <input
            className={fieldClassName}
            autoComplete="name"
            maxLength={120}
            name="full_name"
            required
          />
        </label>
        <label className={labelClassName}>
          Email address
          <input
            className={fieldClassName}
            autoComplete="email"
            maxLength={254}
            name="email"
            required
            type="email"
          />
        </label>
        <label className={labelClassName}>
          Role
          <select className={fieldClassName} defaultValue="cashier" name="role">
            <option value="cashier">Cashier</option>
            <option value="pharmacist">Pharmacist</option>
            <option value="inventory_clerk">Inventory clerk</option>
            <option value="manager">Manager</option>
            <option value="owner">Owner</option>
          </select>
        </label>
        <label className={labelClassName}>
          Home branch
          <select className={fieldClassName} defaultValue="" name="home_branch_id" required>
            <option disabled value="">
              Choose a branch
            </option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name} · {branch.code}
              </option>
            ))}
          </select>
        </label>
      </div>
      {branches.length === 0 ? (
        <p className="text-sm text-warning-700 dark:text-warning-300">
          Add an active branch before inviting staff.
        </p>
      ) : null}
      <ActionFeedback state={state} />
      <button
        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:opacity-60"
        disabled={pending || branches.length === 0}
      >
        {pending ? "Sending invite…" : "Send staff invitation"}
      </button>
      <p className="text-xs leading-5 text-gray-500 dark:text-gray-400">
        Supabase sends an invite email. Public self sign-up remains disabled.
      </p>
    </form>
  );
}
