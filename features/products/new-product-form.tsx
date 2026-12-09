"use client";

import { startTransition, useActionState } from "react";
import { Button } from "@/components/ui/button";
import { createProduct } from "./create-product";

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm";
const textFields = [
  { name: "sku", label: "SKU", required: true },
  { name: "barcode", label: "Barcode" },
  { name: "brand_name", label: "Brand name", required: true },
  { name: "generic_name", label: "Generic name", required: true },
  { name: "strength", label: "Strength" },
  { name: "dosage_form", label: "Dosage form" },
] as const;

export function NewProductForm() {
  const [state, action, pending] = useActionState(createProduct, null);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => action(formData));
      }}
      className="space-y-4 rounded-xl border bg-card p-4 sm:p-6"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {textFields.map(({ name, label, ...options }) => (
          <label key={name} className="grid gap-1 text-sm font-medium">
            {label}
            <input name={name} className={field} maxLength={120} {...options} />
          </label>
        ))}
        <label className="grid gap-1 text-sm font-medium">
          Base unit
          <input name="base_unit" className={field} maxLength={30} defaultValue="pc" required />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Reorder level
          <input
            name="reorder_level"
            className={field}
            type="number"
            defaultValue={0}
            min={0}
            max={2_147_483_647}
            step={1}
            required
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Rx class
          <select name="rx_class" className={field} defaultValue="" required>
            <option value="" disabled>
              Select Rx class
            </option>
            <option value="otc">OTC</option>
            <option value="rx">Rx</option>
            <option value="controlled">Controlled</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          VAT type
          <select name="vat_type" className={field} defaultValue="" required>
            <option value="" disabled>
              Select VAT type
            </option>
            <option value="vatable">VATable</option>
            <option value="exempt">VAT exempt</option>
            <option value="zero">Zero-rated</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Selling price (PHP)
          <input name="selling_price" className={field} inputMode="decimal" required />
        </label>
        <label className="flex min-h-11 items-center gap-2 self-end text-sm font-medium">
          <input name="requires_pharmacist" type="checkbox" /> Requires pharmacist
        </label>
      </div>
      {state?.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save product"}
      </Button>
    </form>
  );
}
