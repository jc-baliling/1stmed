import MiniSearch from "minisearch";
import { z } from "zod";
import { toCentavos } from "@/lib/money";

export const stockRow = z.object({
  product_id: z.uuid(),
  on_hand: z.number().int().min(0),
  nearest_expiry: z.string().nullable(),
});

const catalogProduct = z.object({
  id: z.uuid(),
  sku: z.string(),
  barcode: z.string().nullable(),
  barcodes: z.array(z.string()),
  brand_name: z.string(),
  generic_name: z.string(),
  strength: z.string().nullable(),
  dosage_form: z.string().nullable(),
  category_name: z.string().nullable(),
  selling_price: z.number().min(0),
  base_unit: z.string(),
  units: z.array(
    z.object({
      id: z.uuid(),
      unit_name: z.string(),
      conversion_factor: z.number().int().positive(),
      price: z.number().min(0).nullable(),
    }),
  ),
  vat_type: z.enum(["vatable", "exempt", "zero"]),
  rx_class: z.enum(["otc", "rx", "controlled"]),
  requires_pharmacist: z.boolean(),
  senior_pwd_eligible: z.boolean(),
  reorder_level: z.number().int().min(0),
  on_hand: stockRow.shape.on_hand,
  nearest_expiry: stockRow.shape.nearest_expiry,
  updated_at: z.string(),
  deleted: z.literal(false),
});

export const catalogSnapshot = z.object({
  branch_id: z.uuid(),
  as_of: z.string(),
  products: z.array(
    z.discriminatedUnion("deleted", [
      catalogProduct,
      z.object({ id: z.uuid(), updated_at: z.string(), deleted: z.literal(true) }),
    ]),
  ),
});

export type CatalogProduct = z.infer<typeof catalogProduct>;
export type StockRow = z.infer<typeof stockRow>;
export type SellUnit = { id: string | null; name: string; factor: number; price: number };

export function sellUnits(product: CatalogProduct): SellUnit[] {
  const base = toCentavos(product.selling_price);
  return [
    { id: null, name: product.base_unit, factor: 1, price: base },
    ...product.units.map((unit) => ({
      id: unit.id,
      name: unit.unit_name,
      factor: unit.conversion_factor,
      price: unit.price === null ? base * unit.conversion_factor : toCentavos(unit.price),
    })),
  ];
}

const normalize = (value: string) => value.trim().toLowerCase();

export function indexCatalog(products: CatalogProduct[]) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const exact = new Map<string, CatalogProduct>();
  const barcodes = new Map<string, CatalogProduct>();
  const index = new MiniSearch({
    fields: ["brand_name", "generic_name", "strength", "sku", "barcodeTerms"],
    searchOptions: { prefix: true, fuzzy: 0.15, boost: { brand_name: 3, sku: 2 } },
  });
  index.addAll(
    products.map((product) => {
      exact.set(normalize(product.sku), product);
      const codes = [...product.barcodes, ...(product.barcode ? [product.barcode] : [])];
      for (const code of codes) barcodes.set(normalize(code), product);
      return { ...product, barcodeTerms: codes.join(" ") };
    }),
  );
  return {
    byId,
    barcode: (query: string) => barcodes.get(normalize(query)) ?? exact.get(normalize(query)),
    search(query: string) {
      if (!query.trim()) return [];
      const started = performance.now();
      const first = barcodes.get(normalize(query)) ?? exact.get(normalize(query));
      const results = index
        .search(query)
        .slice(0, 30)
        .flatMap(({ id }) => {
          const product = byId.get(String(id));
          return product && product !== first ? [product] : [];
        });
      performance.measure("pos:catalog-search", { start: started, end: performance.now() });
      return first ? [first, ...results] : results;
    },
  };
}
