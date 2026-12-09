import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { Money } from "@/components/ui/money";
import { ReceiptPrint } from "@/features/pos/receipt-print";
import { paymentLabels, paymentMethods } from "@/features/pos/terminal-schema";
import { requirePermission } from "@/lib/auth/access";
import { toCentavos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { isNamedTimeZone } from "@/lib/time-zone";
import styles from "./receipt.module.css";

const receiptSchema = z.object({
  receipt_no: z.string(),
  status: z.string(),
  completed_at: z.string(),
  cashier_name: z.string(),
  change_due: z.number(),
  amount_paid: z.number(),
  branch: z.object({
    name: z.string(),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    tax_id: z.string().nullable(),
    license_no: z.string().nullable(),
    timezone: z.string(),
  }),
  register: z.object({ name: z.string() }),
  header_lines: z.array(z.string()),
  footer: z.string(),
  legal_text: z.string(),
  totals: z.object({
    subtotal: z.number(),
    grand_total: z.number(),
    discount_total: z.number(),
    vat_exemption_amount: z.number(),
    vatable_sales: z.number(),
    vat_exempt_sales: z.number(),
    zero_rated_sales: z.number(),
    vat_amount: z.number(),
  }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      product_name_snapshot: z.string(),
      unit_name: z.string(),
      rx_no: z.string().nullish(),
      pharmacist_name: z.string().nullish(),
      pharmacist_prc_no: z.string().nullish(),
      qty: z.number(),
      product_id: z.uuid(),
      base_qty: z.number(),
      conversion_factor: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
    }),
  ),
  payments: z.array(
    z.object({
      id: z.uuid(),
      method: z.enum(paymentMethods),
      amount: z.number(),
      reference_no: z.string().nullable(),
    }),
  ),
  discounts: z.array(
    z.object({ id: z.uuid(), type: z.enum(["senior", "pwd", "manual"]), amount: z.number() }),
  ),
  refunds: z.array(
    z.object({
      id: z.uuid(),
      refund_no: z.string(),
      reason: z.string(),
      method: z.enum(paymentMethods),
      amount: z.number(),
      created_at: z.string(),
      items: z.array(
        z.object({
          id: z.uuid(),
          sale_item_id: z.uuid(),
          base_qty: z.number(),
          amount: z.number(),
          restocked: z.boolean(),
        }),
      ),
    }),
  ),
});

type Props = {
  params: Promise<{ saleId: string }>;
  searchParams: Promise<{ w?: string; print?: string; refund?: string }>;
};

function Cash({ amount }: { amount: number }) {
  return <Money amountInCentavos={toCentavos(amount)} currency="PHP" locale="en-PH" />;
}

async function Receipt({ params, searchParams }: Props) {
  const [{ saleId }, search] = await Promise.all([
    params,
    searchParams,
    requirePermission("sale.read"),
  ]);
  if (!z.uuid().safeParse(saleId).success) notFound();
  const client = await createClient();
  const response = await client.rpc("get_receipt", { p_sale_id: saleId });
  if (response.error?.code === "42501") notFound();
  const parsed = receiptSchema.safeParse(response.data);
  if (response.error || !parsed.success)
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        Could not load this receipt.
      </p>
    );
  const receipt = parsed.data;
  const { branch, totals } = receipt;
  const width = search.w === "58" ? 58 : 80;
  const paper = width === 58 ? styles.paper58 : styles.paper80;
  const formatter = new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: isNamedTimeZone(branch.timezone) ? branch.timezone : "Asia/Manila",
  });
  if (search.refund) {
    const refund = receipt.refunds.find((entry) => entry.id === search.refund);
    if (!refund) notFound();
    return (
      <main
        className={`${paper} m-auto space-y-3 p-3 font-mono text-xs print:m-0 print:p-2 print:text-black`}
      >
        <header className="text-center">
          <h1 className="text-sm font-bold">{branch.name}</h1>
          {branch.address && <p>{branch.address}</p>}
          <p className="font-bold">Refund slip</p>
        </header>
        <div>
          <p>
            {refund.refund_no} · {formatter.format(new Date(refund.created_at))}
          </p>
          <p>Original receipt {receipt.receipt_no}</p>
          <p>{refund.reason}</p>
        </div>
        <ul className="space-y-1 border-y border-dashed py-2">
          {refund.items.map((item) => (
            <li key={item.id}>
              <p>
                {receipt.lines.find((line) => line.id === item.sale_item_id)
                  ?.product_name_snapshot ?? "Returned item"}
              </p>
              <div className="flex justify-between gap-2">
                <span>{item.base_qty} base units</span>
                <Cash amount={item.amount} />
              </div>
            </li>
          ))}
        </ul>
        <p className="flex justify-between gap-2 font-bold">
          <span>{paymentLabels[refund.method]} refund</span>
          <Cash amount={refund.amount} />
        </p>
        <ReceiptPrint auto={search.print === "1"} />
      </main>
    );
  }
  const sold = new Map<
    string,
    {
      name: string;
      unit: string;
      price: number;
      quantity: number;
      total: number;
      clinical: string[];
    }
  >();
  for (const line of receipt.lines) {
    const clinical = [
      line.rx_no && `Rx ${line.rx_no}`,
      line.pharmacist_name && `Pharmacist ${line.pharmacist_name}`,
      line.pharmacist_prc_no && `PRC ${line.pharmacist_prc_no}`,
    ].filter((value): value is string => Boolean(value));
    const key = JSON.stringify([
      line.product_id,
      line.unit_name,
      line.unit_price,
      line.conversion_factor,
      clinical,
    ]);
    const group = sold.get(key);
    if (group) {
      group.quantity += line.qty;
      group.total += line.line_total;
    } else
      sold.set(key, {
        name: line.product_name_snapshot,
        unit: line.unit_name,
        price: line.unit_price,
        quantity: line.qty,
        total: line.line_total,
        clinical,
      });
  }
  const summary = [
    ["Subtotal", totals.subtotal],
    ["VAT exemption", totals.vat_exemption_amount],
    ["Discounts", totals.discount_total],
    ["Total", totals.grand_total],
    ["VATable sales", totals.vatable_sales],
    ["VAT-exempt sales", totals.vat_exempt_sales],
    ["Zero-rated sales", totals.zero_rated_sales],
    ["VAT", totals.vat_amount],
    ["Amount paid", receipt.amount_paid],
    ["Change", receipt.change_due],
  ] as const;
  const date = formatter.format(new Date(receipt.completed_at));
  return (
    <main
      className={`${paper} m-auto space-y-3 p-3 font-mono text-xs print:m-0 print:p-2 print:text-black`}
    >
      <header className="space-y-1 text-center">
        <h1 className="text-sm font-bold">{branch.name}</h1>
        {[
          branch.address,
          branch.phone,
          branch.tax_id && `TIN ${branch.tax_id}`,
          branch.license_no && `License ${branch.license_no}`,
          ...receipt.header_lines,
        ]
          .filter(Boolean)
          .map((text, index) => (
            <p key={index}>{text}</p>
          ))}
      </header>
      {receipt.status === "voided" && <p className="text-center text-lg font-bold">VOID</p>}
      <div>
        <p className="font-bold">{receipt.receipt_no}</p>
        <p>{date}</p>
        <p>
          {receipt.register.name} · {receipt.cashier_name}
        </p>
      </div>
      <ul className="space-y-2 border-y border-dashed py-2">
        {[...sold].map(([key, line]) => (
          <li key={key}>
            <p>{line.name}</p>
            {line.clinical.map((detail) => (
              <p key={detail}>{detail}</p>
            ))}
            <div className="flex justify-between gap-2">
              <span>
                {line.quantity} {line.unit} × <Cash amount={line.price} />
              </span>
              <Cash amount={line.total} />
            </div>
          </li>
        ))}
      </ul>
      <dl className="space-y-1">
        {summary.map(([label, amount]) => (
          <div
            className={`flex justify-between gap-2 ${label === "Total" ? "text-sm font-bold" : ""}`}
            key={label}
          >
            <dt>{label}</dt>
            <dd>
              <Cash amount={amount} />
            </dd>
          </div>
        ))}
      </dl>
      {receipt.discounts.length > 0 && (
        <ul className="space-y-1 border-t border-dashed pt-2">
          {receipt.discounts.map((discount) => (
            <li className="flex justify-between gap-2" key={discount.id}>
              <span>
                {{ senior: "Senior", pwd: "PWD", manual: "Manual discount" }[discount.type]}
              </span>
              <Cash amount={discount.amount} />
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-1 border-t border-dashed pt-2">
        {receipt.payments.map((payment) => (
          <li key={payment.id}>
            <div className="flex justify-between gap-2">
              <span>{paymentLabels[payment.method]}</span>
              <Cash amount={payment.amount} />
            </div>
            {payment.reference_no && <p className="break-all">Ref. {payment.reference_no}</p>}
          </li>
        ))}
      </ul>
      {receipt.footer && <p className="whitespace-pre-wrap text-center">{receipt.footer}</p>}
      {receipt.legal_text && (
        <p className="whitespace-pre-wrap text-center">{receipt.legal_text}</p>
      )}
      <ReceiptPrint auto={search.print === "1"} />
    </main>
  );
}

export default function ReceiptPage(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-4 text-sm">
          Loading receipt…
        </p>
      }
    >
      <Receipt {...props} />
    </Suspense>
  );
}
