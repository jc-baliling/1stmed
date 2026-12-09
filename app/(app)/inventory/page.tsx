import Link from "next/link";
import { CalendarClock, CircleAlert, Package, Wallet } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat-card";
import {
  BatchTable,
  MovementTable,
  StockOverviewTable,
} from "@/features/inventory/components/stock-tables";
import { expiryBucket, expiryLabels, movementLabels } from "@/features/inventory/format";
import {
  getAdjustmentThreshold,
  getBatches,
  getInventoryContext,
  getMovements,
  getStockOverview,
  inventoryPageSize,
} from "@/features/inventory/queries";
import {
  inventoryFilters,
  inventoryTabs,
  movementTypes,
  type InventoryFilters,
} from "@/features/inventory/schema";
import { requirePermission } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";

const tabLabels: Record<InventoryFilters["tab"], string> = {
  overview: "Overview",
  batches: "Batches",
  expiry: "Expiry board",
  "low-stock": "Low stock",
  movements: "Movements",
};

const fieldClass = "h-9 rounded-lg border border-border bg-background px-3 text-sm";
const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

function inventoryHref(
  filters: InventoryFilters,
  branch: string,
  tab = filters.tab,
  page = 1,
  exportFile = false,
) {
  const query = new URLSearchParams({ branch, tab });
  if (page > 1) query.set("page", String(page));
  if (tab === "movements" && filters.tab === tab) {
    for (const key of ["product", "type", "from", "to", "user"] as const) {
      const value = filters[key];
      if (value) query.set(key, value);
    }
  }
  return `/inventory${exportFile ? "/export" : ""}?${query}`;
}

function InventoryError() {
  return (
    <p
      role="alert"
      className="rounded-lg bg-error-50 p-4 text-sm text-error-700 dark:bg-error-500/10 dark:text-error-300"
    >
      Could not load inventory. Check the inventory migrations and try again.
    </p>
  );
}

function MovementFilters({ filters, branch }: { filters: InventoryFilters; branch: string }) {
  return (
    <form action="/inventory" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="tab" value="movements" />
      <input type="hidden" name="branch" value={branch} />
      <label className="grid gap-1.5 text-sm font-medium">
        Product
        <input
          className={fieldClass}
          name="product"
          placeholder="SKU or name"
          maxLength={100}
          defaultValue={filters.product}
        />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Type
        <select className={fieldClass} name="type" defaultValue={filters.type ?? ""}>
          <option value="">All types</option>
          {movementTypes.map((type) => (
            <option key={type} value={type}>
              {movementLabels[type]}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        From date
        <input className={fieldClass} type="date" name="from" defaultValue={filters.from} />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        To date
        <input className={fieldClass} type="date" name="to" defaultValue={filters.to} />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        User ID
        <input className={fieldClass} name="user" maxLength={36} defaultValue={filters.user} />
      </label>
      <Button type="submit" size="lg">
        Apply filters
      </Button>
    </form>
  );
}

async function InventoryContent({
  filters,
  branch,
  supabase,
  canAdjust,
  canApprove,
}: {
  filters: InventoryFilters;
  branch: string;
  supabase: Awaited<ReturnType<typeof getInventoryContext>>["supabase"];
  canAdjust: boolean;
  canApprove: boolean;
}) {
  const offset = (filters.page - 1) * inventoryPageSize;
  const size = inventoryPageSize + 1;
  let content;
  let rowCount;
  if (filters.tab === "overview" || filters.tab === "low-stock") {
    const lowStock = filters.tab === "low-stock";
    const { rows, summary, error } = await getStockOverview(
      supabase,
      branch,
      filters.page,
      lowStock,
    );
    if (error) return <InventoryError />;
    rowCount = rows.length;
    content = (
      <>
        {summary && (
          <section aria-label="Stock summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={Package}
              title="Total SKUs"
              value={String(summary.sku_count)}
              detail="Products in inventory"
            />
            <StatCard
              icon={Wallet}
              title="Stock value"
              value={currency.format(summary.stock_value)}
              detail="At batch cost"
            />
            <StatCard
              icon={CircleAlert}
              title="Low stock"
              value={String(summary.low_count)}
              detail="At or below reorder level"
            />
            <StatCard
              icon={CalendarClock}
              title="Expiring in 90 days"
              value={String(summary.expiring_count)}
              detail="Batches with stock"
            />
          </section>
        )}
        <StockOverviewTable rows={rows.slice(0, inventoryPageSize)} lowStock={lowStock} />
      </>
    );
  } else if (filters.tab === "movements") {
    const { rows, error } = await getMovements(supabase, branch, offset, size, filters);
    if (error) return <InventoryError />;
    rowCount = rows.length;
    content = (
      <>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <MovementFilters filters={filters} branch={branch} />
          <a
            href={inventoryHref(filters, branch, "movements", 1, true)}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Export movements CSV
          </a>
        </div>
        <MovementTable rows={rows.slice(0, inventoryPageSize)} />
      </>
    );
  } else {
    const expiryOnly = filters.tab === "expiry";
    const [{ rows, error }, threshold] = await Promise.all([
      getBatches(
        supabase,
        branch,
        offset,
        size,
        expiryOnly,
        filters.tab === "batches" ? filters.batch : undefined,
      ),
      canAdjust ? getAdjustmentThreshold(supabase, branch) : null,
    ]);
    if (error) return <InventoryError />;
    rowCount = rows.length;
    const pageRows = rows.slice(0, inventoryPageSize);
    const tableProps = { canAdjust, canApprove, threshold, expiryOnly };
    content = expiryOnly ? (
      <>
        <div className="flex justify-end">
          <a
            href={inventoryHref(filters, branch, "expiry", 1, true)}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Export supplier return CSV
          </a>
        </div>
        {pageRows.length === 0 ? (
          <BatchTable rows={[]} {...tableProps} />
        ) : (
          (["expired", "d30", "d90", "d180"] as const).map((bucket) => {
            const group = pageRows.filter((batch) => expiryBucket(batch.days_to_expiry) === bucket);
            return (
              group.length > 0 && (
                <section key={bucket} className="space-y-2">
                  <h2 className="font-heading text-base font-semibold">{expiryLabels[bucket]}</h2>
                  <BatchTable rows={group} {...tableProps} />
                </section>
              )
            );
          })
        )}
      </>
    ) : (
      <>
        {filters.batch && (
          <Link
            href={inventoryHref(filters, branch, "batches")}
            className="text-sm text-primary hover:underline"
          >
            View all batches
          </Link>
        )}
        <BatchTable rows={pageRows} {...tableProps} />
      </>
    );
  }

  const hasNext = rowCount > inventoryPageSize && filters.page < 10000;
  return (
    <>
      {content}
      {(filters.page > 1 || hasNext) && (
        <nav aria-label="Inventory pages" className="flex items-center gap-3 text-sm">
          {filters.page > 1 && (
            <Link
              href={inventoryHref(filters, branch, filters.tab, filters.page - 1)}
              className={buttonVariants({ variant: "outline" })}
            >
              Previous
            </Link>
          )}
          <span>Page {filters.page}</span>
          {hasNext && (
            <Link
              href={inventoryHref(filters, branch, filters.tab, filters.page + 1)}
              className={buttonVariants({ variant: "outline" })}
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </>
  );
}

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("stock.read");
  const filters = inventoryFilters.parse(await searchParams);
  const { supabase, branches, branch, error } = await getInventoryContext(access, filters.branch);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Inventory</h1>
        {branch &&
          (access.role === "owner" ? (
            <form action="/inventory" className="flex items-end gap-2">
              <input type="hidden" name="tab" value={filters.tab} />
              <label className="grid gap-1.5 text-sm font-medium">
                Branch
                <select
                  key={branch.id}
                  className={fieldClass}
                  name="branch"
                  defaultValue={branch.id}
                >
                  {branches.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" size="lg" variant="outline">
                View branch
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">{branch.name}</p>
          ))}
      </div>
      {error ? (
        <InventoryError />
      ) : branch ? (
        <>
          <nav
            aria-label="Inventory sections"
            className="flex flex-wrap gap-2 border-b border-border pb-3"
          >
            {inventoryTabs.map((tab) => (
              <Link
                key={tab}
                href={inventoryHref(filters, branch.id, tab)}
                aria-current={filters.tab === tab ? "page" : undefined}
                className={buttonVariants({
                  variant: filters.tab === tab ? "secondary" : "ghost",
                  size: "lg",
                })}
              >
                {tabLabels[tab]}
              </Link>
            ))}
          </nav>
          <InventoryContent
            filters={filters}
            branch={branch.id}
            supabase={supabase}
            canAdjust={hasPermission(access.role, "stock.adjust")}
            canApprove={hasPermission(access.role, "writeoff.approve")}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">There is no active branch to display.</p>
      )}
    </section>
  );
}
