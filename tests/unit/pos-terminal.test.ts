import { describe, expect, it } from "vitest";
import { createCartStore } from "@/features/pos/cart-store";
import { indexCatalog, sellUnits, type CatalogProduct } from "@/features/pos/catalog";
import { createScanner } from "@/features/pos/scanner";
import { encodeEscpos } from "@/features/pos/escpos";
import { salePayment } from "@/features/pos/terminal-schema";

const product: CatalogProduct = {
  id: "9f71e4ba-ed63-4c2a-ae6b-a7fe6c2a0eb9",
  sku: "OTC-001",
  barcode: "123456789",
  barcodes: ["ABC123456"],
  brand_name: "Fixture brand",
  generic_name: "Fixture generic",
  strength: "200 mg",
  dosage_form: "Tablet",
  category_name: null,
  selling_price: 10,
  base_unit: "pc",
  units: [
    {
      id: "ec8431d8-71c5-403c-9d2a-ef083acc65ef",
      unit_name: "Box",
      conversion_factor: 10,
      price: 95,
    },
  ],
  vat_type: "vatable",
  rx_class: "otc",
  requires_pharmacist: false,
  senior_pwd_eligible: true,
  reorder_level: 2,
  on_hand: 25,
  nearest_expiry: null,
  updated_at: "2026-12-09T00:00:00Z",
  deleted: false,
};

describe("POS catalog and cart", () => {
  it("puts exact barcode and SKU matches first", () => {
    const catalog = indexCatalog([product]);
    expect(catalog.barcode("ABC123456")?.id).toBe(product.id);
    expect(catalog.search("otc-001")[0]?.id).toBe(product.id);
    expect(catalog.search("fixture gen")[0]?.id).toBe(product.id);
  });

  it("merges units and accounts for base stock across differently sized units", () => {
    const cart = createCartStore();
    cart.getState().restore();
    const [base, box] = sellUnits(product);
    expect(box.price).toBe(9500);
    expect(cart.getState().add(product, box, 2, 25)).toBe(true);
    expect(cart.getState().add(product, base, 3, 25)).toBe(true);
    expect(cart.getState().add(product, base, 2, 25)).toBe(true);
    expect(cart.getState().add(product, base, 1, 25)).toBe(false);
    expect(cart.getState().lines.map((line) => line.qty)).toEqual([2, 5]);
  });

  it("restores the same checkout key and invalidates it on cart edits", () => {
    const first = createCartStore();
    first.getState().restore();
    first.getState().add(product, sellUnits(product)[0], 1, 25);
    const attempt = first.getState().ensureAttempt();
    const second = createCartStore();
    second.getState().restore(first.getState());
    expect(second.getState().ensureAttempt()).toBe(attempt);
    const [line] = second.getState().lines;
    second.getState().change(line.lineId, 2, 25);
    expect(second.getState().ensureAttempt()).not.toBe(attempt);
  });

  it("retains clinical requirements on restricted cart lines", () => {
    const cart = createCartStore();
    cart.getState().restore();
    for (const restricted of [
      { ...product, rx_class: "rx" as const },
      { ...product, rx_class: "controlled" as const },
      { ...product, requires_pharmacist: true },
    ]) {
      cart.getState().clear();
      expect(cart.getState().add(restricted, sellUnits(product)[0], 1, 25)).toBe(true);
      expect(cart.getState().lines[0]).toMatchObject({
        rxClass: restricted.rx_class,
        requiresPharmacist: restricted.requires_pharmacist,
      });
    }
  });
});

describe("keyboard-wedge scanner", () => {
  it("recognizes six fast keys and Enter", () => {
    const scanner = createScanner();
    for (const [index, key] of [..."123456"].entries())
      expect(scanner.key(key, index * 12)).toBeNull();
    expect(scanner.key("Enter", 80)).toBe("123456");
  });

  it("ignores slow typing and a burst interrupted by a navigation key", () => {
    const scanner = createScanner();
    for (const [index, key] of [..."123456"].entries()) scanner.key(key, index * 35);
    expect(scanner.key("Enter", 180)).toBeNull();
    for (const [index, key] of [..."123456"].entries()) scanner.key(key, 200 + index * 12);
    scanner.key("Tab", 274);
    expect(scanner.key("Enter", 280)).toBeNull();
  });
});

it("requires references for non-cash payments and prevents non-cash change", () => {
  expect(
    salePayment.safeParse({ method: "gcash", amount: 12, tendered: null, reference_no: "" })
      .success,
  ).toBe(false);
  expect(
    salePayment.safeParse({ method: "gcash", amount: 12, tendered: 20, reference_no: "1234" })
      .success,
  ).toBe(false);
  expect(
    salePayment.safeParse({ method: "cash", amount: 12, tendered: 20, reference_no: null }).success,
  ).toBe(true);
});

it.each([58, 80] as const)("encodes the %s mm ESC/POS test receipt and drawer pulse", (paper) => {
  const line = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = [...encodeEscpos([{ text: line, align: "center", bold: true }], paper, true)];
  const header = [27, 64, 27, 112, 0, 25, 250, 27, 97, 1, 27, 69, 1];
  const body = paper === 58 ? `${line.slice(0, 32)}\n${line.slice(32)}\n` : `${line}\n`;
  expect(bytes).toEqual([...header, ...Buffer.from(body), 10, 10, 10, 29, 86, 0]);
});
