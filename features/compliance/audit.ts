import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const filtersSchema = z.object({
  table: z.string().max(100).optional(),
  action: z.string().max(100).optional(),
  user: z.union([z.uuid(), z.literal("")]).optional(),
  row: z.union([z.uuid(), z.literal("")]).optional(),
  from: z.union([z.iso.date(), z.literal("")]).optional(),
  to: z.union([z.iso.date(), z.literal("")]).optional(),
});

export async function readAudit(raw: Record<string, unknown>, limit: number) {
  const filters = filtersSchema.safeParse(raw);
  if (!filters.success) return { entries: null, message: "Enter valid dates and UUIDs." };
  const { table, action, user, row, from, to } = filters.data;
  const client = await createClient();
  const query = client
    .from("audit_logs")
    .select(
      "id, created_at, table_name, action, user_id, branch_id, row_id, old_values, new_values",
    )
    .order("created_at", { ascending: false })
    .order("id")
    .limit(limit);
  if (table?.trim()) query.eq("table_name", table.trim());
  if (action?.trim()) query.eq("action", action.trim());
  if (user) query.eq("user_id", user);
  if (row) query.eq("row_id", row);
  if (from) query.gte("created_at", `${from}T00:00:00+08:00`);
  if (to) query.lte("created_at", `${to}T23:59:59.999999+08:00`);
  const { data, error } = await query;
  return { entries: data, message: error ? "Could not load the audit log." : null };
}

export function auditJson(value: unknown) {
  return JSON.stringify(
    value,
    (key, item) => (/_enc$|(^|_)pin($|_)/i.test(key) ? undefined : item),
    2,
  );
}

export function csvCell(value: string | null) {
  const text = value ?? "";
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
