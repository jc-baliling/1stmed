import { csvCell } from "@/features/inventory/format";
import { loadSales, salesFilters } from "@/features/pos/sales-queries";
import { paymentLabels } from "@/features/pos/terminal-schema";
import { requirePermission } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  await requirePermission("sale.read");
  const filters = salesFilters.parse(Object.fromEntries(new URL(request.url).searchParams));
  const client = await createClient();
  const batch = 250;
  const first = await loadSales(client, filters, 0, batch);
  if (first.error) return new Response("Could not export sales.", { status: 503 });
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(
          encoder.encode("Receipt,Date,Register,Cashier,Status,Total,Payment methods\r\n"),
        );
        let result = first;
        let offset = 0;
        while (!request.signal.aborted) {
          const rows = result.rows
            .map((sale) =>
              [
                sale.receipt_no,
                sale.completed_at,
                sale.register,
                sale.cashier,
                sale.status,
                sale.grand_total,
                sale.methods.map((method) => paymentLabels[method]).join("; "),
              ]
                .map(csvCell)
                .join(","),
            )
            .join("\r\n");
          if (rows) controller.enqueue(encoder.encode(`${rows}\r\n`));
          if (result.rows.length < batch) break;
          offset += batch;
          result = await loadSales(client, filters, offset, batch);
          if (result.error) throw new Error("Sales export interrupted");
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="sales.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
