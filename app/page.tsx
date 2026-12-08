import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  Barcode,
  Boxes,
  ClipboardCheck,
  Database,
  FileChartColumnIncreasing,
  LayoutDashboard,
  PackageSearch,
  Pill,
  Printer,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  UsersRound,
  WifiOff,
} from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-toggle";

const modules = [
  { name: "Overview", icon: LayoutDashboard },
  { name: "Point of sale", icon: ShoppingCart },
  { name: "Products", icon: Pill },
  { name: "Inventory", icon: Boxes },
  { name: "Purchasing", icon: ArrowDownToLine },
  { name: "Customers", icon: UsersRound },
  { name: "Reports", icon: FileChartColumnIncreasing },
  { name: "Settings", icon: Settings2 },
];

const setupSteps = [
  {
    number: "01",
    title: "Connect your database",
    detail: "Add the Supabase project URL and public key to your local environment.",
    icon: Database,
  },
  {
    number: "02",
    title: "Set up your branch",
    detail: "Add branch details and invite your first team members.",
    icon: ClipboardCheck,
  },
  {
    number: "03",
    title: "Load your catalog",
    detail: "Create products and opening stock before the first sale.",
    icon: PackageSearch,
  },
];

export default function Home() {
  const hasSupabaseConfig = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  );

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-white">
      <aside className="fixed inset-y-0 start-0 hidden w-[260px] flex-col border-e border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 lg:flex">
        <div className="flex h-[76px] items-center gap-3 border-b border-gray-200 px-6 dark:border-gray-800">
          <div className="flex size-10 items-center justify-center rounded-xl bg-brand-500 text-white shadow-theme-sm">
            <Pill aria-hidden="true" className="size-5" />
          </div>
          <div>
            <p className="font-heading text-base font-semibold tracking-tight text-gray-900 dark:text-white">
              1stmed
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">Pharmacy workspace</p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6">
          <p className="px-3 text-xs font-semibold uppercase tracking-[0.12em] text-gray-400 dark:text-gray-500">
            Workspace
          </p>
          <div className="mt-3 space-y-1" aria-label="Workspace sections">
            {modules.map(({ name, icon: Icon }, index) => (
              <div
                key={name}
                aria-current={index === 0 ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm ${
                  index === 0
                    ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
                    : "text-gray-600 dark:text-gray-400"
                }`}
              >
                <Icon aria-hidden="true" className="size-[18px] shrink-0" />
                <span>{name}</span>
                {index > 0 ? (
                  <span className="ms-auto text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                    Soon
                  </span>
                ) : null}
              </div>
            ))}
          </div>

          <div className="mt-8 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-950">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200">
              <ShieldCheck aria-hidden="true" className="size-4 text-success-600 dark:text-success-400" />
              Secure by design
            </div>
            <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
              Staff access and branch data are protected by database policies.
            </p>
          </div>
        </div>

        <div className="border-t border-gray-200 p-4 dark:border-gray-800">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="flex size-9 items-center justify-center rounded-full bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              <Settings2 aria-hidden="true" className="size-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-gray-800 dark:text-gray-200">
                Workspace setup
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400">Administrator</p>
            </div>
          </div>
        </div>
      </aside>

      <div className="lg:ps-[260px]">
        <header className="sticky top-0 z-10 flex min-h-[76px] items-center justify-between border-b border-gray-200 bg-white/95 px-5 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95 sm:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <div className="flex size-9 items-center justify-center rounded-xl bg-brand-500 text-white">
              <Pill aria-hidden="true" className="size-[18px]" />
            </div>
            <span className="font-heading font-semibold text-gray-900 dark:text-white">1stmed</span>
          </div>
          <div className="hidden items-center gap-2 text-sm text-gray-500 dark:text-gray-400 lg:flex">
            <span>Workspace</span>
            <ArrowRight aria-hidden="true" className="size-3.5" />
            <span className="font-medium text-gray-800 dark:text-gray-200">Overview</span>
          </div>
          <div className="ms-auto flex items-center gap-2 sm:gap-4">
            <div className="hidden items-center gap-2 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 dark:border-gray-700 dark:text-gray-300 sm:flex">
              <span className="size-2 rounded-full bg-warning-500" />
              Setup in progress
            </div>
            <ThemeToggle />
          </div>
        </header>

        <main className="mx-auto max-w-[1440px] px-5 py-8 sm:px-8 sm:py-10">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div>
              <p className="text-sm font-medium text-brand-600 dark:text-brand-400">
                Pharmacy workspace
              </p>
              <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-4xl">
                Overview
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500 dark:text-gray-400">
                Your counter, inventory, and team will come together here once setup is complete.
              </p>
            </div>
            <a
              className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white shadow-theme-sm transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:self-auto"
              href="#setup"
            >
              Continue setup
              <ArrowRight aria-hidden="true" className="size-4" />
            </a>
          </div>

          <section
            aria-labelledby="connection-title"
            className="mt-8 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-theme-xs dark:border-gray-800 dark:bg-gray-900"
            id="setup"
          >
            <div className="grid lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="p-6 sm:p-8">
                <div className="flex size-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
                  <Activity aria-hidden="true" className="size-6" />
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <h2
                    className="font-heading text-xl font-semibold text-gray-900 dark:text-white sm:text-2xl"
                    id="connection-title"
                  >
                    Connect your pharmacy workspace
                  </h2>
                  <span className="rounded-full bg-warning-50 px-2.5 py-1 text-xs font-medium text-warning-700 dark:bg-warning-500/10 dark:text-warning-300">
                    Getting started
                  </span>
                </div>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500 dark:text-gray-400">
                  Connect Supabase to enable staff sign-in, branch setup, and live pharmacy data. No
                  sales or inventory figures are shown until they come from your database.
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 dark:border-gray-800 dark:bg-gray-950">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-white text-gray-500 dark:bg-gray-900 dark:text-gray-400">
                    {hasSupabaseConfig ? (
                      <Database aria-hidden="true" className="size-[18px]" />
                    ) : (
                      <WifiOff aria-hidden="true" className="size-[18px]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
                      Supabase connection details
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {hasSupabaseConfig
                        ? "Environment values found. Database connectivity has not been checked yet."
                        : "Add the project URL and publishable key to .env.local to continue. Legacy anon keys are also supported."}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                      hasSupabaseConfig
                        ? "bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-300"
                        : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                    }`}
                  >
                    {hasSupabaseConfig ? "Values found" : "Not configured"}
                  </span>
                </div>
              </div>

              <div className="flex flex-col justify-center gap-4 border-t border-gray-200 bg-gray-50 p-6 dark:border-gray-800 dark:bg-gray-950 lg:border-s lg:border-t-0">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-gray-500 dark:text-gray-400">
                  <Barcode aria-hidden="true" className="size-4" />
                  Built for the pharmacy counter
                </div>
                <div className="space-y-3">
                  <div className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
                    <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-success-600 dark:text-success-400" />
                    Role-based staff access
                  </div>
                  <div className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
                    <Barcode aria-hidden="true" className="size-4 shrink-0 text-brand-600 dark:text-brand-400" />
                    Barcode-first checkout
                  </div>
                  <div className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
                    <Printer aria-hidden="true" className="size-4 shrink-0 text-gray-500 dark:text-gray-400" />
                    Thermal receipt support
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section aria-labelledby="setup-steps-title" className="mt-10">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2
                  className="font-heading text-lg font-semibold text-gray-900 dark:text-white"
                  id="setup-steps-title"
                >
                  Your setup path
                </h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  A few steps before the first sale.
                </p>
              </div>
              <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                3 steps
              </span>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-3">
              {setupSteps.map(({ number, title, detail, icon: Icon }) => (
                <article
                  className="rounded-xl border border-gray-200 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900"
                  key={number}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-gray-400 dark:text-gray-500">
                      {number}
                    </span>
                    <Icon aria-hidden="true" className="size-[18px] text-gray-400 dark:text-gray-500" />
                  </div>
                  <h3 className="mt-5 font-heading text-sm font-semibold text-gray-900 dark:text-white">
                    {title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-5 text-gray-500 dark:text-gray-400">
                    {detail}
                  </p>
                </article>
              ))}
            </div>
          </section>

          <section
            aria-label="Workspace status"
            className="mt-8 flex flex-col gap-3 rounded-xl border border-gray-200 bg-white px-5 py-4 dark:border-gray-800 dark:bg-gray-900 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                <WifiOff aria-hidden="true" className="size-[18px]" />
              </div>
              <div>
                <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
                  Live data is not connected
                </p>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                  Dashboard metrics will appear after the database setup is validated.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <span className="size-2 rounded-full bg-gray-300 dark:bg-gray-600" />
              Waiting for setup
            </div>
          </section>

          <footer className="mt-8 flex flex-col gap-2 border-t border-gray-200 pt-5 text-xs text-gray-400 dark:border-gray-800 dark:text-gray-500 sm:flex-row sm:items-center sm:justify-between">
            <span>1stmed Pharmacy POS</span>
            <span>PHP · Asia/Manila · Single branch setup</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
