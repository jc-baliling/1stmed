import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getUserAccess } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { overviewFilters } from "@/features/dashboard/schema";
import { getOwnerOverview } from "@/features/dashboard/queries";
import { DashboardFilters } from "@/features/dashboard/components/dashboard-filters";
import { KpiRow } from "@/features/dashboard/components/kpi-row";
import { OverviewPanels } from "@/features/dashboard/components/overview-panels";
import DashboardLoading from "./loading";
import { RetryCard } from "./retry-card";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const date = new Intl.DateTimeFormat("en-PH", { dateStyle: "full", timeZone: "Asia/Manila" });

async function Dashboard({ searchParams }: Props) {
  const [access, params] = await Promise.all([getUserAccess(), searchParams]);
  if (!access) redirect("/login");
  if (!hasPermission(access.role, "report.view"))
    redirect(hasPermission(access.role, "pos.sell") ? "/pos" : "/inventory");
  const filters = overviewFilters.parse(params);
  const result = await getOwnerOverview(access, filters);
  if (!result) return <RetryCard />;
  const selected = { ...filters, branch: result.branch ?? "all" };
  return (
    <div className="space-y-5">
      <header className="flex min-h-16 flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">{date.format(result.now)}</p>
        </div>
        <DashboardFilters
          key={JSON.stringify(selected)}
          filters={selected}
          branches={result.branches}
          canChooseBranch={access.role === "owner"}
          canExport={Boolean(result.overview)}
        />
      </header>
      {result.overview ? (
        <>
          <KpiRow kpis={result.overview.kpis} />
          <OverviewPanels overview={result.overview} branch={result.branch} />
        </>
      ) : (
        <p
          role="alert"
          className="rounded-xl border border-warning-200 bg-warning-50 p-4 text-sm text-warning-700 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-300"
        >
          Choose a start date and an end date on or after it.
        </p>
      )}
    </div>
  );
}

export default function DashboardPage(props: Props) {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <Dashboard {...props} />
    </Suspense>
  );
}
