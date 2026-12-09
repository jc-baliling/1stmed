import Link from "next/link";
import { Suspense } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Money } from "@/components/ui/money";
import { getProductList, type ProductListRow } from "@/features/products/queries";
import { NewProductButton } from "@/features/products/new-product-button";
import { requirePermission } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";

const fieldClass = "h-9 rounded-lg border border-border bg-background px-3 text-sm";
const badges = {
  otc: "bg-muted text-muted-foreground",
  rx: "bg-blue-light-50 text-blue-light-700 dark:bg-blue-light-500/15 dark:text-blue-light-300",
  controlled: "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
};

const columns: DataColumn<ProductListRow>[] = [
  { key: "sku", label: "SKU", render: (row) => row.sku },
  { key: "brand", label: "Brand", render: (row) => row.brand_name },
  { key: "generic", label: "Generic name", render: (row) => row.generic_name },
  { key: "strength", label: "Strength", render: (row) => row.strength ?? "—" },
  { key: "form", label: "Form", render: (row) => row.dosage_form ?? "—" },
  { key: "category", label: "Category", render: (row) => row.category_name ?? "—" },
  {
    key: "rx",
    label: "Rx class",
    render: (row) => (
      <span className={`rounded-full px-2 py-1 text-xs font-medium ${badges[row.rx_class]}`}>
        {{ otc: "OTC", rx: "Rx", controlled: "Controlled" }[row.rx_class]}
      </span>
    ),
  },
  {
    key: "price",
    label: "Selling price",
    render: (row) => (
      <Money amountInCentavos={Math.round(row.selling_price * 100)} currency="PHP" locale="en-PH" />
    ),
  },
  { key: "stock", label: "On hand", render: (row) => row.on_hand ?? "—" },
  { key: "status", label: "Status", render: (row) => (row.is_active ? "Active" : "Inactive") },
];

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("product.read");
  const { filters, rows, categories, hasNextPage, hasError } = await getProductList(
    await searchParams,
  );

  function pageUrl(page: number) {
    const query = new URLSearchParams({ page: String(page) });
    if (filters.q) query.set("q", filters.q);
    if (filters.category) query.set("category", filters.category);
    if (filters.rx) query.set("rx", filters.rx);
    if (filters.status !== "all") query.set("status", filters.status);
    return `/products?${query}`;
  }

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Products</h1>
        <Suspense fallback={null}>
          <NewProductButton />
        </Suspense>
      </header>
      <form action="/products" className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-52 flex-1 gap-1.5 text-sm font-medium">
          Search
          <input
            className={fieldClass}
            name="q"
            defaultValue={filters.q}
            maxLength={120}
            placeholder="Name, SKU or barcode"
            type="search"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Category
          <select className={fieldClass} name="category" defaultValue={filters.category ?? ""}>
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Rx class
          <select className={fieldClass} name="rx" defaultValue={filters.rx ?? ""}>
            <option value="">All classes</option>
            <option value="otc">OTC</option>
            <option value="rx">Rx</option>
            <option value="controlled">Controlled</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Status
          <select className={fieldClass} name="status" defaultValue={filters.status}>
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </label>
        <Button type="submit" size="lg">
          Apply filters
        </Button>
        <Link href="/products" className={buttonVariants({ variant: "ghost", size: "lg" })}>
          Clear
        </Link>
      </form>
      {hasError ? (
        <p
          role="alert"
          className="rounded-lg bg-error-50 p-4 text-sm text-error-700 dark:bg-error-500/10 dark:text-error-300"
        >
          Could not load the product catalog. Try again after the catalog migrations are applied.
        </p>
      ) : (
        <div className="rounded-xl border border-border bg-card">
          <DataTable
            rows={rows}
            columns={
              hasPermission(access.role, "product.manage")
                ? [
                    ...columns,
                    {
                      key: "eligibility",
                      label: "Discount eligibility",
                      render: (row) => (
                        <Link
                          className="text-primary hover:underline"
                          href={`/products/${row.id}/eligibility`}
                        >
                          Edit eligibility
                        </Link>
                      ),
                    },
                  ]
                : columns
            }
            getRowKey={(row) => row.id}
            emptyMessage="No products match these filters."
          />
        </div>
      )}
      {!hasError && (filters.page > 1 || hasNextPage) && (
        <nav aria-label="Product pages" className="flex items-center gap-3 text-sm">
          {filters.page > 1 && (
            <Link
              href={pageUrl(filters.page - 1)}
              className={buttonVariants({ variant: "outline" })}
            >
              Previous
            </Link>
          )}
          <span>Page {filters.page}</span>
          {hasNextPage && filters.page < 10000 && (
            <Link
              href={pageUrl(filters.page + 1)}
              className={buttonVariants({ variant: "outline" })}
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
