"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { overviewFilters, type OverviewFilters } from "../schema";
import { exportOverview } from "../export";

const field =
  "min-h-11 rounded-lg border border-gray-200 bg-background px-3 text-sm dark:border-gray-700";
const labels = {
  today: "Today",
  yesterday: "Yesterday",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  custom: "Custom dates",
};

export function DashboardFilters({
  filters,
  branches,
  canChooseBranch,
  canExport,
}: {
  filters: OverviewFilters;
  branches: { id: string; name: string }[];
  canChooseBranch: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const [range, setRange] = useState(filters.range);
  const [pending, navigate] = useTransition();
  const [downloading, exportFile] = useTransition();
  const [message, setMessage] = useState("");

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);

  function download() {
    setMessage("");
    exportFile(async () => {
      const result = await exportOverview(filters);
      if ("error" in result) {
        setMessage(result.error ?? "Could not export the overview.");
        return;
      }
      const url = URL.createObjectURL(new Blob([result.csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "owner-overview.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return (
    <div className="space-y-2">
      <form
        action="/dashboard"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = overviewFilters.parse(
            Object.fromEntries(new FormData(event.currentTarget)),
          );
          const query = new URLSearchParams({ range: parsed.range });
          if (canChooseBranch) query.set("branch", parsed.branch);
          if (parsed.range === "custom") {
            query.set("from", parsed.from ?? "");
            query.set("to", parsed.to ?? "");
          }
          navigate(() => router.push(`/dashboard?${query}`));
        }}
      >
        <div className="grid gap-1 text-sm">
          <label htmlFor={`${id}-range`}>Date range</label>
          <select
            id={`${id}-range`}
            className={field}
            name="range"
            value={range}
            onChange={(event) =>
              setRange(overviewFilters.parse({ range: event.target.value }).range)
            }
          >
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {range === "custom" && (
          <>
            <label className="grid gap-1 text-sm">
              From
              <input
                className={field}
                type="date"
                name="from"
                defaultValue={filters.from}
                required
              />
            </label>
            <label className="grid gap-1 text-sm">
              To
              <input className={field} type="date" name="to" defaultValue={filters.to} required />
            </label>
          </>
        )}
        <div className="grid gap-1 text-sm">
          <label htmlFor={`${id}-branch`}>Branch</label>
          <select
            id={`${id}-branch`}
            className={field}
            name="branch"
            defaultValue={filters.branch}
            disabled={!canChooseBranch}
          >
            {canChooseBranch && <option value="all">All branches</option>}
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline" disabled={pending} className="min-h-11">
          Apply
        </Button>
        <Button
          type="button"
          onClick={download}
          disabled={pending || downloading || !canExport}
          className="min-h-11"
        >
          {downloading ? "Exporting…" : "Export CSV"}
        </Button>
      </form>
      {message && (
        <p role="alert" className="text-sm text-error-700 dark:text-error-300">
          {message}
        </p>
      )}
    </div>
  );
}
