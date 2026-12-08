"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { adjustStockAction } from "@/features/inventory/actions";
import type { BatchRow } from "@/features/inventory/queries";

const fieldClass = "h-10 rounded-lg border border-border bg-background px-3 text-sm";
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export function AdjustmentDialog({
  batch,
  threshold,
  canApprove,
  writeOff = false,
}: {
  batch: Pick<BatchRow, "id" | "batch_no" | "brand_name" | "cost_price" | "quantity">;
  threshold: number | null;
  canApprove: boolean;
  writeOff?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [result, act, pending] = useActionState(adjustStockAction, null);
  const [delta, setDelta] = useState(writeOff ? String(-batch.quantity) : "");
  const estimatedCentavos = Math.abs(Number(delta)) * Math.round(batch.cost_price * 100);
  const showEstimate = delta !== "" && Number.isSafeInteger(estimatedCentavos);
  const needsApproval =
    !canApprove &&
    threshold !== null &&
    showEstimate &&
    estimatedCentavos > Math.round(threshold * 100);

  useEffect(() => {
    if (result?.ok) dialog.current?.close();
  }, [result]);

  return (
    <>
      <Button
        variant={writeOff ? "destructive" : "outline"}
        size="sm"
        type="button"
        onClick={() => {
          setDelta(writeOff ? String(-batch.quantity) : "");
          dialog.current?.showModal();
        }}
      >
        {writeOff ? "Write off" : "Adjust"}
      </Button>
      {result?.ok && (
        <p role="status" className="mt-2 text-xs text-success-700 dark:text-success-300">
          Stock updated.
        </p>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={title}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-border bg-card p-6 text-card-foreground shadow-theme-xl backdrop:bg-gray-950/60"
      >
        <h2 id={title} className="font-heading text-lg font-semibold">
          {writeOff ? "Write off expired stock" : "Adjust stock"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {batch.brand_name} · Batch {batch.batch_no} · {batch.quantity} on hand
        </p>
        <form action={act} className="mt-5 grid gap-4">
          <input type="hidden" name="batchId" value={batch.id} />
          {writeOff ? (
            <input type="hidden" name="type" value="expiry_writeoff" />
          ) : (
            <label className="grid gap-1.5 text-sm font-medium">
              Type
              <select className={fieldClass} name="type">
                <option value="adjustment">Adjustment</option>
                <option value="damage">Damage</option>
                <option value="expiry_writeoff">Expiry write-off</option>
              </select>
            </label>
          )}
          <label className="grid gap-1.5 text-sm font-medium">
            Quantity change
            <input
              className={fieldClass}
              name="delta"
              type="number"
              step="1"
              required
              min={-batch.quantity}
              readOnly={writeOff}
              value={delta}
              onChange={(event) => setDelta(event.target.value)}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Reason
            <textarea
              className="min-h-20 rounded-lg border border-border bg-background p-3 text-sm"
              name="reason"
              required
              minLength={3}
              maxLength={500}
              defaultValue={writeOff ? "Expired stock write-off" : ""}
            />
          </label>
          {showEstimate && (
            <p className="text-sm text-muted-foreground">
              Estimated value {money.format(estimatedCentavos / 100)}
            </p>
          )}
          {needsApproval && (
            <p role="status" className="text-sm text-warning-700 dark:text-warning-300">
              Needs manager approval.
            </p>
          )}
          {result && !result.ok && (
            <p role="alert" className="text-sm text-error-700 dark:text-error-300">
              {result.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={writeOff ? "destructive" : "default"}
              disabled={pending || needsApproval}
            >
              {pending ? "Saving…" : writeOff ? "Confirm write-off" : "Save adjustment"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
