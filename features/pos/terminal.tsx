"use client";

import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { CustomerPicker } from "@/features/compliance/customer-forms";
import { toCentavos } from "@/lib/money";
import { createCartStore, type CartLine } from "./cart-store";
import { sellUnits, type CatalogProduct, type SellUnit } from "./catalog";
import {
  ControlledIdentityDialog,
  LinkPrescriptionDialog,
  PharmacistPinDialog,
  type ClinicalSettings,
} from "./clinical-dialogs";
import { PaymentDialog, PosMoney } from "./payment-dialog";
import { priceCart, type PricingRules } from "./pricing";
import { ReceiptPrinter } from "./receipt-printer";
import { HeldCartsDialog, HoldCartDialog, RecentSalesDialog } from "./sale-tools";
import type { RegisterConfig } from "./settings-schema";
import { terminalDb } from "./terminal-db";
import { TerminalDialog } from "./terminal-dialog";
import type { CartPayload, CompletedSale, HeldPayload } from "./terminal-schema";
import { useCatalog } from "./use-catalog";
import { useClinicalCart } from "./use-clinical-cart";
import { useTerminalKeys } from "./use-terminal-keys";

type Eligibility = { type: "senior" | "pwd"; id: string };
type Props = {
  branch: string;
  user: string;
  register: string;
  shift: string;
  openedAt: string;
  rules: PricingRules;
  nearExpiry: number;
  config: RegisterConfig;
  initialHeldCount: number;
  needsPin: boolean;
  clinicalSettings: ClinicalSettings;
};
const field = "h-10 min-w-0 rounded-lg border border-border bg-background px-3 text-sm";

function useCart(scope: string) {
  const [store] = useState(createCartStore);
  useEffect(() => {
    let active = true;
    let pending = Promise.resolve();
    let reported = false;
    const unsubscribe = store.subscribe((state, previous) => {
      if (!state.ready || !previous.ready) return;
      if (
        state.lines === previous.lines &&
        state.notes === previous.notes &&
        state.saleAttemptKey === previous.saleAttemptKey &&
        state.heldCartId === previous.heldCartId
      )
        return;
      const { lines, notes, saleAttemptKey, heldCartId } = state;
      pending = pending
        .then(async () => {
          await terminalDb.carts.put({ scope, cart: { lines, notes, saleAttemptKey, heldCartId } });
        })
        .catch(() => {
          if (active && !reported) {
            reported = true;
            window.dispatchEvent(new Event("pos-cart-storage-error"));
          }
        });
    });
    void terminalDb.carts.get(scope).then(
      (cached) => {
        if (active) store.getState().restore(cached?.cart);
      },
      () => {
        if (active) {
          store.getState().restore();
          window.dispatchEvent(new Event("pos-cart-storage-error"));
        }
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [scope, store]);
  return store;
}

function ProductResult({
  product,
  onHand,
  expiry,
  near,
  add,
  multiplier,
}: {
  product: CatalogProduct;
  onHand: number;
  expiry: string | null;
  near: boolean;
  add(unit: SellUnit): void;
  multiplier: number;
}) {
  return (
    <li className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{product.brand_name}</p>
          <p className="text-xs text-muted-foreground">
            {[product.generic_name, product.strength, product.dosage_form]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-1 text-xs">
          {product.rx_class === "rx" && (
            <span className="rounded bg-blue-light-50 px-2 py-1 text-blue-light-700 dark:bg-blue-light-500/15 dark:text-blue-light-300">
              Rx
            </span>
          )}
          {product.rx_class === "controlled" && (
            <span className="rounded bg-orange-50 px-2 py-1 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
              Controlled
            </span>
          )}
          {product.rx_class === "otc" && product.requires_pharmacist && (
            <span className="rounded bg-muted px-2 py-1">Pharmacist only</span>
          )}
          {onHand === 0 && (
            <span className="rounded bg-destructive/10 px-2 py-1 text-destructive">
              Out of stock
            </span>
          )}
          {onHand > 0 && onHand <= product.reorder_level && (
            <span className="rounded bg-warning-50 px-2 py-1 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300">
              Low stock
            </span>
          )}
          {near && (
            <span className="rounded bg-warning-50 px-2 py-1 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300">
              Near expiry
            </span>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {product.sku} · {onHand} on hand{expiry && ` · Expires ${expiry}`}
      </p>
      <div className="flex flex-wrap gap-2">
        {sellUnits(product).map((unit) => (
          <Button
            type="button"
            variant="outline"
            key={unit.id ?? "base"}
            disabled={onHand < unit.factor * multiplier}
            aria-label={`Add ${product.brand_name}, ${unit.name}`}
            onClick={() => add(unit)}
          >
            {unit.name} <PosMoney value={unit.price} />
          </Button>
        ))}
      </div>
    </li>
  );
}

function DiscountForm({
  lines,
  eligibility,
  enabled,
  onClose,
  onSave,
}: {
  lines: CartLine[];
  eligibility: Eligibility | null;
  enabled: boolean;
  onClose(): void;
  onSave(values: Record<string, CartLine["manualDiscount"]>, eligibility: Eligibility | null): void;
}) {
  const [error, setError] = useState("");
  return (
    <TerminalDialog title="Discounts" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const statutory = form.get("eligibility");
          const id = String(form.get("eligibility-id") ?? "").trim();
          if ((statutory === "senior" || statutory === "pwd") && !id) {
            setError("Enter the Senior or PWD ID number.");
            return;
          }
          const discounts: Record<string, CartLine["manualDiscount"]> = {};
          for (const line of lines) {
            const type = form.get(`type-${line.lineId}`);
            if (type !== "percent" && type !== "amount") continue;
            const raw = String(form.get(`value-${line.lineId}`) ?? "").trim();
            const value = Number(raw);
            if (
              !raw ||
              !Number.isFinite(value) ||
              value < 0 ||
              (type === "percent" && value > 100) ||
              (type === "amount" && toCentavos(value) > line.unit.price * line.qty)
            ) {
              setError(`Check the discount for ${line.name}.`);
              return;
            }
            discounts[line.lineId] = { type, value: type === "amount" ? toCentavos(value) : value };
          }
          onSave(
            discounts,
            statutory === "senior" || statutory === "pwd" ? { type: statutory, id } : null,
          );
        }}
      >
        {enabled && (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Senior/PWD
              <select className={field} name="eligibility" defaultValue={eligibility?.type ?? ""}>
                <option value="">None</option>
                <option value="senior">Senior</option>
                <option value="pwd">PWD</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Eligibility ID
              <input
                className={field}
                name="eligibility-id"
                autoComplete="off"
                maxLength={120}
                defaultValue={eligibility?.id ?? ""}
              />
            </label>
          </div>
        )}
        {lines.map((line) => (
          <fieldset key={line.lineId} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">
              {line.name} · {line.unit.name}
            </legend>
            <label className="grid gap-1 text-sm">
              Manual discount
              <select
                className={field}
                name={`type-${line.lineId}`}
                defaultValue={line.manualDiscount?.type ?? ""}
              >
                <option value="">None</option>
                <option value="percent">Percent</option>
                <option value="amount">Amount (PHP)</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Value
              <input
                className={field}
                type="number"
                step="0.01"
                min="0"
                name={`value-${line.lineId}`}
                defaultValue={
                  line.manualDiscount?.type === "amount"
                    ? line.manualDiscount.value / 100
                    : line.manualDiscount?.value
                }
              />
            </label>
          </fieldset>
        ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Apply discounts</Button>
        </div>
      </form>
    </TerminalDialog>
  );
}

export function Terminal({
  branch,
  user,
  register,
  shift,
  openedAt,
  rules,
  nearExpiry,
  config,
  initialHeldCount,
  needsPin,
  clinicalSettings,
}: Props) {
  const catalogScope = `${user}:${branch}`;
  const catalog = useCatalog(catalogScope, branch);
  const store = useCart(`${catalogScope}:${shift}`);
  const cart = useStore(store);
  const clinical = useClinicalCart(branch, cart.lines, clinicalSettings, cart.invalidateAttempt);
  const [clinicalDialog, setClinicalDialog] = useState<
    "customer" | "pharmacist" | "controlled" | null
  >(null);
  const [rxLineId, setRxLineId] = useState<string | null>(null);
  const rxLine = cart.lines.find((line) => line.lineId === rxLineId);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [fallback, setFallback] = useState<CatalogProduct[]>([]);
  const [searchedFallback, setSearchedFallback] = useState("");
  const [multiplier, setMultiplier] = useState(1);
  const [message, setMessage] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [online, setOnline] = useState(true);
  const [time, setTime] = useState<number | null>(null);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [payment, setPayment] = useState<{
    payload: CartPayload;
    key: string;
    total: number;
    recover: boolean;
  } | null>(null);
  const [completed, setCompleted] = useState<CompletedSale | null>(null);
  const [tool, setTool] = useState<"hold" | "held" | "recent" | null>(null);
  const [heldCount, setHeldCount] = useState(initialHeldCount);

  useEffect(() => {
    function showStorageError() {
      setStorageError(true);
    }
    function connection() {
      setOnline(navigator.onLine);
    }
    function tick() {
      setTime(Date.now());
    }
    window.addEventListener("pos-cart-storage-error", showStorageError);
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    const timer = window.setInterval(tick, 30_000);
    connection();
    tick();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pos-cart-storage-error", showStorageError);
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
    };
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 80);
    return () => window.clearTimeout(timer);
  }, [query]);
  const { fallbackSearch, index } = catalog;
  useEffect(() => {
    if (index.byId.size || !debounced.trim()) return;
    let active = true;
    void fallbackSearch(debounced).then(
      (found) => {
        if (active) {
          setFallback(found);
          setSearchedFallback(debounced);
        }
      },
      () => {
        if (active) {
          setFallback([]);
          setSearchedFallback(debounced);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [index, debounced, fallbackSearch]);

  const results = index.byId.size
    ? debounced.trim()
      ? index.search(debounced)
      : [...index.byId.values()]
          .filter(
            (product) =>
              product.rx_class === "otc" &&
              !product.requires_pharmacist &&
              catalog.getStock(product).on_hand > 0,
          )
          .slice(0, 6)
    : searchedFallback === debounced && debounced.trim()
      ? fallback
      : [];
  const pricing = priceCart(
    cart.lines.map((line) => ({
      quantity: line.qty,
      unitPrice: line.unit.price,
      vatType: line.vatType,
      seniorEligible: line.seniorEligible,
      manual: line.manualDiscount,
    })),
    rules,
    eligibility ? new Set(cart.lines.map((_, index) => index)) : undefined,
  );
  const activeLine = cart.lines.find((line) => line.lineId === cart.selection);
  const elapsed =
    time === null ? 0 : Math.max(0, Math.floor((time - Date.parse(openedAt)) / 60_000));

  function add(product: CatalogProduct, unit = sellUnits(product)[0]) {
    const started = performance.now();
    if (!cart.add(product, unit, multiplier, catalog.getStock(product).on_hand)) {
      setMessage("There is not enough stock for that quantity.");
      return;
    }
    performance.measure("pos:add-item", { start: started, end: performance.now() });
    setMultiplier(1);
    setMessage("");
    setQuery("");
    search.current?.focus();
    if (product.rx_class !== "otc") setRxLineId(store.getState().selection);
  }
  function scan(code: string) {
    const product =
      index.barcode(code) ??
      fallback.find(
        (item) =>
          item.sku.toLowerCase() === code.toLowerCase() ||
          item.barcode === code ||
          item.barcodes.includes(code),
      );
    if (product) add(product);
    else {
      setQuery(code);
      search.current?.focus();
      setMessage("No exact match in the local catalog. Check the search results.");
    }
  }
  function change(line: CartLine, qty: number) {
    const product =
      index.byId.get(line.productId) ?? fallback.find((item) => item.id === line.productId);
    if (!cart.change(line.lineId, qty, product ? catalog.getStock(product).on_hand : 0))
      setMessage("There is not enough stock for that quantity.");
    else setMessage("");
  }
  function remove(line: CartLine) {
    if (line.qty <= 1 || window.confirm(`Remove ${line.qty} × ${line.name}?`))
      cart.remove(line.lineId);
  }
  function heldPayload(): HeldPayload {
    return {
      notes: cart.notes,
      items: cart.lines.map((line) => ({
        product_id: line.productId,
        unit_id: line.unit.id,
        qty: line.qty,
        manual_discount: line.manualDiscount && {
          type: line.manualDiscount.type,
          value:
            line.manualDiscount.type === "amount"
              ? line.manualDiscount.value / 100
              : line.manualDiscount.value,
        },
      })),
    };
  }
  function openPayment() {
    if (!cart.lines.length || !online || !cart.ready || clinical.blocked) return;
    const base = heldPayload();
    const payload: CartPayload = {
      ...base,
      branch_id: branch,
      customer_id: clinical.customer?.id,
      items: base.items.map((item, index) => ({
        ...item,
        ...clinical.compliance(cart.lines[index]),
      })),
      discounts: eligibility ? [{ type: eligibility.type, id_no: eligibility.id }] : [],
    };
    setPayment({
      payload,
      key: cart.ensureAttempt(),
      total: pricing.totals.grandTotal,
      recover: cart.saleAttemptKey !== null,
    });
  }

  function restoreLines(payload: HeldPayload): CartLine[] {
    return payload.items.flatMap((item) => {
      const product = index.byId.get(item.product_id);
      const unit = product && sellUnits(product).find((choice) => choice.id === item.unit_id);
      if (!product || !unit) return [];
      const manualDiscount = item.manual_discount && {
        type: item.manual_discount.type,
        value:
          item.manual_discount.type === "amount"
            ? Math.min(unit.price * item.qty, toCentavos(item.manual_discount.value))
            : item.manual_discount.value,
      };
      return [
        {
          lineId: crypto.randomUUID(),
          productId: product.id,
          name: product.brand_name,
          unit,
          qty: item.qty,
          vatType: product.vat_type,
          seniorEligible: product.senior_pwd_eligible,
          rxClass: product.rx_class,
          requiresPharmacist: product.requires_pharmacist,
          manualDiscount,
        },
      ];
    });
  }

  useTerminalKeys({
    search,
    scan,
    modal: !!(discountOpen || payment || completed || tool || clinicalDialog || rxLine),
    hotkey(key) {
      if (key === "F2") {
        search.current?.focus();
        return true;
      }
      if (key === "F4") {
        setClinicalDialog("customer");
        return true;
      }
      if (key === "F6" && cart.lines.length) {
        setDiscountOpen(true);
        return true;
      }
      if (key === "F7") {
        setTool("held");
        return true;
      }
      if (key === "F8" && cart.lines.length && online) {
        setTool("hold");
        return true;
      }
      if (key === "F9") {
        openPayment();
        return true;
      }
      if (key === "F10") {
        setTool("recent");
        return true;
      }
      if (key === "Escape") {
        setQuery("");
        setMultiplier(1);
        setMessage("");
        return true;
      }
      if (!activeLine) return false;
      if (key === "+") {
        change(activeLine, activeLine.qty + 1);
        return true;
      }
      if (key === "-" && activeLine.qty > 1) {
        change(activeLine, activeLine.qty - 1);
        return true;
      }
      if (key === "Delete") {
        remove(activeLine);
        return true;
      }
      if (key === "ArrowDown" || key === "ArrowUp") {
        const index = cart.lines.indexOf(activeLine) + (key === "ArrowDown" ? 1 : -1);
        cart.select(cart.lines[Math.max(0, Math.min(cart.lines.length - 1, index))].lineId);
        return true;
      }
      return false;
    },
  });

  function newSale() {
    setCompleted(null);
    window.requestAnimationFrame(() => search.current?.focus());
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span
          role="status"
          className={online ? "text-success-700 dark:text-success-300" : "text-destructive"}
        >
          {online ? "Online" : "Offline"}
        </span>
        <span>
          Shift {Math.floor(elapsed / 60)}h {elapsed % 60}m
        </span>
        <Button type="button" variant="outline" disabled={!online} onClick={() => setTool("held")}>
          Held carts ({heldCount}) <Kbd>F7</Kbd>
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!online}
          onClick={() => setTool("recent")}
        >
          Recent sales <Kbd>F10</Kbd>
        </Button>
      </div>
      {storageError && (
        <p role="alert" className="text-sm text-destructive">
          This browser could not save the cart for a refresh.
        </p>
      )}
      {message && (
        <p role="status" className="rounded-lg border bg-card p-2 text-sm">
          {message}
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[1.1fr_1fr]">
        <section className="space-y-3" aria-label="Catalog">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const quantity = /^(\d{1,4})\*$/u.exec(query.trim());
              if (quantity && Number(quantity[1]) > 0) {
                setMultiplier(Number(quantity[1]));
                setQuery("");
                return;
              }
              const match =
                index.barcode(query) ??
                index.search(query)[0] ??
                (searchedFallback === query ? fallback[0] : undefined);
              if (match) add(match);
              else if (query.trim()) scan(query.trim());
            }}
          >
            <label className="grid min-w-56 flex-1 gap-1 text-sm font-medium">
              Search or scan
              <input
                ref={search}
                className={field}
                value={query}
                autoComplete="off"
                maxLength={128}
                placeholder="Name, SKU or barcode"
                onChange={(event) => {
                  const value = event.target.value;
                  const quantity = /^(\d{1,4})\*$/u.exec(value);
                  if (quantity && Number(quantity[1]) > 0) {
                    setMultiplier(Number(quantity[1]));
                    setQuery("");
                  } else setQuery(value);
                }}
              />
            </label>
            <Button type="submit" variant="outline" size="lg" className="self-end">
              Find item
            </Button>
          </form>
          {multiplier > 1 && (
            <p className="text-sm">
              Next item × {multiplier}{" "}
              <Button type="button" variant="ghost" onClick={() => setMultiplier(1)}>
                Clear
              </Button>
            </p>
          )}
          {catalog.loading && !results.length && (
            <p
              role="status"
              className="rounded-lg border bg-card p-3 text-sm text-muted-foreground"
            >
              Loading catalog…
            </p>
          )}
          {catalog.error && (
            <p role="status" className="text-sm text-muted-foreground">
              Catalog refresh failed. Search is still available.
            </p>
          )}
          {!debounced.trim() && !!results.length && <h2 className="font-semibold">Quick picks</h2>}
          {debounced.trim() && !results.length && !catalog.loading && (
            <p className="text-sm text-muted-foreground">No matching products.</p>
          )}
          <ul className="max-h-[55vh] space-y-2 overflow-y-auto pe-1">
            {results.map((product) => {
              const stock = catalog.getStock(product);
              const near =
                !!stock.nearest_expiry &&
                time !== null &&
                Date.parse(stock.nearest_expiry) - time <= nearExpiry * 86_400_000;
              return (
                <ProductResult
                  key={product.id}
                  product={product}
                  add={(unit) => add(product, unit)}
                  multiplier={multiplier}
                  onHand={stock.on_hand}
                  expiry={stock.nearest_expiry}
                  near={near}
                />
              );
            })}
          </ul>
        </section>
        <section aria-label="Cart" className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-semibold">Cart</h2>
            <Button type="button" variant="outline" onClick={() => setClinicalDialog("customer")}>
              {clinical.customer?.name ?? "Customer"} <Kbd>F4</Kbd>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!cart.lines.length}
              onClick={() => setDiscountOpen(true)}
            >
              Discounts <Kbd>F6</Kbd>
            </Button>
          </div>
          {!cart.lines.length && (
            <p className="text-sm text-muted-foreground">
              {cart.ready ? "Add items to start a sale." : "Restoring cart…"}
            </p>
          )}
          <ul className="max-h-[40vh] divide-y overflow-y-auto">
            {cart.lines.map((line, index) => {
              const lineWarnings = clinical.warnings.filter(
                (warning) => warning.item_index === index,
              );
              const allergy = lineWarnings.filter((warning) => warning.code === "allergy");
              const expiry = lineWarnings.find((warning) => warning.code === "near_expiry");
              return (
                <li
                  key={line.lineId}
                  className={`flex flex-wrap items-center justify-between gap-2 p-2 ${line.lineId === cart.selection ? "bg-muted/50" : ""}`}
                >
                  <button
                    type="button"
                    className="min-w-24 flex-1 text-start text-sm"
                    onClick={() => cart.select(line.lineId)}
                  >
                    <span className="block font-medium">{line.name}</span>
                    <span className="text-muted-foreground">
                      {line.unit.name} · <PosMoney value={line.unit.price} />
                    </span>
                  </button>
                  <div className="flex items-center gap-2 text-sm">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Decrease ${line.name} quantity`}
                      disabled={line.qty <= 1}
                      onClick={() => change(line, line.qty - 1)}
                    >
                      −
                    </Button>
                    <span
                      aria-label={`Quantity ${line.qty}`}
                      className="min-w-5 text-center tabular-nums"
                    >
                      {line.qty}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Increase ${line.name} quantity`}
                      onClick={() => change(line, line.qty + 1)}
                    >
                      +
                    </Button>
                    <span className="min-w-16 text-end">
                      <PosMoney value={pricing.lines[index].grandTotal} />
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${line.name}`}
                      onClick={() => remove(line)}
                    >
                      Remove
                    </Button>
                  </div>
                  {(line.rxClass === "rx" || line.rxClass === "controlled") && (
                    <div className="flex w-full items-center justify-between gap-2 text-xs">
                      <span
                        className={
                          clinical.validLink(line)
                            ? "text-success-700 dark:text-success-300"
                            : "text-destructive"
                        }
                      >
                        {clinical.validLink(line)
                          ? `${clinical.links[line.lineId].number} · ${clinicalSettings.licensed || clinical.pharmacist ? "Rx linked" : "Awaiting pharmacist"}`
                          : "Needs prescription"}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setRxLineId(line.lineId)}
                      >
                        Link Rx
                      </Button>
                    </div>
                  )}
                  {!!allergy.length && (
                    <div className="w-full space-y-1 rounded bg-destructive/10 p-2 text-sm text-destructive">
                      <p className="font-medium">
                        Allergy ·{" "}
                        {allergy
                          .map(
                            (entry) =>
                              `${entry.ingredient_name ?? "Ingredient"} (${entry.severity ?? "reported"})`,
                          )
                          .join(", ")}
                      </p>
                      <label className="grid gap-1">
                        Acknowledgment reason
                        <input
                          className={field}
                          maxLength={1000}
                          value={clinical.acknowledgments[line.lineId]?.allergy ?? ""}
                          onChange={(event) =>
                            clinical.acknowledge(line.lineId, { allergy: event.target.value })
                          }
                        />
                      </label>
                    </div>
                  )}
                  {expiry && (
                    <label className="flex w-full items-center gap-2 rounded bg-warning-50 p-2 text-sm text-warning-700 dark:bg-warning-500/15 dark:text-warning-300">
                      <input
                        type="checkbox"
                        checked={clinical.acknowledgments[line.lineId]?.expiry ?? false}
                        onChange={(event) =>
                          clinical.acknowledge(line.lineId, { expiry: event.target.checked })
                        }
                      />{" "}
                      Near expiry · Customer informed
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          {clinical.needsPharmacist && !clinicalSettings.licensed && (
            <Button type="button" variant="outline" onClick={() => setClinicalDialog("pharmacist")}>
              {clinical.pharmacist ? "Change pharmacist" : "Confirm pharmacist"}
            </Button>
          )}
          {clinical.needsControlled && (
            <Button type="button" variant="outline" onClick={() => setClinicalDialog("controlled")}>
              {clinical.controlled
                ? "Edit controlled prescription details"
                : "Enter controlled prescription details"}
            </Button>
          )}
          {clinical.needsCounseling && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={clinical.counseled}
                onChange={(event) => clinical.setCounseled(event.target.checked)}
              />{" "}
              Counseling provided
            </label>
          )}
          {clinical.checking && (
            <p role="status" className="text-xs text-muted-foreground">
              Checking checkout warnings…
            </p>
          )}
          {clinical.error && (
            <div className="flex items-center gap-2 text-sm text-destructive">
              <p role="alert">{clinical.error}</p>
              <Button type="button" variant="outline" size="sm" onClick={clinical.retry}>
                Retry
              </Button>
            </div>
          )}
          {!!cart.lines.length && (
            <label className="grid gap-1 text-sm">
              Sale notes
              <input
                className={field}
                value={cart.notes}
                maxLength={2000}
                onChange={(event) => cart.setNotes(event.target.value)}
              />
            </label>
          )}
          <dl className="space-y-1 border-t pt-3 text-sm">
            {(
              [
                ["Subtotal", pricing.totals.subtotal],
                ["Manual discount", -pricing.totals.manualDiscount],
                ["Senior/PWD", -pricing.totals.statutoryDiscount],
                ["VAT exemption", -pricing.totals.vatExemption],
              ] as const
            ).map(
              ([label, value], index) =>
                (value !== 0 || index === 0) && (
                  <div className="flex justify-between" key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <PosMoney value={value} />
                    </dd>
                  </div>
                ),
            )}
            <div className="flex justify-between text-xl font-semibold">
              <dt>Total</dt>
              <dd>
                <PosMoney value={pricing.totals.grandTotal} />
              </dd>
            </div>
          </dl>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-12"
              disabled={!cart.lines.length || !online}
              onClick={() => setTool("hold")}
            >
              Hold <Kbd>F8</Kbd>
            </Button>
            <Button
              type="button"
              size="lg"
              className="h-12 flex-1"
              disabled={!cart.lines.length || !online || !cart.ready || clinical.blocked}
              onClick={openPayment}
            >
              Pay <Kbd>F9</Kbd>
            </Button>
          </div>
        </section>
      </div>
      <footer className="flex flex-wrap gap-3 border-t pt-3 text-xs text-muted-foreground">
        <span>
          <Kbd>F4</Kbd> Customer
        </span>
        <span>
          <Kbd>F2</Kbd> Search
        </span>
        <span>
          <Kbd>F6</Kbd> Discounts
        </span>
        <span>
          <Kbd>F9</Kbd> Pay
        </span>
        <span>
          <Kbd>3*</Kbd> Quantity
        </span>
        <span>
          <Kbd>+</Kbd> / <Kbd>−</Kbd> Adjust line
        </span>
      </footer>
      {discountOpen && (
        <DiscountForm
          lines={cart.lines}
          eligibility={eligibility}
          enabled={rules.senior.enabled}
          onClose={() => setDiscountOpen(false)}
          onSave={(values, next) => {
            for (const line of cart.lines) cart.discount(line.lineId, values[line.lineId]);
            setEligibility(next);
            setDiscountOpen(false);
          }}
        />
      )}
      {payment && (
        <PaymentDialog
          payload={payment.payload}
          localTotal={payment.total}
          attempt={payment.key}
          register={register}
          recover={payment.recover}
          clinical={{
            pharmacist: clinical.pharmacist,
            counseling_done: clinical.counseled,
            controlled: clinical.controlled ?? undefined,
          }}
          onClose={() => setPayment(null)}
          onSale={(sale) => {
            cart.clear();
            clinical.reset();
            setEligibility(null);
            setPayment(null);
            setCompleted(sale);
            catalog.refreshStock();
          }}
        />
      )}
      {clinicalDialog === "customer" && (
        <TerminalDialog title="Choose customer" onClose={() => setClinicalDialog(null)}>
          <CustomerPicker
            selected={clinical.customer}
            onChoose={(choice) => {
              clinical.chooseCustomer(choice);
              setClinicalDialog(null);
            }}
          />
          {clinical.customer && (
            <Button
              className="mt-3"
              type="button"
              variant="outline"
              onClick={() => {
                clinical.chooseCustomer(null);
                setClinicalDialog(null);
              }}
            >
              Remove customer
            </Button>
          )}
        </TerminalDialog>
      )}
      {rxLine && (
        <LinkPrescriptionDialog
          line={rxLine}
          customer={clinical.customer}
          setCustomer={clinical.chooseCustomer}
          branch={branch}
          settings={clinicalSettings}
          close={() => setRxLineId(null)}
          complete={(link) => {
            clinical.link(rxLine.lineId, link);
            setRxLineId(null);
          }}
        />
      )}
      {clinicalDialog === "pharmacist" && (
        <PharmacistPinDialog
          close={() => setClinicalDialog(null)}
          confirm={(value) => {
            clinical.confirmPharmacist(value);
            setClinicalDialog(null);
          }}
        />
      )}
      {clinicalDialog === "controlled" && (
        <ControlledIdentityDialog
          choices={clinicalSettings.idTypes}
          value={clinical.controlled}
          close={() => setClinicalDialog(null)}
          confirm={(value) => {
            clinical.setControlled(value);
            setClinicalDialog(null);
          }}
        />
      )}
      {tool === "hold" && (
        <HoldCartDialog
          cart={heldPayload()}
          register={register}
          onClose={() => setTool(null)}
          onHeld={() => {
            cart.clear();
            clinical.reset();
            setEligibility(null);
            setHeldCount(heldCount + 1);
            setTool(null);
          }}
        />
      )}
      {tool === "held" && (
        <HeldCartsDialog
          branch={branch}
          hasCurrent={cart.lines.length > 0}
          validate={(payload) => restoreLines(payload).length === payload.items.length}
          onClose={() => setTool(null)}
          onResume={(id, payload) => {
            const lines = restoreLines(payload);
            clinical.reset();
            cart.restore({ lines, notes: payload.notes, saleAttemptKey: null, heldCartId: id });
            setHeldCount(Math.max(0, heldCount - 1));
            setTool(null);
            setMessage(
              lines.length === payload.items.length
                ? "Cart resumed. Re-enter any Senior/PWD ID."
                : "Cart resumed. Some products or units are no longer available.",
            );
          }}
        />
      )}
      {tool === "recent" && (
        <RecentSalesDialog
          shift={shift}
          needsPin={needsPin}
          onClose={() => setTool(null)}
          onChange={catalog.refreshStock}
        />
      )}
      {completed && (
        <TerminalDialog title="Sale complete" onClose={newSale}>
          <div className="space-y-4">
            <p>Receipt {completed.receipt_no}</p>
            <p className="text-2xl font-semibold">
              Change <PosMoney value={toCentavos(completed.change_due)} />
            </p>
            <div className="flex flex-wrap gap-2">
              <ReceiptPrinter sale={completed.sale_id} scope={register} config={config} />
              <Button autoFocus type="button" onClick={newSale}>
                New sale
              </Button>
            </div>
          </div>
        </TerminalDialog>
      )}
    </div>
  );
}
