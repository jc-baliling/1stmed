"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

const optionalText = z.string().trim().max(120).optional();
const productSchema = z.object({
  sku: z.string().trim().min(1).max(120),
  brand_name: z.string().trim().min(1).max(120),
  generic_name: z.string().trim().min(1).max(120),
  barcode: optionalText,
  strength: optionalText,
  dosage_form: optionalText,
  base_unit: z.string().trim().min(1).max(30),
  rx_class: z.enum(["otc", "rx", "controlled"]),
  requires_pharmacist: z.literal("on").optional().transform(Boolean),
  vat_type: z.enum(["vatable", "exempt", "zero"]),
  selling_price: z
    .string()
    .trim()
    .regex(/^\d{1,10}(?:\.\d{1,2})?$/)
    .transform(Number),
  reorder_level: z.coerce.number().int().min(0).max(2_147_483_647),
});

export async function createProduct(_state: { error: string } | null, formData: FormData) {
  await requirePermission("product.manage");
  const product = productSchema.safeParse(Object.fromEntries(formData));
  if (!product.success)
    return { error: "Check the required product fields, price, and reorder level." };
  const client = await createClient();
  const { data, error } = await client.rpc("import_products", {
    p_rows: [product.data],
    p_mode: "create_only",
  });
  if (error) return { error: "Could not save the product. Please try again." };
  if (data?.skipped === 1) return { error: "A product with this SKU already exists." };
  if (data?.errors?.[0]?.message?.includes("barcode")) {
    return { error: "This barcode is already assigned to a product." };
  }
  if (data?.created !== 1)
    return { error: "Could not save the product. Check the product details and try again." };
  revalidatePath("/products");
  redirect(`/products?${new URLSearchParams({ q: product.data.sku })}`);
}
