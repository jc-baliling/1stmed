"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  changePurchaseOrder,
  receiveGoods,
  savePurchaseOrder,
  saveSupplier,
  searchPurchasingProducts,
} from "./actions";
import {
  peso,
  purchasingField,
  type ProductChoice,
  type Supplier,
  type SupplierChoice,
} from "./schema";

export type EntryLine = {
  product: ProductChoice;
  quantity: string;
  cost: string;
  batch: string;
  expiry: string;
};

function Field({
  label,
  name,
  value,
  type = "text",
  required = false,
}: {
  label: string;
  name: string;
  value?: string | null;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="grid gap-1 text-sm font-medium">
      {label}
      <input
        className={purchasingField}
        name={name}
        type={type}
        defaultValue={value ?? ""}
        required={required}
      />
    </label>
  );
}

export function SupplierForm({ supplier }: { supplier?: Supplier }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    start(async () => {
      const result = await saveSupplier({
        ...Object.fromEntries(form),
        id: supplier?.id ?? null,
        is_active: form.has("is_active"),
      });
      if (!result.ok) return setError(result.error);
      router.replace("/purchasing?tab=suppliers");
      router.refresh();
    });
  }
  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">{supplier ? "Edit supplier" : "New supplier"}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" name="name" value={supplier?.name} required />
        <Field label="Contact person" name="contact_name" value={supplier?.contact_name} />
        <Field label="Phone" name="phone" value={supplier?.phone} />
        <Field label="Email" name="email" type="email" value={supplier?.email} />
        <Field label="Address" name="address" value={supplier?.address} />
        <Field label="Payment terms" name="terms" value={supplier?.terms} />
        <Field label="License number" name="license_no" value={supplier?.license_no} />
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input name="is_active" type="checkbox" defaultChecked={supplier?.is_active ?? true} />{" "}
          Active
        </label>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save supplier"}
      </Button>
    </form>
  );
}

export function OrderCommands({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function run(command: "send" | "cancel") {
    if (command === "cancel" && !window.confirm("Cancel this purchase order?")) return;
    setError("");
    start(async () => {
      const result = await changePurchaseOrder(id, command);
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {status === "draft" && (
          <Button disabled={pending} onClick={() => run("send")}>
            Mark sent
          </Button>
        )}
        {["draft", "sent"].includes(status) && (
          <Button variant="outline" disabled={pending} onClick={() => run("cancel")}>
            Cancel order
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

type EntryProps = {
  mode: "order" | "receive";
  branch: string;
  suppliers: SupplierChoice[];
  initial?: {
    id: string;
    supplier: string;
    lines: EntryLine[];
    expectedDate?: string | null;
    notes?: string | null;
  };
  canOverride?: boolean;
  minimumExpiry?: string;
};

export function EntryForm({
  mode,
  branch,
  suppliers,
  initial,
  canOverride,
  minimumExpiry,
}: EntryProps) {
  const receiving = mode === "receive";
  const router = useRouter();
  const [lines, setLines] = useState(initial?.lines ?? []);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<ProductChoice[]>([]);
  const [searched, setSearched] = useState(false);
  const [searchPending, searchStart] = useTransition();
  const [pending, start] = useTransition();
  const [override, setOverride] = useState(false);
  const [error, setError] = useState("");
  const [searchError, setSearchError] = useState(false);
  const total = lines.reduce(
    (sum, line) => sum + Number(line.quantity) * Math.round(Number(line.cost) * 100),
    0,
  );
  const shortExpiry =
    receiving &&
    !!minimumExpiry &&
    lines.some((line) => line.expiry && line.expiry < minimumExpiry);

  function add(product: ProductChoice) {
    if (!receiving && lines.some((line) => line.product.id === product.id)) return;
    setLines((current) => [
      ...current,
      { product, quantity: "1", cost: "0.00", batch: "", expiry: "" },
    ]);
    setTerm("");
    setResults([]);
    setSearched(false);
  }

  function search() {
    if (!term.trim() || searchPending) return;
    setSearchError(false);
    searchStart(async () => {
      const result = await searchPurchasingProducts(term);
      const matches = result?.matches.filter(
        (product) =>
          !initial || !receiving || initial.lines.some((line) => line.product.id === product.id),
      );
      const exact = matches?.find((product) => product.id === result?.exact);
      if (
        exact &&
        lines.length < 100 &&
        (receiving || !lines.some((line) => line.product.id === exact.id))
      ) {
        add(exact);
        return;
      }
      setResults(matches ?? []);
      setSearchError(result === null);
      setSearched(true);
    });
  }

  function edit(index: number, field: "quantity" | "cost" | "batch" | "expiry", value: string) {
    setLines((current) =>
      current.map((line, position) => (position === index ? { ...line, [field]: value } : line)),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !lines.length || (shortExpiry && !override)) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const header = {
      ...fields,
      branch_id: branch,
      supplier_id: receiving && initial ? initial.supplier : fields.supplier_id,
    };
    setError("");
    start(async () => {
      try {
        const result = receiving
          ? await receiveGoods({
              ...header,
              purchase_order_id: initial?.id ?? null,
              override_shelf_life: override,
              override_reason: fields.override_reason ?? "",
              items: lines.map((line) => ({
                product_id: line.product.id,
                qty: Number(line.quantity),
                unit_cost: Number(line.cost),
                batch_no: line.batch,
                expiry_date: line.expiry,
              })),
            })
          : await savePurchaseOrder({
              ...header,
              id: initial?.id ?? null,
              items: lines.map((line) => ({
                product_id: line.product.id,
                ordered_qty: Number(line.quantity),
                unit_cost: Number(line.cost),
              })),
            });
        if (!result.ok) return setError(result.error);
        router.push(`/purchasing/${receiving ? "receipts" : "orders"}/${result.id}`);
      } catch {
        setError("The request failed. Check the purchasing history before submitting again.");
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border bg-card p-4 sm:p-6">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Supplier
          <select
            className={purchasingField}
            name="supplier_id"
            defaultValue={initial?.supplier ?? ""}
            disabled={receiving && !!initial}
            required
          >
            <option value="">Select supplier</option>
            {suppliers.map((supplier) => (
              <option value={supplier.id} key={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </select>
        </label>
        {receiving ? (
          <>
            <Field label="Supplier invoice number" name="supplier_invoice_no" />
            <Field label="Invoice due date" name="invoice_due_date" type="date" />
          </>
        ) : (
          <Field
            label="Expected date"
            name="expected_date"
            type="date"
            value={initial?.expectedDate}
          />
        )}
        <Field label="Notes" name="notes" value={receiving ? "" : initial?.notes} />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid flex-1 gap-1 text-sm font-medium">
          Find a product
          <input
            className={purchasingField}
            value={term}
            maxLength={100}
            placeholder="Scan a barcode or enter a name or SKU"
            onChange={(event) => setTerm(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                search();
              }
            }}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          disabled={searchPending || !term.trim()}
          onClick={search}
        >
          Search
        </Button>
      </div>
      {searched && (
        <div className="flex flex-wrap gap-2">
          {results.map((product) => (
            <Button
              type="button"
              variant="outline"
              key={product.id}
              disabled={
                lines.length >= 100 ||
                (!receiving && lines.some((line) => line.product.id === product.id))
              }
              onClick={() => add(product)}
            >
              {product.brand_name} · {product.sku}
            </Button>
          ))}
          {!results.length && (
            <p role="status" className="text-sm text-muted-foreground">
              {searchError ? "Product search failed." : "No matching products."}
            </p>
          )}
        </div>
      )}
      {lines.length > 0 && (
        <div className="space-y-2">
          {lines.map((line, index) => (
            <div
              key={`${line.product.id}-${index}`}
              className="grid items-end gap-2 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-[minmax(9rem,2fr)_repeat(2,minmax(5rem,1fr))_auto]"
            >
              <div className="min-w-0 text-sm">
                <div className="font-medium">{line.product.brand_name}</div>
                <div className="text-muted-foreground">{line.product.sku}</div>
              </div>
              {receiving && (
                <>
                  <label className="grid gap-1 text-sm">
                    Batch number
                    <input
                      className={purchasingField}
                      value={line.batch}
                      maxLength={120}
                      required
                      onChange={(event) => edit(index, "batch", event.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Expiry date
                    <input
                      className={purchasingField}
                      type="date"
                      value={line.expiry}
                      required
                      min={override ? undefined : minimumExpiry}
                      onChange={(event) => edit(index, "expiry", event.target.value)}
                    />
                  </label>
                </>
              )}
              <label className="grid gap-1 text-sm">
                Quantity
                <input
                  className={purchasingField}
                  type="number"
                  min="1"
                  max="2147483647"
                  value={line.quantity}
                  required
                  onChange={(event) => edit(index, "quantity", event.target.value)}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Unit cost
                <input
                  className={purchasingField}
                  type="number"
                  min="0"
                  max="9999999999.99"
                  step="0.01"
                  value={line.cost}
                  required
                  onChange={(event) => edit(index, "cost", event.target.value)}
                />
              </label>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove ${line.product.brand_name}`}
                onClick={() =>
                  setLines((current) => current.filter((_, position) => position !== index))
                }
              >
                Remove
              </Button>
              {receiving && initial && lines.length < 100 && (
                <Button type="button" variant="outline" onClick={() => add(line.product)}>
                  Add another batch
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {receiving && canOverride && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={override}
              onChange={(event) => setOverride(event.target.checked)}
            />{" "}
            Approve shorter shelf life
          </label>
          {override && <Field label="Override reason" name="override_reason" required />}
        </div>
      )}
      {shortExpiry && !override && (
        <p role="alert" className="text-sm text-destructive">
          Expiry must be on or after {minimumExpiry}.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p className="text-sm font-medium">
          Total <span className="ms-2 tabular-nums">{peso.format(total / 100)}</span>
        </p>
        <Button type="submit" disabled={pending || !lines.length || (shortExpiry && !override)}>
          {pending ? "Saving…" : receiving ? "Confirm receipt" : "Save purchase order"}
        </Button>
      </div>
    </form>
  );
}
