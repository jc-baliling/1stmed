import { createStore } from "zustand/vanilla";
import type { CatalogProduct, SellUnit } from "./catalog";
import type { PricingLine } from "./pricing";

export type CartLine = {
  lineId: string;
  productId: string;
  name: string;
  unit: SellUnit;
  qty: number;
  vatType: PricingLine["vatType"];
  seniorEligible: boolean;
  rxClass?: CatalogProduct["rx_class"];
  requiresPharmacist?: boolean;
  manualDiscount?: PricingLine["manual"];
};

export type SavedCart = {
  lines: CartLine[];
  notes: string;
  heldCartId: string | null;
  saleAttemptKey: string | null;
};

type Cart = SavedCart & {
  ready: boolean;
  selection: string | null;
  restore(cart?: SavedCart): void;
  add(product: CatalogProduct, unit: SellUnit, qty: number, onHand: number): boolean;
  change(id: string, qty: number, onHand: number): boolean;
  select(id: string | null): void;
  remove(id: string): void;
  discount(id: string, value: CartLine["manualDiscount"]): void;
  setNotes(notes: string): void;
  ensureAttempt(): string;
  invalidateAttempt(): void;
  clear(): void;
};

const emptyCart: SavedCart = { lines: [], notes: "", heldCartId: null, saleAttemptKey: null };

export function createCartStore() {
  return createStore<Cart>()((set, get) => ({
    ...emptyCart,
    ready: false,
    selection: null,
    restore: (cart) =>
      set({ ...(cart ?? emptyCart), ready: true, selection: cart?.lines[0]?.lineId ?? null }),
    add(product, unit, qty, onHand) {
      const { lines, ready } = get();
      if (!ready || !Number.isSafeInteger(qty) || qty < 1) return false;
      const siblingLines = lines.filter((line) => line.productId === product.id);
      const used = siblingLines.reduce((total, line) => total + line.qty * line.unit.factor, 0);
      if (used + qty * unit.factor > onHand) return false;
      const existing = siblingLines.find((line) => line.unit.id === unit.id);
      if (existing) {
        set({
          lines: lines.map((line) => (line === existing ? { ...line, qty: line.qty + qty } : line)),
          selection: existing.lineId,
          saleAttemptKey: null,
        });
      } else {
        const entry = {
          lineId: crypto.randomUUID(),
          productId: product.id,
          name: product.brand_name,
          unit,
          qty,
          vatType: product.vat_type,
          seniorEligible: product.senior_pwd_eligible,
          rxClass: product.rx_class,
          requiresPharmacist: product.requires_pharmacist,
        };
        set({ lines: [...lines, entry], selection: entry.lineId, saleAttemptKey: null });
      }
      return true;
    },
    change(id, qty, onHand) {
      const { lines } = get();
      const current = lines.find((line) => line.lineId === id);
      if (!current || !Number.isSafeInteger(qty) || qty < 1) return false;
      const other = lines
        .filter((line) => line !== current && line.productId === current.productId)
        .reduce((total, line) => total + line.qty * line.unit.factor, 0);
      if (qty > current.qty && other + qty * current.unit.factor > onHand) return false;
      const manualDiscount =
        current.manualDiscount?.type === "amount" &&
        current.manualDiscount.value > qty * current.unit.price
          ? undefined
          : current.manualDiscount;
      set({
        lines: lines.map((line) => (line === current ? { ...line, qty, manualDiscount } : line)),
        saleAttemptKey: null,
      });
      return true;
    },
    select: (selection) => set({ selection }),
    remove: (id) =>
      set(({ lines }) => ({
        lines: lines.filter((line) => line.lineId !== id),
        selection: lines.find((line) => line.lineId !== id)?.lineId ?? null,
        saleAttemptKey: null,
      })),
    discount: (id, manualDiscount) =>
      set(({ lines }) => ({
        lines: lines.map((line) => (line.lineId === id ? { ...line, manualDiscount } : line)),
        saleAttemptKey: null,
      })),
    setNotes: (notes) => set({ notes, saleAttemptKey: null }),
    ensureAttempt() {
      const id = get().saleAttemptKey ?? crypto.randomUUID();
      set({ saleAttemptKey: id });
      return id;
    },
    invalidateAttempt: () => set({ saleAttemptKey: null }),
    clear: () => set({ ...emptyCart, selection: null }),
  }));
}

export type CartStore = ReturnType<typeof createCartStore>;
