"use server";

import { requirePermission } from "@/lib/auth/access";
import { getOwnerOverview } from "./queries";
import { overviewFilters } from "./schema";

function csvCell(value: string | number | null | undefined) {
  const text = value == null ? "" : String(value);
  const safe =
    typeof value === "string" && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export async function exportOverview(input: unknown): Promise<{ csv: string } | { error: string }> {
  const access = await requirePermission("report.view");
  const parsed = overviewFilters.safeParse(input);
  if (!parsed.success) return { error: "Choose a valid date range and branch." };
  const result = await getOwnerOverview(access, parsed.data);
  if (!result?.overview || !result.period)
    return { error: "Could not load the overview for export." };
  const { overview, branch, period } = result;
  const audit = await result.client.rpc("log_owner_overview_export", {
    p_from: period.from,
    p_to: period.to,
    p_branch_id: branch,
  });
  if (audit.error) return { error: "Could not record the export. No file was downloaded." };
  const rows = [
    ["Period starts", overview.period.from],
    ["Period ends (exclusive)", overview.period.to],
    ["Comparison starts", overview.period.compare_from],
    ["Comparison ends (exclusive)", overview.period.compare_to],
    ["Branch", result.branches.find((row) => row.id === branch)?.name ?? "All branches"],
    [],
    ["Metric", "Current", "Previous"],
    ...[
      ["Sales", overview.kpis.sales, overview.kpis.sales_prev],
      ["Transactions", overview.kpis.transactions, overview.kpis.transactions_prev],
      ["Average basket", overview.kpis.avg_basket, overview.kpis.avg_basket_prev],
      ...(overview.kpis.gross_margin_pct === undefined
        ? []
        : [
            [
              "Gross margin (%)",
              overview.kpis.gross_margin_pct,
              overview.kpis.gross_margin_pct_prev,
            ],
          ]),
    ],
    [],
    ["Manila hour", "Sales"],
    ...overview.hourly.map((row) => [row.hour, row.sales]),
    [],
    ["Payment method", "Amount", "Share (%)"],
    ...overview.payment_mix.map((row) => [row.method, row.amount, row.pct]),
    [],
    ["Needs attention", "Count", "Details"],
    ["Low stock", overview.attention.low_stock],
    overview.attention.expiring_90.cost_value === undefined
      ? ["Expiring within 90 days", overview.attention.expiring_90.batches]
      : [
          "Expiring within 90 days",
          overview.attention.expiring_90.batches,
          `Cost value: ${overview.attention.expiring_90.cost_value}`,
        ],
    [
      "Prescriptions awaiting verification",
      overview.attention.rx_pending.count,
      `Oldest minutes: ${overview.attention.rx_pending.oldest_minutes}`,
    ],
    ["Open shifts", overview.attention.open_shifts],
    [],
    ["Product", "Units", "Revenue"],
    ...overview.top_products.map((row) => [row.name, row.units, row.revenue]),
    [],
    ["Receipt", "Completed at", "Cashier", "Items", "Total", "Status"],
    ...overview.recent_sales.map((row) => [
      row.receipt_no,
      row.completed_at,
      row.cashier,
      row.items,
      row.total,
      row.status,
    ]),
  ];
  return { csv: rows.map((row) => row.map(csvCell).join(",")).join("\r\n") };
}
