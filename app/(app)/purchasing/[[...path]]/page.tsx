import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { getInventoryContext } from "@/features/inventory/queries";
import {
  EntryForm,
  OrderCommands,
  SupplierForm,
  type EntryLine,
} from "@/features/purchasing/forms";
import {
  peso,
  purchasingField,
  statuses,
  type ProductChoice,
  type Supplier,
} from "@/features/purchasing/schema";
import { requirePermission } from "@/lib/auth/access";
import { branchDateWithOffset } from "@/lib/time-zone";
import PurchasingLoading from "../loading";

type Context = Awaited<ReturnType<typeof getInventoryContext>>;
type Search = {
  branch?: string;
  tab?: string;
  status?: string;
  po?: string;
  edit?: string;
  page?: string;
};
type Order = {
  id: string;
  po_no: string;
  status: string;
  expected_date: string | null;
  notes: string | null;
  subtotal: number;
  branch_id: string;
  supplier_id: string;
  suppliers: { name: string };
};
type OrderLine = {
  product_id: string;
  ordered_qty: number;
  received_qty: number;
  unit_cost: number;
  products: ProductChoice;
};
type Receipt = {
  id: string;
  receipt_no: string;
  supplier_invoice_no: string | null;
  total_cost: number;
  notes: string | null;
  branch_id: string;
  created_at: string;
  suppliers: { name: string };
};
type ReceiptLine = {
  id: string;
  batch_id: string;
  batch_no: string;
  expiry_date: string;
  qty: number;
  unit_cost: number;
  products: ProductChoice;
};

const productFields = "id, sku, brand_name, generic_name";
const orderFields =
  "id, po_no, status, expected_date, notes, subtotal, branch_id, supplier_id, suppliers(name)";
const receiptFields =
  "id, receipt_no, supplier_invoice_no, total_cost, notes, branch_id, created_at, suppliers(name)";
const pageSize = 30;
const day = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" });

function PurchasingError() {
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive"
    >
      Could not load Purchasing. Try again.
    </p>
  );
}

function Heading({
  title,
  back,
  controls,
}: {
  title: string;
  back?: string;
  controls?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        {back && (
          <Link href={back} className="text-sm text-primary underline-offset-4 hover:underline">
            Back to Purchasing
          </Link>
        )}
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{title}</h1>
      </div>
      {controls}
    </header>
  );
}

function Table({
  headers,
  rows,
  empty,
}: {
  headers: string[];
  rows: React.ReactNode[][];
  empty: string;
}) {
  if (!rows.length)
    return <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-start text-sm">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            {headers.map((header) => (
              <th
                className="whitespace-nowrap px-4 py-3 text-start font-medium"
                key={header}
                scope="col"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr className="border-t" key={index}>
              {row.map((cell, column) => (
                <td key={column} className="whitespace-nowrap px-4 py-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Status({ status }: { status: string }) {
  return (
    <span className="rounded-full bg-muted px-2 py-1 text-xs font-medium capitalize">{status}</span>
  );
}

function documentLink(href: string, label: string) {
  return (
    <Link href={href} className="font-medium text-primary underline-offset-4 hover:underline">
      {label}
    </Link>
  );
}

function browseHref(tab: string, branch: string, extras?: Record<string, string>) {
  return `/purchasing?${new URLSearchParams({ tab, branch, ...extras })}`;
}

async function Browse({ context, search }: { context: Context; search: Search }) {
  const { supabase, branches, branch } = context;
  if (!branch || context.error) return <PurchasingError />;
  const tab = ["suppliers", "receipts"].includes(search.tab ?? "") ? search.tab! : "orders";
  const status = z.enum(statuses).safeParse(search.status).data;
  const page = Math.min(10000, Math.max(1, Number.parseInt(search.page ?? "", 10) || 1));
  const offset = (page - 1) * pageSize;
  let content: React.ReactNode;
  let hasMore = false;
  if (tab === "suppliers") {
    const query = supabase.from("suppliers").select("*").is("deleted_at", null);
    const [suppliers, selected] = await Promise.all([
      query
        .order("name")
        .order("id")
        .range(offset, offset + pageSize),
      z.uuid().safeParse(search.edit).success
        ? supabase
            .from("suppliers")
            .select("*")
            .is("deleted_at", null)
            .eq("id", search.edit!)
            .maybeSingle()
        : null,
    ]);
    if (suppliers.error || selected?.error) return <PurchasingError />;
    const rows = suppliers.data as Supplier[];
    hasMore = rows.length > pageSize;
    content = (
      <>
        <Table
          headers={["Supplier", "Contact", "Phone", "Status", "Action"]}
          empty="No suppliers yet."
          rows={rows
            .slice(0, pageSize)
            .map((supplier) => [
              supplier.name,
              supplier.contact_name || "—",
              supplier.phone || "—",
              <Status key="status" status={supplier.is_active ? "active" : "inactive"} />,
              documentLink(
                browseHref(tab, branch.id, { edit: supplier.id, page: String(page) }),
                "Edit",
              ),
            ])}
        />
        <SupplierForm
          supplier={selected?.data as Supplier | undefined}
          key={selected?.data?.id ?? "new"}
        />
      </>
    );
  } else if (tab === "receipts") {
    const { data, error } = await supabase
      .from("goods_receipts")
      .select(receiptFields)
      .eq("branch_id", branch.id)
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize);
    if (error) return <PurchasingError />;
    const rows = data as unknown as Receipt[];
    hasMore = rows.length > pageSize;
    content = (
      <Table
        headers={["Receipt", "Supplier", "Invoice", "Received", "Total"]}
        empty="No goods receipts for this branch."
        rows={rows
          .slice(0, pageSize)
          .map((receipt) => [
            documentLink(`/purchasing/receipts/${receipt.id}`, receipt.receipt_no),
            receipt.suppliers.name,
            receipt.supplier_invoice_no || "—",
            day.format(new Date(receipt.created_at)),
            peso.format(receipt.total_cost),
          ])}
      />
    );
  } else {
    const query = supabase.from("purchase_orders").select(orderFields).eq("branch_id", branch.id);
    if (status) query.eq("status", status);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize);
    if (error) return <PurchasingError />;
    const rows = data as unknown as Order[];
    hasMore = rows.length > pageSize;
    content = (
      <Table
        headers={["Purchase order", "Supplier", "Status", "Expected date", "Subtotal"]}
        empty="No purchase orders match this view."
        rows={rows
          .slice(0, pageSize)
          .map((order) => [
            documentLink(`/purchasing/orders/${order.id}`, order.po_no),
            order.suppliers.name,
            <Status key="status" status={order.status} />,
            order.expected_date || "—",
            peso.format(order.subtotal),
          ])}
      />
    );
  }

  return (
    <section className="space-y-5">
      <Heading
        title="Purchasing"
        controls={
          <div className="flex flex-wrap gap-2">
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={`/purchasing/receive?branch=${branch.id}`}
            >
              Receive goods
            </Link>
            <Link className={buttonVariants()} href={`/purchasing/orders/new?branch=${branch.id}`}>
              New purchase order
            </Link>
          </div>
        }
      />
      <nav aria-label="Purchasing views" className="flex flex-wrap gap-2 border-b pb-2">
        {(
          [
            ["orders", "Purchase orders"],
            ["suppliers", "Suppliers"],
            ["receipts", "Receipts"],
          ] as const
        ).map(([key, label]) => (
          <Link
            key={key}
            aria-current={tab === key ? "page" : undefined}
            href={browseHref(key, branch.id)}
            className={buttonVariants({ variant: tab === key ? "secondary" : "ghost" })}
          >
            {label}
          </Link>
        ))}
      </nav>
      {tab !== "suppliers" && (
        <form className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="tab" value={tab} />
          <label className="grid gap-1 text-sm font-medium">
            Branch
            <select name="branch" className={purchasingField} defaultValue={branch.id}>
              {branches.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {tab === "orders" && (
            <label className="grid gap-1 text-sm font-medium">
              Status
              <select className={purchasingField} name="status" defaultValue={status ?? ""}>
                <option value="">All statuses</option>
                {statuses.map((value) => (
                  <option key={value} value={value}>
                    {value[0].toUpperCase() + value.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className={buttonVariants({ variant: "outline", size: "lg" })}>
            Apply filters
          </button>
        </form>
      )}
      {content}
      {(page > 1 || hasMore) && (
        <nav aria-label="Purchasing pagination" className="flex items-center gap-3 text-sm">
          {page > 1 &&
            documentLink(
              browseHref(tab, branch.id, { ...(status && { status }), page: String(page - 1) }),
              "Previous",
            )}
          <span>Page {page}</span>
          {hasMore &&
            documentLink(
              browseHref(tab, branch.id, { ...(status && { status }), page: String(page + 1) }),
              "Next",
            )}
        </nav>
      )}
    </section>
  );
}

async function loadOrder(client: Context["supabase"], id: string) {
  const [order, lines] = await Promise.all([
    client.from("purchase_orders").select(orderFields).eq("id", id).maybeSingle(),
    client
      .from("purchase_order_items")
      .select(`ordered_qty, received_qty, unit_cost, product_id, products(${productFields})`)
      .eq("po_id", id)
      .order("created_at")
      .order("id"),
  ]);
  return {
    order: order.data as unknown as Order | null,
    lines: (lines.data ?? []) as unknown as OrderLine[],
    error: order.error ?? lines.error,
  };
}

async function Entry({
  context,
  orderId,
  receiving,
  canOverride,
}: {
  context: Context;
  orderId?: string;
  receiving: boolean;
  canOverride: boolean;
}) {
  const { supabase } = context;
  if (orderId && !z.uuid().safeParse(orderId).success) notFound();
  const document = orderId ? await loadOrder(supabase, orderId) : null;
  if (context.error || document?.error) return <PurchasingError />;
  if (
    document &&
    (!document.order ||
      !(receiving ? ["sent", "partial"] : ["draft"]).includes(document.order.status))
  )
    notFound();
  const order = document?.order;
  const branchId = order?.branch_id ?? context.branch?.id;
  if (!branchId) return <PurchasingError />;
  const [suppliers, shelfLife] = await Promise.all([
    supabase
      .from("suppliers")
      .select("id, name")
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("name"),
    receiving
      ? supabase.rpc("get_setting", {
          p_key: "min_shelf_life_days",
          p_branch: branchId,
          p_default: 90,
        })
      : null,
  ]);
  if (suppliers.error || shelfLife?.error) return <PurchasingError />;
  if (order && !suppliers.data.some((supplier) => supplier.id === order.supplier_id)) {
    return (
      <p role="alert" className="text-sm text-destructive">
        The purchase order supplier is inactive.
      </p>
    );
  }
  const timezone = context.branches.find((branch) => branch.id === branchId)?.timezone;
  const minimumExpiry = receiving
    ? branchDateWithOffset(new Date(), timezone, Number(shelfLife?.data ?? 90))
    : undefined;
  const lines: EntryLine[] = (document?.lines ?? []).flatMap((line) => {
    const quantity = receiving ? line.ordered_qty - line.received_qty : line.ordered_qty;
    return quantity > 0
      ? [
          {
            product: line.products,
            quantity: String(quantity),
            cost: String(line.unit_cost),
            batch: "",
            expiry: "",
          },
        ]
      : [];
  });
  return (
    <section className="space-y-5">
      <Heading
        title={
          receiving
            ? order
              ? `Receive ${order.po_no}`
              : "Receive goods"
            : order
              ? `Edit ${order.po_no}`
              : "New purchase order"
        }
        back={order ? `/purchasing/orders/${order.id}` : browseHref("orders", branchId)}
      />
      <EntryForm
        mode={receiving ? "receive" : "order"}
        branch={branchId}
        suppliers={suppliers.data}
        minimumExpiry={minimumExpiry}
        canOverride={canOverride}
        initial={
          order
            ? {
                id: order.id,
                supplier: order.supplier_id,
                expectedDate: order.expected_date,
                notes: order.notes,
                lines,
              }
            : undefined
        }
      />
    </section>
  );
}

async function Details({
  context,
  kind,
  id,
}: {
  context: Context;
  kind: "orders" | "receipts";
  id: string;
}) {
  const { supabase } = context;
  if (kind === "orders") {
    const { order, lines, error } = await loadOrder(supabase, id);
    if (error) return <PurchasingError />;
    if (!order) notFound();
    return (
      <section className="space-y-5">
        <Heading
          title={order.po_no}
          back={browseHref("orders", order.branch_id)}
          controls={<Status status={order.status} />}
        />
        <p className="text-sm text-muted-foreground">
          {order.suppliers.name}
          {order.expected_date && ` · Expected ${order.expected_date}`}
        </p>
        {order.notes && <p className="whitespace-pre-wrap text-sm">{order.notes}</p>}
        <Table
          headers={["Product", "Ordered", "Received", "Unit cost"]}
          empty="No order lines."
          rows={lines.map((line) => [
            line.products.brand_name,
            line.ordered_qty,
            line.received_qty,
            peso.format(line.unit_cost),
          ])}
        />
        <p className="font-medium">Subtotal {peso.format(order.subtotal)}</p>
        <div className="flex flex-wrap items-start gap-2">
          {order.status === "draft" && (
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={`/purchasing/orders/${id}/edit`}
            >
              Edit draft
            </Link>
          )}
          {["sent", "partial"].includes(order.status) && (
            <Link className={buttonVariants()} href={`/purchasing/receive?po=${id}`}>
              Receive goods
            </Link>
          )}
          <OrderCommands id={id} status={order.status} />
        </div>
      </section>
    );
  }
  const [receipt, result] = await Promise.all([
    supabase.from("goods_receipts").select(receiptFields).eq("id", id).maybeSingle(),
    supabase
      .from("goods_receipt_items")
      .select(`id, batch_id, batch_no, expiry_date, qty, unit_cost, products(${productFields})`)
      .eq("receipt_id", id)
      .order("created_at")
      .order("id"),
  ]);
  if (receipt.error || result.error) return <PurchasingError />;
  const row = receipt.data as unknown as Receipt | null;
  if (!row) notFound();
  const lines = result.data as unknown as ReceiptLine[];
  return (
    <section className="space-y-5">
      <Heading title={row.receipt_no} back={browseHref("receipts", row.branch_id)} />
      <p className="text-sm text-muted-foreground">
        {row.suppliers.name} · {day.format(new Date(row.created_at))}
        {row.supplier_invoice_no && ` · Invoice ${row.supplier_invoice_no}`}
      </p>
      {row.notes && <p className="whitespace-pre-wrap text-sm">{row.notes}</p>}
      <Table
        headers={["Product", "Batch", "Expiry", "Received", "Unit cost"]}
        empty="No receipt lines."
        rows={lines.map((line) => [
          line.products.brand_name,
          documentLink(
            `/inventory?tab=batches&branch=${row.branch_id}&batch=${line.batch_id}`,
            line.batch_no,
          ),
          line.expiry_date,
          line.qty,
          peso.format(line.unit_cost),
        ])}
      />
      <p className="font-medium">Total received {peso.format(row.total_cost)}</p>
    </section>
  );
}

type PurchasingPageProps = {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Search>;
};

export default function PurchasingPage(props: PurchasingPageProps) {
  return (
    <Suspense fallback={<PurchasingLoading />}>
      <PurchasingContent {...props} />
    </Suspense>
  );
}

async function PurchasingContent({ params, searchParams }: PurchasingPageProps) {
  const [{ path = [] }, search, access] = await Promise.all([
    params,
    searchParams,
    requirePermission("po.manage"),
  ]);
  const context = await getInventoryContext(
    access,
    typeof search.branch === "string" ? search.branch : undefined,
  );
  if (!path.length) return <Browse context={context} search={search} />;
  const [kind, id, mode] = path;
  const canOverride = access.role === "owner" || access.role === "manager";
  if (kind === "receive" && path.length === 1)
    return <Entry context={context} orderId={search.po} receiving canOverride={canOverride} />;
  if (kind === "orders" && id === "new" && path.length === 2)
    return <Entry context={context} receiving={false} canOverride={false} />;
  if ((kind !== "orders" && kind !== "receipts") || !z.uuid().safeParse(id).success) notFound();
  if (path.length === 2) return <Details context={context} kind={kind} id={id} />;
  if (kind === "orders" && mode === "edit" && path.length === 3)
    return <Entry context={context} orderId={id} receiving={false} canOverride={false} />;
  notFound();
}
