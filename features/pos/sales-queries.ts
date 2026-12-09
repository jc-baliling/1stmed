import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { paymentMethods } from "./terminal-schema";

export const salesStatuses = ["completed", "voided", "partially_refunded", "refunded"] as const;
export const salesFilters = z.object({
  q: z.string().trim().max(80).catch(""),
  status: z.enum(salesStatuses).optional().catch(undefined),
  branch: z.uuid().optional().catch(undefined),
  excludeVoids: z.literal("1").optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  cashier: z.uuid().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1),
});
export type SalesFilters = z.infer<typeof salesFilters>;

export function salesSearch(filters: SalesFilters, page?: number) {
  const query = new URLSearchParams();
  for (const key of ["q", "status", "from", "to", "cashier", "branch", "excludeVoids"] as const) {
    if (filters[key]) query.set(key, filters[key]);
  }
  if (page && page > 1) query.set("page", String(page));
  return query;
}

const salesRow = z.object({
  id: z.uuid(),
  receipt_no: z.string(),
  completed_at: z.string(),
  status: z.enum(salesStatuses),
  grand_total: z.number(),
  cashier_id: z.uuid(),
  register_id: z.uuid(),
  payments: z.array(z.object({ method: z.enum(paymentMethods) })),
});

type Client = Awaited<ReturnType<typeof createClient>>;

export async function cashierNames(client: Client, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, string>();
  const reader = process.env.SUPABASE_SERVICE_ROLE_KEY ? createAdminClient() : client;
  const { data } = await reader.from("profiles").select("id, full_name").in("id", unique);
  return new Map(
    (data ?? []).map((profile) => [profile.id as string, profile.full_name as string]),
  );
}

export async function loadSales(
  client: Client,
  filters: SalesFilters,
  offset: number,
  limit: number,
) {
  const query = client
    .from("sales")
    .select(
      "id,receipt_no,completed_at,status,grand_total,cashier_id,register_id,payments(method)",
    );
  if (filters.q) query.ilike("receipt_no", `%${filters.q.replace(/[\\%_]/gu, "\\$&")}%`);
  if (filters.from) query.gte("completed_at", `${filters.from}T00:00:00+08:00`);
  if (filters.to) {
    const until = new Date(`${filters.to}T00:00:00+08:00`);
    until.setUTCDate(until.getUTCDate() + 1);
    query.lt("completed_at", until.toISOString());
  }
  if (filters.cashier) query.eq("cashier_id", filters.cashier);
  if (filters.branch) query.eq("branch_id", filters.branch);
  if (filters.status) query.eq("status", filters.status);
  if (filters.excludeVoids) query.neq("status", "voided");
  const { data, error } = await query
    .order("completed_at", { ascending: false })
    .order("id")
    .range(offset, offset + limit - 1);
  const parsed = z.array(salesRow).safeParse(data);
  if (error || !parsed.success) return { rows: [], error: true };
  const registers = [...new Set(parsed.data.map((sale) => sale.register_id))];
  const [staff, registerRows] = await Promise.all([
    cashierNames(
      client,
      parsed.data.map((sale) => sale.cashier_id),
    ),
    registers.length ? client.from("registers").select("id, name").in("id", registers) : null,
  ]);
  const registerNames = new Map(
    (registerRows?.data ?? []).map((register) => [register.id, register.name]),
  );
  return {
    error: false,
    rows: parsed.data.map((sale) => ({
      ...sale,
      cashier: staff.get(sale.cashier_id) ?? sale.cashier_id.slice(0, 8),
      register: registerNames.get(sale.register_id) ?? "—",
      methods: [...new Set(sale.payments.map((payment) => payment.method))],
    })),
  };
}

export const saleDate = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});
