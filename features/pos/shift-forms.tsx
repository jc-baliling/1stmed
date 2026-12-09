"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import {
  ActionFeedback,
  fieldClassName,
  labelClassName,
  useAdminAction,
} from "@/features/admin/components/action-feedback";
import {
  closeShiftAction,
  discardHeldCartAction,
  openShiftAction,
  recordCashAction,
} from "./shift-actions";
import { denominationTotal, denominations } from "./shift-schema";

export function OpenShiftForm({
  branch,
  registers,
}: {
  branch: string;
  registers: { id: string; name: string }[];
}) {
  const [state, action, pending] = useAdminAction(openShiftAction);
  return (
    <form action={action} className="max-w-xl space-y-4 rounded-xl border bg-card p-5">
      <input type="hidden" name="branch" value={branch} />
      <label className={labelClassName}>
        Register
        <select className={fieldClassName} name="register" required defaultValue="">
          <option value="">Choose a register</option>
          {registers.map((register) => (
            <option key={register.id} value={register.id}>
              {register.name}
            </option>
          ))}
        </select>
      </label>
      <label className={labelClassName}>
        Opening cash (PHP)
        <input
          className={fieldClassName}
          name="opening"
          inputMode="decimal"
          defaultValue="0.00"
          required
        />
      </label>
      <ActionFeedback state={state} />
      <Button type="submit" size="lg" disabled={pending || registers.length === 0}>
        {pending ? "Opening…" : "Open shift"}
      </Button>
    </form>
  );
}

export function CashMovementForm({ shift }: { shift: string }) {
  const [state, action, pending] = useAdminAction(recordCashAction);
  return (
    <details className="max-w-xl rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-medium">Record cash movement</summary>
      <form action={action} className="mt-4 space-y-4">
        <input type="hidden" name="shift" value={shift} />
        <label className={labelClassName}>
          Type
          <select name="type" className={fieldClassName}>
            <option value="pay_in">Pay in</option>
            <option value="pay_out">Pay out</option>
            <option value="drop">Cash drop</option>
          </select>
        </label>
        <label className={labelClassName}>
          Amount (PHP)
          <input className={fieldClassName} name="amount" inputMode="decimal" required />
        </label>
        <label className={labelClassName}>
          Reason
          <input className={fieldClassName} name="reason" maxLength={1000} required />
        </label>
        <ActionFeedback state={state} />
        <Button type="submit" disabled={pending}>
          {pending ? "Recording…" : "Record movement"}
        </Button>
      </form>
    </details>
  );
}

export function CloseShiftForm({ shift }: { shift: string }) {
  const [state, action, pending] = useAdminAction(closeShiftAction);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const total = denominationTotal(
    Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Number(value)])),
  );
  return (
    <form action={action} className="max-w-3xl space-y-4 rounded-xl border bg-card p-5">
      <input type="hidden" name="shift" value={shift} />
      <fieldset>
        <legend className="mb-2 font-medium">Count each denomination</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {denominations.map((amount) => (
            <label key={amount} className={labelClassName}>
              <Money amountInCentavos={amount * 100} currency="PHP" locale="en-PH" />
              <input
                className={fieldClassName}
                name={`count_${amount}`}
                type="number"
                inputMode="numeric"
                min={0}
                max={2147483647}
                step={1}
                placeholder="0"
                value={counts[String(amount)] ?? ""}
                onChange={(event) => setCounts({ ...counts, [String(amount)]: event.target.value })}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <p className="font-medium">
        Counted cash <Money amountInCentavos={total} currency="PHP" locale="en-PH" />
      </p>
      <label className={labelClassName}>
        Notes
        <textarea className={`${fieldClassName} py-2`} name="notes" maxLength={2000} />
      </label>
      <ActionFeedback state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? "Closing…" : "Submit count and close shift"}
      </Button>
    </form>
  );
}

export function PrintShiftButton() {
  return (
    <Button type="button" variant="outline" onClick={() => window.print()}>
      Print Z-report
    </Button>
  );
}

export function DiscardHeldCartForm({ id, label }: { id: string; label: string | null }) {
  const [state, action, pending] = useAdminAction(discardHeldCartAction);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm("Discard this held cart?")) event.preventDefault();
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <input type="hidden" name="cart" value={id} />
      <span className="text-sm">{label || "Unlabeled held cart"}</span>
      <Button type="submit" variant="destructive" disabled={pending}>
        Discard
      </Button>
      <ActionFeedback state={state} />
    </form>
  );
}
