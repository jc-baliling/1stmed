import { Activity, Building2, ShieldCheck, UsersRound } from "lucide-react";
import { Suspense } from "react";
import { StatCard } from "@/components/ui/stat-card";
import { getUserAccess } from "@/lib/auth/access";
import { OwnerOverview } from "./owner-overview";

const cards = [
  {
    title: "Staff access",
    value: "Invite-only",
    detail: "Accounts are managed by an owner.",
    icon: UsersRound,
  },
  {
    title: "Branch data",
    value: "Protected",
    detail: "Database policies scope branch access.",
    icon: Building2,
  },
  {
    title: "Activity log",
    value: "Enabled",
    detail: "Admin changes are recorded.",
    icon: ShieldCheck,
  },
];

type Props = { searchParams: Promise<{ branch?: string | string[] }> };

async function WorkspaceOverview({ searchParams }: Props) {
  const access = await getUserAccess();
  if (access?.role === "owner") {
    const { branch } = await searchParams;
    return (
      <OwnerOverview
        name={access.fullName}
        requestedBranch={typeof branch === "string" ? branch : undefined}
      />
    );
  }
  return (
    <>
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-brand-600 dark:text-brand-400">
            Pharmacy workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-4xl">
            Overview
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500 dark:text-gray-400">
            {access ? `Welcome, ${access.fullName}. ` : null}
            Your branch and staff access are ready for the next setup steps.
          </p>
        </div>
        <div className="inline-flex min-h-10 items-center gap-2 self-start rounded-full border border-warning-200 bg-warning-50 px-3 text-xs font-medium text-warning-700 dark:border-warning-500/20 dark:bg-warning-500/10 dark:text-warning-300 sm:self-auto">
          <Activity aria-hidden="true" className="size-4" /> Foundation setup
        </div>
      </div>
      <section aria-label="Workspace status" className="mt-8 grid gap-4 md:grid-cols-3">
        {cards.map((card) => (
          <StatCard {...card} key={card.title} />
        ))}
      </section>
      <section className="mt-8 rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 sm:p-8">
        <div className="flex size-11 items-center justify-center rounded-xl bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-300">
          <ShieldCheck aria-hidden="true" className="size-5" />
        </div>
        <h2 className="mt-4 font-heading text-lg font-semibold text-gray-900 dark:text-white">
          Foundation workspace
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500 dark:text-gray-400">
          Branch administration, staff invitations, and configurable workspace preferences are
          available to owners. POS and inventory modules will be added in later phases.
        </p>
      </section>
    </>
  );
}

export default function DashboardPage(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status" className="text-sm text-muted-foreground">
          Loading overview…
        </p>
      }
    >
      <WorkspaceOverview {...props} />
    </Suspense>
  );
}
