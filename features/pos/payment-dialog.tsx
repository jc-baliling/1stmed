"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { toCentavos } from "@/lib/money";
import {
  completeSale,
  listSaleApprovers,
  previewCart,
  recoverSaleAttempt,
} from "./terminal-actions";
import { TerminalDialog } from "./terminal-dialog";
import {
  paymentLabels,
  paymentMethods,
  saleActionForm,
  type CartPayload,
  type CompletedSale,
  type CheckoutPayload,
  type PaymentMethod,
  type SalePayment,
} from "./terminal-schema";

export function PosMoney({ value }: { value: number }) {
  return <Money amountInCentavos={value} currency="PHP" locale="en-PH" />;
}

const currencyInput = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm";
const amountPattern = /^\d{1,10}(?:\.\d{1,2})?$/u;

export function PaymentDialog({
  payload,
  localTotal,
  register,
  attempt,
  recover,
  onClose,
  onSale,
  clinical,
}: {
  payload: CartPayload;
  localTotal: number;
  register: string;
  attempt: string;
  recover: boolean;
  onClose(): void;
  onSale(sale: CompletedSale): void;
  clinical?: Pick<CheckoutPayload, "pharmacist" | "counseling_done" | "controlled">;
}) {
  const [total, setTotal] = useState<number | null>(null);
  const [warning, setWarning] = useState("");
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);
  const [approvers, setApprovers] = useState<{ user_id: string; full_name: string }[]>([]);
  const [approverId, setApproverId] = useState("");
  const [pin, setPin] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [payments, setPayments] = useState<SalePayment[]>([]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const submitting = useRef(false);
  const restored = useEffectEvent(onSale);

  useEffect(() => {
    let active = true;
    async function quote() {
      try {
        if (recover) {
          const prior = await recoverSaleAttempt(attempt, register, payload.branch_id);
          if (!active) return;
          if (prior) {
            restored(prior);
            return;
          }
        }
        const result = await previewCart(saleActionForm(payload));
        if (!active) return;
        if (result.ok) {
          setTotal(toCentavos(result.totals.grand_total));
          if (result.warnings.some((item) => item.code === "near_expiry"))
            setWarning("One or more available batches are near expiry.");
        } else if (result.code === "discount_cap_exceeded") {
          setNeedsApproval(true);
          const staff = await listSaleApprovers();
          if (!active) return;
          setApprovers(staff);
          setTotal(localTotal);
          if (!staff.length) setMessage("No manager or owner PIN is available for approval.");
        } else {
          setMessage(result.message);
          setQuoteFailed(true);
        }
      } catch {
        if (active) {
          setMessage("Could not load the server price. Reopen payment to retry.");
          setQuoteFailed(true);
        }
      }
    }
    void quote();
    return () => {
      active = false;
    };
  }, [payload, localTotal, attempt, register, recover]);

  const applied = payments.reduce((sum, payment) => sum + toCentavos(payment.amount), 0);
  const remaining = Math.max(0, (total ?? 0) - applied);
  const change = payments.reduce(
    (sum, payment) =>
      sum +
      (payment.tendered === null ? 0 : toCentavos(payment.tendered) - toCentavos(payment.amount)),
    0,
  );
  const approvedInput = !needsApproval || (!!approverId && /^[0-9]{4,8}$/u.test(pin));
  const disabled = total === null || pending || uncertain;

  function addPayment(value: number, chosen: PaymentMethod, ref: string | null) {
    if (disabled || remaining === 0 || payments.length >= 20) return;
    if (!Number.isSafeInteger(value) || value <= 0 || (chosen !== "cash" && value > remaining)) {
      setMessage("Enter a positive payment within the balance. Cash may exceed the balance.");
      return;
    }
    if (chosen !== "cash" && !ref?.trim()) {
      setMessage("Enter the payment reference.");
      return;
    }
    setPayments([
      ...payments,
      {
        method: chosen,
        amount: Math.min(remaining, value) / 100,
        tendered: chosen === "cash" ? value / 100 : null,
        reference_no: chosen === "cash" ? null : ref!.trim(),
      },
    ]);
    setMessage("");
    setAmount("");
    setReference("");
  }

  async function finish() {
    if (submitting.current || total === null || remaining !== 0 || !approvedInput) return;
    submitting.current = true;
    setPending(true);
    setMessage("");
    try {
      const result = await completeSale(
        saleActionForm({
          ...payload,
          ...clinical,
          payments,
          approver: needsApproval ? { user_id: approverId, pin } : undefined,
        }),
        attempt,
        register,
      );
      if (result.ok) {
        onSale(result.sale);
      } else {
        const retry =
          result.code === "unknown_checkout_result" ||
          ["", "Failed to fetch", "fetch failed"].includes(result.code);
        setUncertain(retry);
        if (!retry) setPin("");
        setMessage(result.message);
      }
    } catch {
      setUncertain(true);
      setMessage("The sale result is unknown. Retry this checkout to recover the original result.");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <TerminalDialog
      title="Payment"
      onClose={() => {
        if (!submitting.current && !uncertain) onClose();
      }}
    >
      <div className="space-y-4">
        {total === null ? (
          !quoteFailed && (
            <p role="status" className="text-sm text-muted-foreground">
              Checking the server price…
            </p>
          )
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted/60 p-3 text-sm">
              <p>
                Total{" "}
                <strong className="block">
                  <PosMoney value={total} />
                </strong>
              </p>
              <p>
                Remaining{" "}
                <strong className="block">
                  <PosMoney value={remaining} />
                </strong>
              </p>
              <p>
                Change{" "}
                <strong className="block">
                  <PosMoney value={change} />
                </strong>
              </p>
            </div>
            {!needsApproval && total !== localTotal && (
              <p role="status" className="rounded-lg border p-3 text-sm">
                The server updated the total. Cart preview <PosMoney value={localTotal} />. Amount
                due <PosMoney value={total} />.
              </p>
            )}
            {warning && <p className="text-sm text-warning-700 dark:text-warning-300">{warning}</p>}
            {needsApproval && (
              <fieldset className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                <legend className="px-1 text-sm font-medium">Manager approval</legend>
                <p className="text-sm text-muted-foreground sm:col-span-2">
                  This total is provisional. Checkout verifies the approval and final amount.
                </p>
                <label className="grid gap-1 text-sm">
                  Approver
                  <select
                    className={currencyInput}
                    value={approverId}
                    disabled={disabled}
                    onChange={(event) => setApproverId(event.target.value)}
                  >
                    <option value="">Choose an approver</option>
                    {approvers.map((person) => (
                      <option key={person.user_id} value={person.user_id}>
                        {person.full_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-sm">
                  Manager PIN
                  <input
                    className={currencyInput}
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={pin}
                    maxLength={8}
                    disabled={disabled}
                    onChange={(event) => setPin(event.target.value)}
                  />
                </label>
              </fieldset>
            )}
            {payments.length > 0 && (
              <ul className="divide-y rounded-lg border text-sm">
                {payments.map((payment, index) => (
                  <li key={index} className="flex items-center justify-between gap-2 p-2">
                    <span>
                      {paymentLabels[payment.method]} ·{" "}
                      <PosMoney value={toCentavos(payment.amount)} />
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() =>
                        setPayments(payments.filter((_, position) => position !== index))
                      }
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {remaining > 0 && (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => addPayment(remaining, "cash", null)}
                  >
                    Exact cash
                  </Button>
                  {[50, 100, 200, 500, 1000]
                    .map((bill) => bill * 100)
                    .filter((bill) => bill > remaining)
                    .map((bill) => (
                      <Button
                        key={bill}
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => addPayment(bill, "cash", null)}
                      >
                        <PosMoney value={bill} />
                      </Button>
                    ))}
                </div>
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    addPayment(
                      amountPattern.test(amount.trim()) ? toCentavos(Number(amount)) : 0,
                      method,
                      reference,
                    );
                  }}
                >
                  <label className="grid flex-1 gap-1 text-sm">
                    Method
                    <select
                      className={currencyInput}
                      value={method}
                      disabled={disabled}
                      onChange={(event) => setMethod(event.target.value as PaymentMethod)}
                    >
                      {paymentMethods.map((key) => (
                        <option key={key} value={key}>
                          {paymentLabels[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid flex-1 gap-1 text-sm">
                    {method === "cash" ? "Cash given" : "Amount"}
                    <input
                      className={currencyInput}
                      inputMode="decimal"
                      value={amount}
                      required
                      disabled={disabled}
                      onChange={(event) => setAmount(event.target.value)}
                    />
                  </label>
                  {method !== "cash" && (
                    <label className="grid flex-1 gap-1 text-sm">
                      Reference
                      <input
                        className={currencyInput}
                        value={reference}
                        required
                        maxLength={200}
                        disabled={disabled}
                        onChange={(event) => setReference(event.target.value)}
                      />
                    </label>
                  )}
                  <Button type="submit" variant="outline" size="lg" disabled={disabled}>
                    Add payment
                  </Button>
                </form>
              </>
            )}
          </>
        )}
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={pending || uncertain} onClick={onClose}>
            Back
          </Button>
          <Button
            type="button"
            size="lg"
            disabled={total === null || remaining !== 0 || pending || !approvedInput}
            onClick={() => void finish()}
          >
            {pending ? "Completing…" : uncertain ? "Retry checkout" : "Complete sale"}
          </Button>
        </div>
      </div>
    </TerminalDialog>
  );
}
