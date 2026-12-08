import { Pill, ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { LoginForm } from "@/features/auth/components/login-form";

export default function LoginPage() {
  return (
    <>
      <div className="fixed end-4 top-4">
        <ThemeToggle />
      </div>
      <section className="w-full max-w-[440px] rounded-2xl border border-gray-200 bg-white p-6 shadow-theme-lg dark:border-gray-800 dark:bg-gray-900 sm:p-9">
        <div className="flex size-12 items-center justify-center rounded-xl bg-brand-500 text-white shadow-theme-sm">
          <Pill aria-hidden="true" className="size-6" />
        </div>
        <p className="mt-7 text-sm font-medium text-brand-600 dark:text-brand-400">
          1stmed Pharmacy
        </p>
        <h1 className="mt-2 font-heading text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">
          Sign in to your workspace
        </h1>
        <p className="mt-2 text-sm leading-6 text-gray-500 dark:text-gray-400">
          Use the staff account invited by your pharmacy owner.
        </p>
        <LoginForm />
        <div className="mt-7 flex items-center justify-center gap-2 border-t border-gray-200 pt-5 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
          <ShieldCheck
            aria-hidden="true"
            className="size-4 text-success-600 dark:text-success-400"
          />
          Secure staff access
        </div>
      </section>
    </>
  );
}
