import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const listFilters = z.object({
  q: z.string().trim().max(120).catch(""),
  category: z.uuid().optional().catch(undefined),
  rx: z.enum(["otc", "rx", "controlled"]).optional().catch(undefined),
  status: z.enum(["all", "active", "inactive"]).catch("all"),
  page: z.coerce.number().int().min(1).max(10000).catch(1),
});

export const productPageSize = 30;

const productListRow = z.object({
  id: z.uuid(),
  sku: z.string(),
  brand_name: z.string(),
  generic_name: z.string(),
  strength: z.string().nullable(),
  dosage_form: z.string().nullable(),
  category_name: z.string().nullable(),
  rx_class: z.enum(["otc", "rx", "controlled"]),
  selling_price: z.number(),
  on_hand: z.number().nullable(),
  is_active: z.boolean(),
});

export type ProductListRow = z.infer<typeof productListRow>;

export async function getProductList(params: Record<string, string | string[] | undefined>) {
  const filters = listFilters.parse(params);
  const supabase = await createClient();
  const [products, categories] = await Promise.all([
    supabase.rpc("search_products", {
      q: filters.q,
      lim: productPageSize + 1,
      p_offset: (filters.page - 1) * productPageSize,
      p_category: filters.category ?? null,
      p_rx_class: filters.rx ?? null,
      p_status: filters.status,
    }),
    supabase.from("categories").select("id, name").order("name"),
  ]);

  const parsed = z.array(productListRow).safeParse(products.data);
  const rows = parsed.data ?? [];
  return {
    filters,
    rows: rows.slice(0, productPageSize),
    hasNextPage: rows.length > productPageSize,
    categories: categories.data ?? [],
    hasError: Boolean(products.error || categories.error || !parsed.success),
  };
}
