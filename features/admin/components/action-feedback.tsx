"use client";

import { useActionState } from "react";
import type { ActionState } from "@/features/admin/actions";

export function ActionFeedback({ state }: { state: ActionState }) {
  if (!state.message) return null;
  return (
    <p
      aria-live="polite"
      className={`rounded-lg px-3 py-2 text-sm ${
        state.ok
          ? "bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-300"
          : "bg-error-50 text-error-700 dark:bg-error-500/10 dark:text-error-300"
      }`}
    >
      {state.message}
    </p>
  );
}

export function useAdminAction(
  action: (state: ActionState, formData: FormData) => Promise<ActionState>,
) {
  return useActionState(action, { ok: false, message: "" });
}

export const fieldClassName =
  "min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 dark:border-gray-700 dark:bg-gray-950 dark:text-white";

export const labelClassName =
  "block space-y-2 text-sm font-medium text-gray-700 dark:text-gray-200";
