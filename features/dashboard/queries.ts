import "server-only";
import { io } from "next/cache";
import type { UserAccess } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { overviewPayload, overviewPeriod, type OverviewFilters } from "./schema";

export async function getOwnerOverview(access: UserAccess, filters: OverviewFilters) {
  const client = await createClient();
  await io();
  const now = new Date();
  const period = overviewPeriod(filters, now);
  const branchesQuery = client.from("branches").select("id,name").order("name");
  if (access.role !== "owner") branchesQuery.eq("id", access.branchId);
  const branches = await branchesQuery;
  if (branches.error) return null;
  const branch =
    access.role === "owner" ? (filters.branch === "all" ? null : filters.branch) : access.branchId;
  if (branch && !branches.data.some((row) => row.id === branch)) return null;
  const context = {
    client,
    branches: branches.data as { id: string; name: string }[],
    branch,
    period,
    now,
  };
  if (!period) return { ...context, overview: null };
  const result = await client.rpc("owner_overview", {
    p_from: period.from,
    p_to: period.to,
    p_branch_id: branch,
  });
  const parsed = overviewPayload.safeParse(result.data);
  if (result.error || !parsed.success) return null;
  const overview = parsed.data;
  if (hasPermission(access.role, "report.financial")) {
    if (
      overview.kpis.gross_margin_pct === undefined ||
      overview.kpis.gross_margin_pct_prev === undefined ||
      overview.attention.expiring_90.cost_value === undefined
    )
      return null;
  } else {
    delete overview.kpis.gross_margin_pct;
    delete overview.kpis.gross_margin_pct_prev;
    delete overview.attention.expiring_90.cost_value;
  }
  return { ...context, overview };
}
