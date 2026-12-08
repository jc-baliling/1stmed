import { csvCell, movementLabels } from "@/features/inventory/format";
import { getBatches, getInventoryContext, getMovements } from "@/features/inventory/queries";
import { inventoryFilters } from "@/features/inventory/schema";
import { requirePermission } from "@/lib/auth/access";

const exportPageSize = 500;

function csvRow(values: (string | number | null)[]) {
  return values.map(csvCell).join(",") + "\r\n";
}

export async function GET(request: Request) {
  const access = await requirePermission("stock.read");
  const filters = inventoryFilters.parse(Object.fromEntries(new URL(request.url).searchParams));
  if (filters.tab !== "expiry" && filters.tab !== "movements")
    return new Response("Choose an inventory export.", { status: 400 });

  const { supabase, branch, error } = await getInventoryContext(access, filters.branch);
  if (error) return new Response("Could not load the branch.", { status: 503 });
  if (!branch) return new Response("No active branch.", { status: 404 });

  const expiry = filters.tab === "expiry";
  const asOf = new Date().toISOString();
  const headers = expiry
    ? [
        "Supplier ID",
        "SKU",
        "Product",
        "Batch",
        "Expiry date",
        "Days to expiry",
        "Quantity",
        "Unit cost",
      ]
    : ["Date", "SKU", "Product", "Batch", "Type", "Quantity change", "User ID", "User", "Notes"];

  async function loadPage(offset: number) {
    if (!branch) return { rows: [], failed: true };
    if (expiry) {
      const result = await getBatches(supabase, branch.id, offset, exportPageSize, true);
      return {
        rows: result.rows.map((row) =>
          csvRow([
            row.supplier_id,
            row.sku,
            row.brand_name,
            row.batch_no,
            row.expiry_date,
            row.days_to_expiry,
            row.quantity,
            row.cost_price,
          ]),
        ),
        failed: Boolean(result.error),
      };
    }
    const result = await getMovements(supabase, branch.id, offset, exportPageSize, filters, asOf);
    return {
      rows: result.rows.map((row) =>
        csvRow([
          row.movement_date,
          row.sku,
          row.brand_name,
          row.batch_no,
          movementLabels[row.type],
          row.quantity,
          row.user_id,
          row.full_name,
          row.notes,
        ]),
      ),
      failed: Boolean(result.error),
    };
  }

  const first = await loadPage(0);
  if (first.failed) return new Response("Could not export inventory.", { status: 503 });

  let offset = first.rows.length;
  let hasMore = offset === exportPageSize;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFF" + csvRow(headers) + first.rows.join("")));
    },
    async pull(controller) {
      if (!hasMore || request.signal.aborted) {
        controller.close();
        return;
      }

      const next = await loadPage(offset);
      if (next.failed) {
        controller.error(new Error("Inventory export interrupted."));
        return;
      }
      offset += next.rows.length;
      hasMore = next.rows.length === exportPageSize;
      if (next.rows.length) controller.enqueue(encoder.encode(next.rows.join("")));
      if (!hasMore) controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${expiry ? "supplier-returns" : "stock-movements"}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
