import "server-only";

import { type UserAccess } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";
import { type InventoryFilters, type movementTypes } from "./schema";

export const inventoryPageSize = 30;

type ProductIdentity = { product_id: string; sku: string; brand_name: string };

export type OverviewRow = ProductIdentity & {
  generic_name: string;
  on_hand: number;
  nearest_expiry: string | null;
  stock_value_at_cost: number;
  reorder_level: number;
  is_low: boolean;
  suggested_reorder?: number;
};

export type BatchRow = ProductIdentity & {
  id: string;
  batch_no: string;
  expiry_date: string;
  cost_price: number;
  supplier_id: string | null;
  quantity: number;
  days_to_expiry: number;
};

export type MovementRow = ProductIdentity & {
  id: string;
  type: (typeof movementTypes)[number];
  quantity: number;
  batch_no: string;
  user_id: string | null;
  full_name: string | null;
  notes: string | null;
  movement_date: string;
};

type Summary = {
  sku_count: number;
  stock_value: number;
  low_count: number;
  expiring_count: number;
};

export async function getInventoryContext(access: UserAccess, requestedBranch?: string) {
  const supabase = await createClient();
  const query = supabase
    .from("branches")
    .select("id, name, timezone")
    .eq("is_active", true)
    .order("name");
  if (access.role !== "owner") query.eq("id", access.branchId);
  const { data, error } = await query;
  const branches = (data ?? []) as { id: string; name: string; timezone: string }[];
  const branch =
    branches.find(({ id }) => id === requestedBranch) ??
    branches.find(({ id }) => id === access.branchId) ??
    branches[0];
  return { supabase, branches, branch, error };
}

type Client = Awaited<ReturnType<typeof createClient>>;

export async function getStockOverview(
  supabase: Client,
  branch: string,
  page: number,
  lowStock: boolean,
) {
  const offset = (page - 1) * inventoryPageSize;
  const [rows, stats] = await Promise.all([
    supabase
      .from(lowStock ? "v_low_stock" : "v_stock_overview")
      .select("*")
      .eq("branch_id", branch)
      .order("brand_name")
      .order("product_id")
      .range(offset, offset + inventoryPageSize),
    lowStock ? null : supabase.rpc("get_inventory_summary", { p_branch: branch }).single(),
  ]);
  return {
    rows: (rows.data ?? []) as OverviewRow[],
    summary: stats?.data as Summary | undefined,
    error: rows.error ?? stats?.error,
  };
}

export async function getAdjustmentThreshold(supabase: Client, branch: string) {
  const { data, error } = await supabase.rpc("get_setting", {
    p_key: "writeoff_approval_threshold",
    p_branch: branch,
    p_default: 1000,
  });
  return !error && typeof data === "number" ? data : null;
}

export async function getBatches(
  supabase: Client,
  branch: string,
  offset: number,
  size: number,
  expiryOnly: boolean,
  batchId?: string,
) {
  const query = supabase
    .from("v_inventory_batches")
    .select("*")
    .eq("branch_id", branch)
    .order("expiry_date")
    .order("id");
  if (expiryOnly) query.gt("quantity", 0).lte("days_to_expiry", 180);
  if (batchId) query.eq("id", batchId);
  const { data, error } = await query.range(offset, offset + size - 1);
  return { rows: (data ?? []) as BatchRow[], error };
}

export async function getMovements(
  supabase: Client,
  branch: string,
  offset: number,
  size: number,
  filters: InventoryFilters,
  asOf?: string,
) {
  const query = supabase
    .from("v_inventory_movements")
    .select("*")
    .eq("branch_id", branch)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (filters.product)
    query.ilike("product_search", `%${filters.product.replace(/[\\%_*]/g, "\\$&")}%`);
  if (filters.type) query.eq("type", filters.type);
  if (filters.from) query.gte("movement_date", filters.from);
  if (filters.to) query.lte("movement_date", filters.to);
  if (filters.user) query.eq("user_id", filters.user);
  if (asOf) query.lte("created_at", asOf);
  const { data, error } = await query.range(offset, offset + size - 1);
  return { rows: (data ?? []) as MovementRow[], error };
}
