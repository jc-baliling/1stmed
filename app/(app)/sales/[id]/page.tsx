import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { SaleDetailActions } from "@/features/pos/sale-detail-actions";
import { saleDate } from "@/features/pos/sales-queries";
import { paymentLabels, paymentMethods } from "@/features/pos/terminal-schema";
import { requirePermission } from "@/lib/auth/access";
import { toCentavos } from "@/lib/money";
import { hasPermission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

const detailSchema = z.object({
  receipt_no: z.string(),
  status: z.string(),
  completed_at: z.string(),
  cashier_name: z.string(),
  branch: z.object({ name: z.string() }),
  register: z.object({ name: z.string() }),
  totals: z.object({ grand_total: z.number() }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      product_name_snapshot: z.string(),
      unit_name: z.string(),
      qty: z.number(),
      base_qty: z.number(),
      line_total: z.number(),
    }),
  ),
  payments: z.array(z.object({ id: z.uuid(), method: z.enum(paymentMethods), amount: z.number() })),
  discounts: z.array(
    z.object({ id: z.uuid(), type: z.enum(["senior", "pwd", "manual"]), amount: z.number() }),
  ),
  refunds: z.array(
    z.object({ id: z.uuid(), refund_no: z.string(), amount: z.number(), reason: z.string() }),
  ),
});

function Total({ amount }: { amount: number }) {
  return <Money amountInCentavos={toCentavos(amount)} locale="en-PH" currency="PHP" />;
}

async function Sale({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, access] = await Promise.all([params, requirePermission("sale.read")]);
  if (!z.uuid().safeParse(id).success) notFound();
  const client = await createClient();
  const receipt = await client.rpc("get_receipt", { p_sale_id: id });
  if (receipt.error?.code === "42501") notFound();
  const parsed = detailSchema.safeParse(receipt.data);
  if (receipt.error || !parsed.success)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load the sale.
      </p>
    );
  const detail = parsed.data;
  const [sale, audit] = await Promise.all([
    client.from("sales").select("shift_id, void_reason, voided_at").eq("id", id).single(),
    hasPermission(access.role, "audit.view")
      ? client
          .from("audit_logs")
          .select("id, action, created_at, table_name")
          .in("row_id", [id, ...detail.refunds.map((entry) => entry.id)])
          .order("created_at", { ascending: false })
          .limit(50)
      : null,
  ]);
  const shift = sale.data
    ? await client.from("shifts").select("status").eq("id", sale.data.shift_id).maybeSingle()
    : null;
  const canVoid =
    hasPermission(access.role, "sale.void") &&
    detail.status === "completed" &&
    shift?.data?.status === "open";
  const canRefund =
    hasPermission(access.role, "sale.refund") &&
    ["completed", "partially_refunded"].includes(detail.status);
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">
            {detail.receipt_no}
          </h1>
          <p className="text-sm text-muted-foreground">
            {detail.branch.name} · {detail.register.name} · {detail.cashier_name}
          </p>
          <p className="text-sm text-muted-foreground">
            {saleDate.format(new Date(detail.completed_at))} ·{" "}
            <span className="capitalize">{detail.status.replaceAll("_", " ")}</span>
          </p>
        </div>
        <Link
          href={`/receipts/${id}?print=1`}
          target="_blank"
          className={buttonVariants({ variant: "outline" })}
        >
          Reprint receipt
        </Link>
      </header>
      {sale.data?.void_reason && <p className="text-sm">Void reason · {sale.data.void_reason}</p>}
      <div className="rounded-xl border bg-card p-4">
        <h2 className="font-semibold">Items</h2>
        <ul className="mt-2 divide-y">
          {detail.lines.map((line) => (
            <li key={line.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
              <span>
                {line.product_name_snapshot} ·{" "}
                {line.qty ? `${line.qty} ${line.unit_name}` : `${line.base_qty} base units`}
              </span>
              <Total amount={line.line_total} />
            </li>
          ))}
        </ul>
        <p className="mt-2 border-t pt-2 font-semibold">
          Total <Total amount={detail.totals.grand_total} />
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Payments</h2>
          {detail.payments.map((entry) => (
            <p key={entry.id} className="flex justify-between gap-2 text-sm">
              {paymentLabels[entry.method]} <Total amount={entry.amount} />
            </p>
          ))}
        </section>
        {detail.discounts.length > 0 && (
          <section className="space-y-2 rounded-xl border bg-card p-4">
            <h2 className="font-semibold">Discounts</h2>
            {detail.discounts.map((entry) => (
              <p key={entry.id} className="flex justify-between gap-2 text-sm">
                <span className="capitalize">{entry.type}</span>
                <Total amount={entry.amount} />
              </p>
            ))}
          </section>
        )}
      </div>
      {!!detail.refunds.length && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Refunds</h2>
          {detail.refunds.map((entry) => (
            <div key={entry.id} className="flex flex-wrap justify-between gap-2 text-sm">
              <Link
                className="text-primary hover:underline"
                href={`/receipts/${id}?refund=${entry.id}`}
                target="_blank"
              >
                {entry.refund_no}
              </Link>
              <span>{entry.reason}</span>
              <Total amount={entry.amount} />
            </div>
          ))}
        </section>
      )}
      {audit && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Audit history</h2>
          {audit.error && (
            <p className="text-sm text-destructive">Could not load the audit history.</p>
          )}
          {(audit.data ?? []).map((entry) => (
            <p className="text-sm" key={entry.id}>
              {saleDate.format(new Date(entry.created_at))} · {entry.action} {entry.table_name}
            </p>
          ))}
        </section>
      )}
      {(canVoid || canRefund) && (
        <SaleDetailActions
          sale={id}
          canVoid={canVoid}
          canRefund={canRefund}
          needsPin={access.role !== "owner" && access.role !== "manager"}
        />
      )}
    </>
  );
}

export default function SalePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <section className="space-y-4">
      <Link href="/sales" className="text-sm text-primary hover:underline">
        Back to sales
      </Link>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading sale…
          </p>
        }
      >
        <Sale params={params} />
      </Suspense>
    </section>
  );
}
