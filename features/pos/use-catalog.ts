"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { createClient } from "@/lib/supabase/client";
import {
  catalogSnapshot,
  indexCatalog,
  stockRow,
  type CatalogProduct,
  type StockRow,
} from "./catalog";
import { terminalDb } from "./terminal-db";

export function useCatalog(scope: string, branch: string) {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [stock, setStock] = useState<Map<string, StockRow>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const refreshStock = useRef<() => void>(() => {});
  const index = useMemo(() => indexCatalog(products), [products]);

  useEffect(() => {
    const client = createClient();
    let active = true;
    let fetching = false;
    let polling = false;
    let cursor: string | undefined;
    let rows = new Map<string, CatalogProduct>();
    let storageAvailable = true;

    async function refreshCatalog() {
      if (fetching) return;
      fetching = true;
      try {
        // Overlap the watermark so catalog changes committed just after a snapshot are picked up.
        const since = cursor ? new Date(Date.parse(cursor) - 60_000).toISOString() : null;
        const response = await client.rpc("catalog_snapshot", { p_since: since });
        const parsed = catalogSnapshot.safeParse(response.data);
        if (!active) return;
        if (response.error || !parsed.success || parsed.data.branch_id !== branch) {
          setError(true);
          return;
        }
        if (!cursor) rows = new Map();
        for (const product of parsed.data.products) {
          if (product.deleted) rows.delete(product.id);
          else rows.set(product.id, product);
        }
        cursor = parsed.data.as_of;
        const current = [...rows.values()];
        setProducts(current);
        setError(false);
        if (storageAvailable)
          await terminalDb.catalogs.put({ scope, cursor, products: current }).catch(() => {
            storageAvailable = false;
          });
      } catch {
        if (active) setError(true);
      } finally {
        fetching = false;
        if (active) setLoading(false);
      }
    }

    async function poll() {
      if (polling) return;
      polling = true;
      try {
        const quantities = new Map<string, StockRow>();
        const pageSize = 1000;
        for (let start = 0; active; start += pageSize) {
          const { data, error: stockError } = await client
            .rpc("stock_on_hand", { p_since: null })
            .order("product_id")
            .range(start, start + pageSize - 1);
          const parsed = z.array(stockRow).safeParse(data);
          if (stockError || !parsed.success) return;
          for (const row of parsed.data) quantities.set(row.product_id, row);
          if (parsed.data.length < pageSize) {
            if (active) setStock(quantities);
            return;
          }
        }
      } catch {
        // Keep the last available quantities while disconnected.
      } finally {
        polling = false;
      }
    }

    async function initialize() {
      const cached = await terminalDb.catalogs.get(scope).catch(() => {
        storageAvailable = false;
        return undefined;
      });
      if (!active) return;
      if (cached) {
        cursor = cached.cursor;
        rows = new Map(cached.products.map((product) => [product.id, product]));
        setProducts(cached.products);
      }
      await refreshCatalog();
      if (active) await poll();
    }

    function onFocus() {
      void poll();
    }
    refreshStock.current = onFocus;
    void initialize();
    const catalogInterval = window.setInterval(() => void refreshCatalog(), 300_000);
    const stockInterval = window.setInterval(onFocus, 30_000);
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(catalogInterval);
      window.clearInterval(stockInterval);
      window.removeEventListener("focus", onFocus);
      refreshStock.current = () => {};
    };
  }, [scope, branch]);

  const getStock = useCallback(
    (product: CatalogProduct) => stock.get(product.id) ?? product,
    [stock],
  );
  const fallbackSearch = useCallback(async (query: string): Promise<CatalogProduct[]> => {
    const client = createClient();
    const { data, error } = await client.rpc("search_products", {
      q: query,
      lim: 20,
      p_offset: 0,
      p_category: null,
      p_rx_class: null,
      p_status: "active",
    });
    if (error || !data?.length) return [];
    const ids = (data as { id: string }[]).map((product) => product.id);
    const [rows, quantities] = await Promise.all([
      client
        .from("products")
        .select(
          "id,sku,barcode,brand_name,generic_name,strength,dosage_form,selling_price,base_unit,vat_type,rx_class,requires_pharmacist,senior_pwd_eligible,reorder_level,updated_at,product_barcodes(barcode),product_units(id,unit_name,conversion_factor,price)",
        )
        .in("id", ids),
      client.rpc("stock_on_hand", { p_since: null }).in("product_id", ids),
    ]);
    if (rows.error || quantities.error) return [];
    const byId = new Map((rows.data ?? []).map((product) => [product.id, product]));
    const onHand = new Map(
      ((quantities.data ?? []) as StockRow[]).map((item) => [item.product_id, item]),
    );
    return ids.flatMap((id) => {
      const product = byId.get(id);
      const availability = onHand.get(id);
      return product
        ? ([
            {
              ...product,
              units: product.product_units,
              category_name: null,
              barcodes: product.product_barcodes.map((barcode) => barcode.barcode),
              on_hand: availability?.on_hand ?? 0,
              nearest_expiry: availability?.nearest_expiry ?? null,
              deleted: false,
            },
          ] as CatalogProduct[])
        : [];
    });
  }, []);
  return {
    index,
    loading,
    error,
    getStock,
    fallbackSearch,
    refreshStock: () => refreshStock.current(),
  };
}
