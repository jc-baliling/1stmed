import Dexie, { type EntityTable } from "dexie";
import type { CatalogProduct } from "./catalog";
import type { SavedCart } from "./cart-store";

type CachedCatalog = { scope: string; cursor: string; products: CatalogProduct[] };
type CachedCart = { scope: string; cart: SavedCart };
type PreferredPrinter = { scope: string; usbVendorId?: number; usbProductId?: number };

export const terminalDb = new Dexie("firstmed-pos") as Dexie & {
  catalogs: EntityTable<CachedCatalog, "scope">;
  carts: EntityTable<CachedCart, "scope">;
  printers: EntityTable<PreferredPrinter, "scope">;
};

terminalDb.version(1).stores({ catalogs: "scope", carts: "scope" });
terminalDb.version(2).stores({ printers: "scope" });
