"use client";

import { useActionState } from "react";
import { loginAction, type LoginActionState } from "@/features/auth/actions";

const initialState: LoginActionState = { error: null };

export function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, initialState);

  return (
    <form action={action} className="mt-8 space-y-5">
      <label className="block space-y-2 text-sm font-medium text-gray-700 dark:text-gray-200">
        Email address
        <input
          autoComplete="email"
          className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 dark:border-gray-700 dark:bg-gray-950 dark:text-white"
          name="email"
          required
          type="email"
        />
      </label>
      <label className="block space-y-2 text-sm font-medium text-gray-700 dark:text-gray-200">
        Password
        <input
          autoComplete="current-password"
          className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 dark:border-gray-700 dark:bg-gray-950 dark:text-white"
          name="password"
          required
          type="password"
        />
      </label>
      {state.error ? (
        <p
          aria-live="polite"
          className="rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/10 dark:text-error-300"
        >
          {state.error}
        </p>
      ) : null}
      <button
        className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white shadow-theme-sm transition hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-wait disabled:opacity-60"
        disabled={pending}
        type="submit"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <p className="text-center text-xs leading-5 text-gray-500 dark:text-gray-400">
        Staff accounts are invite-only. Contact your pharmacy owner if you need access.
      </p>
    </form>
  );
}
