import { auditJson, csvCell, readAudit } from "@/features/compliance/audit";
import { getUserAccess } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";

export async function GET(request: Request) {
  const access = await getUserAccess();
  if (!access || !hasPermission(access.role, "audit.read"))
    return new Response(null, { status: 403 });
  const { entries, message } = await readAudit(
    Object.fromEntries(new URL(request.url).searchParams),
    1000,
  );
  if (!entries) return new Response(message, { status: 400 });
  const headers = ["Time", "Table", "Action", "User", "Branch", "Row", "Before", "After"];
  const rows = entries.map((entry) =>
    [
      entry.created_at,
      entry.table_name,
      entry.action,
      entry.user_id,
      entry.branch_id,
      entry.row_id,
      auditJson(entry.old_values),
      auditJson(entry.new_values),
    ]
      .map(csvCell)
      .join(","),
  );
  return new Response([headers.join(","), ...rows].join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="audit-log.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
