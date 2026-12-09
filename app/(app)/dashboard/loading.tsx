import { Card, CardContent } from "@/components/ui/card";
import { KpiRow } from "@/features/dashboard/components/kpi-row";

export default function DashboardLoading() {
  const block = "animate-pulse rounded-md bg-gray-100 dark:bg-gray-800";
  return (
    <div role="status" aria-label="Loading overview" className="space-y-5">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-4">
        <div className={`h-8 w-40 ${block}`} />
        <div className={`h-11 w-56 ${block}`} />
      </div>
      <KpiRow />
      {[
        ["xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]", 2],
        ["xl:grid-cols-2", 2],
        ["", 1],
      ].map(([grid, columns]) => (
        <div key={grid} className={`grid gap-4 ${grid}`}>
          {Array.from({ length: Number(columns) }, (_, index) => (
            <Card key={index}>
              <CardContent>
                <div className={`h-5 w-36 ${block}`} />
                <div className={`mt-4 h-40 ${block}`} />
              </CardContent>
            </Card>
          ))}
        </div>
      ))}
    </div>
  );
}
