"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { encodeEscpos, type PrintLine } from "./escpos";
import { choosePrinter, previousPrinter, sendToPrinter } from "./serial-printer";
import type { RegisterConfig } from "./settings-schema";
import { paymentLabels, paymentMethods } from "./terminal-schema";

const printData = z.object({
  receipt_no: z.string(),
  status: z.string(),
  completed_at: z.string(),
  cashier_name: z.string(),
  header_lines: z.array(z.string()),
  footer: z.string(),
  legal_text: z.string(),
  change_due: z.number(),
  branch: z.object({
    name: z.string(),
    address: z.string().nullable(),
    tax_id: z.string().nullable(),
  }),
  register: z.object({ name: z.string() }),
  totals: z.object({
    subtotal: z.number(),
    discount_total: z.number(),
    vat_exemption_amount: z.number(),
    grand_total: z.number(),
    vat_amount: z.number(),
    vatable_sales: z.number(),
    vat_exempt_sales: z.number(),
    zero_rated_sales: z.number(),
  }),
  lines: z.array(
    z.object({
      product_id: z.uuid(),
      product_name_snapshot: z.string(),
      unit_name: z.string(),
      rx_no: z.string().nullish(),
      pharmacist_name: z.string().nullish(),
      pharmacist_prc_no: z.string().nullish(),
      qty: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
    }),
  ),
  payments: z.array(
    z.object({
      method: z.enum(paymentMethods),
      amount: z.number(),
      reference_no: z.string().nullable(),
    }),
  ),
});

const money = (amount: number) => amount.toFixed(2);

function receiptLines(receipt: z.infer<typeof printData>): PrintLine[] {
  const lines: PrintLine[] = [
    { text: receipt.branch.name, align: "center", bold: true },
    ...[
      receipt.branch.address,
      receipt.branch.tax_id && `TIN ${receipt.branch.tax_id}`,
      ...receipt.header_lines,
    ].flatMap((text) => (text ? [{ text, align: "center" as const }] : [])),
    { text: receipt.receipt_no, bold: true },
    {
      text: new Intl.DateTimeFormat("en-PH", { dateStyle: "short", timeStyle: "short" }).format(
        new Date(receipt.completed_at),
      ),
    },
    { text: `${receipt.register.name} / ${receipt.cashier_name}` },
  ];
  if (receipt.status === "voided") lines.push({ text: "VOID", align: "center", bold: true });
  const groups = new Map<
    string,
    { name: string; unit: string; qty: number; total: number; price: number; clinical: string[] }
  >();
  for (const item of receipt.lines) {
    const clinical = [
      item.rx_no && `Rx ${item.rx_no}`,
      item.pharmacist_name && `Pharmacist ${item.pharmacist_name}`,
      item.pharmacist_prc_no && `PRC ${item.pharmacist_prc_no}`,
    ].filter((value): value is string => Boolean(value));
    const key = JSON.stringify([item.product_id, item.unit_name, item.unit_price, clinical]);
    const prior = groups.get(key);
    if (prior) {
      prior.qty += item.qty;
      prior.total += item.line_total;
    } else
      groups.set(key, {
        name: item.product_name_snapshot,
        unit: item.unit_name,
        qty: item.qty,
        total: item.line_total,
        price: item.unit_price,
        clinical,
      });
  }
  for (const item of groups.values()) {
    lines.push({ text: item.name }, ...item.clinical.map((text) => ({ text })), {
      text: `${item.qty} ${item.unit} x ${money(item.price)}   ${money(item.total)}`,
    });
  }
  const { totals } = receipt;
  lines.push(
    { text: `Subtotal ${money(totals.subtotal)}` },
    { text: `Discounts ${money(totals.discount_total)}` },
    { text: `VAT exemption ${money(totals.vat_exemption_amount)}` },
    { text: `TOTAL ${money(totals.grand_total)}`, bold: true },
    { text: `VATable sales ${money(totals.vatable_sales)}` },
    { text: `VAT-exempt sales ${money(totals.vat_exempt_sales)}` },
    { text: `Zero-rated sales ${money(totals.zero_rated_sales)}` },
    { text: `VAT ${money(totals.vat_amount)}` },
  );
  for (const payment of receipt.payments) {
    lines.push({ text: `${paymentLabels[payment.method]} ${money(payment.amount)}` });
    if (payment.reference_no) lines.push({ text: `Ref. ${payment.reference_no}` });
  }
  lines.push({ text: `Change ${money(receipt.change_due)}`, bold: true });
  if (receipt.footer) lines.push({ text: receipt.footer, align: "center" });
  if (receipt.legal_text) lines.push({ text: receipt.legal_text, align: "center" });
  return lines;
}

function browserPrint(sale: string, width: 58 | 80) {
  const frame = document.createElement("iframe");
  frame.title = "Receipt print";
  frame.className = "pointer-events-none fixed start-0 top-0 size-px opacity-0";
  frame.src = `/receipts/${sale}?w=${width}&print=1`;
  document.body.append(frame);
  window.setTimeout(() => frame.remove(), 60_000);
}

export function ReceiptPrinter({
  sale,
  scope,
  config,
}: {
  sale: string;
  scope: string;
  config: RegisterConfig;
}) {
  const [busy, setBusy] = useState(false);
  const [fallback, setFallback] = useState(false);
  const active = useRef(false);
  const autoStarted = useRef(false);
  const drawerAttempted = useRef(false);
  const port = useRef<Awaited<ReturnType<typeof previousPrinter>>>(undefined);

  async function print(manual: boolean) {
    if (active.current) return;
    if (config.print_mode !== "escpos_serial") {
      browserPrint(sale, config.paper_width);
      return;
    }
    active.current = true;
    setBusy(true);
    setFallback(false);
    try {
      const selected =
        port.current ?? (manual ? await choosePrinter(scope) : await previousPrinter(scope));
      if (!selected) throw new Error("No authorized serial printer");
      port.current = selected;
      const client = createClient();
      const { data, error } = await client.rpc("get_receipt", { p_sale_id: sale });
      const parsed = printData.safeParse(data);
      if (error || !parsed.success) throw new Error("Receipt was not available");
      const drawer =
        !drawerAttempted.current &&
        config.open_drawer_on_cash &&
        parsed.data.status === "completed" &&
        parsed.data.payments.some((payment) => payment.method === "cash");
      if (drawer) drawerAttempted.current = true;
      await sendToPrinter(
        selected,
        encodeEscpos(receiptLines(parsed.data), config.paper_width, drawer),
      );
    } catch {
      port.current = undefined;
      setFallback(true);
      browserPrint(sale, config.paper_width);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const autoPrint = useEffectEvent(() => void print(false));
  useEffect(() => {
    if (config.auto_print && config.print_mode !== "none" && !autoStarted.current) {
      autoStarted.current = true;
      autoPrint();
    } else if (config.print_mode === "escpos_serial") {
      void previousPrinter(scope).then(
        (printer) => {
          if (printer) port.current = printer;
        },
        () => {},
      );
    }
  }, [scope, config.auto_print, config.print_mode]);
  return (
    <div className="space-y-1">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void print(true)}>
        {busy ? "Printing…" : "Print receipt"}
      </Button>
      {fallback && (
        <p role="status" className="text-xs text-muted-foreground">
          Using browser print.
        </p>
      )}
    </div>
  );
}

export function TestPrinter({ scope, config }: { scope: string; config: RegisterConfig }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  function browserTest() {
    const popup = window.open("", "_blank", "popup,width=400,height=320");
    if (!popup) {
      setMessage("Allow pop-ups to print the test receipt.");
      return;
    }
    const text = popup.document.createElement("pre");
    text.textContent = `1stmed printer test\nPaper width: ${config.paper_width} mm`;
    popup.document.body.append(text);
    popup.print();
  }
  async function print() {
    if (config.print_mode !== "escpos_serial") {
      browserTest();
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const chosen = await choosePrinter(scope);
      if (!chosen) {
        setMessage("Web Serial is unavailable. Use browser print to test.");
        return;
      }
      await sendToPrinter(
        chosen,
        encodeEscpos(
          [
            { text: "1stmed printer test", bold: true, align: "center" },
            { text: `Paper width: ${config.paper_width} mm` },
          ],
          config.paper_width,
        ),
      );
      setMessage("Test receipt sent.");
    } catch {
      setMessage("Could not print to the serial printer.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant="outline"
        disabled={busy || config.print_mode === "none"}
        onClick={() => void print()}
      >
        Test print
      </Button>
      {message && (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      )}
    </div>
  );
}
