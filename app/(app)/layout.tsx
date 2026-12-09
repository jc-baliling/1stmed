import type { ReactNode } from "react";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { signOutAction } from "@/features/auth/actions";
import { getUserAccess } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

function WorkspaceFallback() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950" aria-label="Loading workspace" />
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<WorkspaceFallback />}>
      <AuthenticatedWorkspace>{children}</AuthenticatedWorkspace>
    </Suspense>
  );
}

async function AuthenticatedWorkspace({ children }: { children: ReactNode }) {
  const access = await getUserAccess();
  if (!access) redirect("/login");
  const branchRows =
    access.role === "owner"
      ? await (await createClient()).from("branches").select("id,name").order("name")
      : null;

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-white">
      <Suspense fallback={null}>
        <AppSidebar role={access.role} name={access.fullName} branches={branchRows?.data ?? []} />
      </Suspense>
      <div className="min-w-0 lg:ps-64 lg:peer-data-[collapsed=true]:ps-[90px]">
        <header className="sticky top-0 z-10 flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-white/95 py-2 ps-16 pe-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95 lg:flex-nowrap lg:px-8">
          <div className="lg:hidden">
            <p className="font-heading text-base font-semibold text-gray-900 dark:text-white">
              1stmed
            </p>
            <p className="text-xs capitalize text-gray-500 dark:text-gray-400">
              {access.role.replaceAll("_", " ")}
            </p>
          </div>
          <div className="hidden items-center gap-2 text-sm text-gray-500 dark:text-gray-400 lg:flex">
            <span>Workspace</span>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-gray-800 dark:text-gray-200">{access.fullName}</span>
          </div>
          <div className="ms-auto flex items-center gap-3">
            <span className="hidden text-end md:block">
              <span className="block text-sm font-medium text-gray-800 dark:text-gray-200">
                {access.fullName}
              </span>
              <span className="block text-xs capitalize text-gray-500 dark:text-gray-400">
                {access.role.replaceAll("_", " ")}
              </span>
            </span>
            <ThemeToggle />
            <Link
              className="whitespace-nowrap text-sm font-medium text-primary hover:underline"
              href="/settings/pin"
            >
              Set PIN
            </Link>
            <form action={signOutAction}>
              <button className="inline-flex min-h-10 items-center rounded-lg border border-gray-300 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800">
                Sign out
              </button>
            </form>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-5 py-8 sm:px-8 sm:py-10">{children}</main>
      </div>
    </div>
  );
}
