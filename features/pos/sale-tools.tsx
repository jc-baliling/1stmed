"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { PosMoney } from "./payment-dialog";
import {
  holdSaleCart,
  listHeldCarts,
  listSaleApprovers,
  recentSales,
  refundOptions,
  resumeSaleCart,
  reverseSale,
} from "./terminal-actions";
import { TerminalDialog } from "./terminal-dialog";
import {
  heldPayload,
  paymentLabels,
  paymentMethods,
  saleActionForm,
  type HeldPayload,
} from "./terminal-schema";
import { toCentavos } from "@/lib/money";

const field = "h-9 rounded-lg border border-border bg-background px-3 text-sm";
const shortTime = new Intl.DateTimeFormat("en-PH", { timeStyle: "short" });

export function HoldCartDialog({
  cart,
  register,
  onClose,
  onHeld,
}: {
  cart: HeldPayload;
  register: string;
  onClose(): void;
  onHeld(): void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <TerminalDialog
      title="Hold cart"
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <form
        className="space-y-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending.current) return;
          const form = new FormData(event.currentTarget);
          pending.current = true;
          setBusy(true);
          setError("");
          try {
            const result = await holdSaleCart(cart, register, String(form.get("label") ?? ""));
            if (result.ok) onHeld();
            else setError(result.message);
          } catch {
            setError("Could not confirm that this cart was held.");
          } finally {
            pending.current = false;
            setBusy(false);
          }
        }}
      >
        <label className="grid gap-1 text-sm">
          Label (optional)
          <input className={field} name="label" maxLength={120} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Holding…" : "Hold cart"}
          </Button>
        </div>
      </form>
    </TerminalDialog>
  );
}

type HeldCart = Awaited<ReturnType<typeof listHeldCarts>>[number];
function ageLabel(timestamp: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60_000));
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d ago`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${minutes}m ago`;
}

export function HeldCartsDialog({
  branch,
  hasCurrent,
  validate,
  onClose,
  onResume,
}: {
  branch: string;
  hasCurrent: boolean;
  validate(cart: HeldPayload): boolean;
  onClose(): void;
  onResume(id: string, cart: HeldPayload): void;
}) {
  const [now, setNow] = useState(0);
  const [rows, setRows] = useState<HeldCart[] | null>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void listHeldCarts(branch).then(
      (carts) => {
        if (active) {
          setNow(Date.now());
          setRows(carts);
        }
      },
      () => {
        if (active) {
          setRows([]);
          setError("Could not load held carts.");
        }
      },
    );
    return () => {
      active = false;
    };
  }, [branch]);
  async function resume(row: HeldCart) {
    if (pending.current) return;
    const cart = heldPayload.safeParse(row.payload);
    if (!cart.success || !validate(cart.data)) {
      setError("Some saved products or units are unavailable in the current catalog.");
      return;
    }
    if (hasCurrent) {
      setError("Hold or clear the current cart before resuming another.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await resumeSaleCart(row.id);
      if (result.ok) onResume(row.id, result.cart);
      else setError(result.message);
    } catch {
      setError("Could not confirm that this cart was resumed.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <TerminalDialog
      title="Held carts"
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <div className="space-y-3">
        {!rows && (
          <p role="status" className="text-sm">
            Loading held carts…
          </p>
        )}
        {rows?.length === 0 && !error && (
          <p className="text-sm text-muted-foreground">No held carts.</p>
        )}
        {rows?.map((row) => (
          <article
            key={row.id}
            className="flex items-center justify-between gap-3 rounded-lg border p-3"
          >
            <div>
              <p className="text-sm font-medium">{row.label || "Unlabeled cart"}</p>
              <p
                className={`text-xs ${now - Date.parse(row.created_at) >= 86_400_000 ? "text-warning-700 dark:text-warning-300" : "text-muted-foreground"}`}
              >
                {ageLabel(row.created_at, now)}
                {now - Date.parse(row.created_at) >= 86_400_000 && " · Older than 24 hours"}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void resume(row)}
            >
              Resume
            </Button>
          </article>
        ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </div>
    </TerminalDialog>
  );
}

type SaleRow = Awaited<ReturnType<typeof recentSales>>[number];

export function SaleReversalForm({
  sale,
  mode,
  needsPin,
  onDone,
  onCancel,
}: {
  sale: string;
  mode: "void" | "refund";
  needsPin: boolean;
  onDone(refundId?: string): void;
  onCancel(): void;
}) {
  const [staff, setStaff] = useState<Awaited<ReturnType<typeof listSaleApprovers>>>([]);
  const [items, setItems] = useState<Awaited<ReturnType<typeof refundOptions>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    void Promise.all([
      needsPin ? listSaleApprovers() : [],
      mode === "refund" ? refundOptions(sale) : [],
    ]).then(
      ([people, rows]) => {
        if (active) {
          setStaff(people);
          setItems(rows);
        }
      },
      () => {
        if (active) setError("Could not load the reversal options.");
      },
    );
    return () => {
      active = false;
    };
  }, [sale, mode, needsPin]);
  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending.current) return;
        const form = new FormData(event.currentTarget);
        const selection = items?.flatMap((item) => {
          const amount = Number(form.get(item.id));
          return amount > 0 ? [{ sale_item_id: item.id, base_qty: amount }] : [];
        });
        pending.current = true;
        setBusy(true);
        setError("");
        try {
          const result = await reverseSale(
            saleActionForm({
              mode,
              sale,
              reason: form.get("reason"),
              method: mode === "refund" ? form.get("method") : undefined,
              items: selection,
              approver: needsPin ? { id: form.get("manager"), pin: form.get("pin") } : undefined,
            }),
          );
          if (result.ok) onDone(result.refundId);
          else setError(result.message);
        } catch {
          setError("The result is unknown. Check the sale status before trying again.");
        } finally {
          pending.current = false;
          setBusy(false);
        }
      }}
    >
      <h3 className="font-semibold">{mode === "void" ? "Void sale" : "Refund sale"}</h3>
      {mode === "refund" && (
        <>
          <p className="text-sm text-muted-foreground">Enter return quantities in base units.</p>
          {items?.map((item) => (
            <label key={item.id} className="grid gap-1 text-sm">
              {item.name} ({item.remaining} remaining)
              <input
                type="number"
                name={item.id}
                min="0"
                max={item.remaining}
                step="1"
                defaultValue="0"
                className={field}
              />
            </label>
          ))}
          <label className="grid gap-1 text-sm">
            Refund method
            <select name="method" className={field}>
              {paymentMethods.map((method) => (
                <option key={method} value={method}>
                  {paymentLabels[method]}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <label className="grid gap-1 text-sm">
        Reason
        <input name="reason" className={field} required maxLength={1000} />
      </label>
      {needsPin && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            Approver
            <select name="manager" className={field} required defaultValue="">
              <option value="">Choose a manager or owner</option>
              {staff.map((person) => (
                <option key={person.user_id} value={person.user_id}>
                  {person.full_name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Manager PIN
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              name="pin"
              className={field}
              pattern="[0-9]{4,8}"
              maxLength={8}
              required
            />
          </label>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Back
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={busy || (mode === "refund" && !items?.length)}
        >
          {busy ? "Submitting…" : mode === "void" ? "Confirm void" : "Confirm refund"}
        </Button>
      </div>
    </form>
  );
}

export function RecentSalesDialog({
  shift,
  needsPin,
  onClose,
  onChange,
}: {
  shift: string;
  needsPin: boolean;
  onClose(): void;
  onChange(): void;
}) {
  const [rows, setRows] = useState<SaleRow[] | null>(null);
  const [active, setActive] = useState<{ id: string; mode: "void" | "refund" } | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    void recentSales(shift).then(
      (sales) => {
        if (mounted) setRows(sales);
      },
      () => {
        if (mounted) setError("Could not load recent sales.");
      },
    );
    return () => {
      mounted = false;
    };
  }, [shift, revision]);
  return (
    <TerminalDialog
      title="Recent sales"
      onClose={() => {
        if (!active) onClose();
      }}
    >
      {active ? (
        <SaleReversalForm
          sale={active.id}
          mode={active.mode}
          needsPin={needsPin}
          onCancel={() => setActive(null)}
          onDone={(refundId) => {
            if (refundId) setReceipt(`/receipts/${active.id}?refund=${refundId}`);
            setActive(null);
            setRevision((initial) => initial + 1);
            onChange();
          }}
        />
      ) : (
        <div className="space-y-3">
          {receipt && (
            <Link href={receipt} target="_blank" className="text-sm text-primary hover:underline">
              Print refund slip
            </Link>
          )}
          {!!error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {!rows && !error && (
            <p role="status" className="text-sm">
              Loading recent sales…
            </p>
          )}
          {rows?.length === 0 && (
            <p className="text-sm text-muted-foreground">No sales in this shift.</p>
          )}
          {rows?.map((row) => (
            <article
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
            >
              <div>
                <p className="font-medium">
                  {row.receipt_no} · <PosMoney value={toCentavos(row.grand_total)} />
                </p>
                <p className="capitalize text-muted-foreground">
                  {shortTime.format(new Date(row.completed_at))} · {row.status.replaceAll("_", " ")}
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={`/receipts/${row.id}?print=1`}
                  target="_blank"
                >
                  Reprint
                </Link>
                {row.status === "completed" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setActive({ id: row.id, mode: "void" })}
                  >
                    Void
                  </Button>
                )}
                {["completed", "partially_refunded"].includes(row.status) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setActive({ id: row.id, mode: "refund" })}
                  >
                    Refund
                  </Button>
                )}
              </div>
            </article>
          ))}
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </TerminalDialog>
  );
}
