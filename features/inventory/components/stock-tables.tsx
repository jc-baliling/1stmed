import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Money } from "@/components/ui/money";
import { AdjustmentDialog } from "@/features/inventory/components/adjustment-dialog";
import { expiryBucket, expiryLabels, movementLabels, stockDate } from "@/features/inventory/format";
import type { BatchRow, MovementRow, OverviewRow } from "@/features/inventory/queries";

export const tableClass = "rounded-xl border border-border bg-card";
const expiryColors = {
  expired: "bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300",
  d30: "bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300",
  d90: "bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300",
  d180: "bg-muted text-muted-foreground",
  ok: "bg-muted text-muted-foreground",
};

function StockMoney({ amount }: { amount: number }) {
  return <Money amountInCentavos={Math.round(amount * 100)} currency="PHP" locale="en-PH" />;
}

function ProductName({ row }: { row: { brand_name: string; sku: string } }) {
  return (
    <div>
      <span className="font-medium text-card-foreground">{row.brand_name}</span>
      <span className="block whitespace-nowrap text-xs text-muted-foreground">{row.sku}</span>
    </div>
  );
}

export function StockOverviewTable({ rows, lowStock }: { rows: OverviewRow[]; lowStock: boolean }) {
  const columns: DataColumn<OverviewRow>[] = [
    { key: "product", label: "Product", render: (row) => <ProductName row={row} /> },
    { key: "generic", label: "Generic name", render: (row) => row.generic_name },
    { key: "quantity", label: "On hand", render: (row) => row.on_hand },
    { key: "reorder", label: "Reorder level", render: (row) => row.reorder_level },
    {
      key: "expiry",
      label: "Nearest expiry",
      render: (row) => (row.nearest_expiry ? stockDate(row.nearest_expiry) : "—"),
    },
    {
      key: "value",
      label: "Value at cost",
      render: (row) => <StockMoney amount={row.stock_value_at_cost} />,
    },
  ];
  if (lowStock) {
    columns.push({
      key: "suggested",
      label: "Suggested reorder",
      render: (row) => row.suggested_reorder,
    });
  } else {
    columns.push({
      key: "status",
      label: "Status",
      render: (row) =>
        row.is_low ? (
          <span className="whitespace-nowrap rounded-full bg-warning-50 px-2 py-1 text-xs font-medium text-warning-700 dark:bg-warning-500/15 dark:text-warning-300">
            Low stock
          </span>
        ) : (
          "In stock"
        ),
    });
  }

  return (
    <div className={tableClass}>
      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.product_id}
        emptyMessage={
          lowStock
            ? "No products are at or below their reorder level."
            : "No products in this branch inventory."
        }
      />
    </div>
  );
}

export function BatchTable({
  rows,
  canAdjust,
  canApprove,
  threshold,
  expiryOnly = false,
}: {
  rows: BatchRow[];
  canAdjust: boolean;
  canApprove: boolean;
  threshold: number | null;
  expiryOnly?: boolean;
}) {
  const columns: DataColumn<BatchRow>[] = [
    { key: "product", label: "Product", render: (row) => <ProductName row={row} /> },
    { key: "batch", label: "Batch", render: (row) => row.batch_no },
    { key: "quantity", label: "On hand", render: (row) => row.quantity },
    { key: "expiry", label: "Expiry date", render: (row) => stockDate(row.expiry_date) },
    {
      key: "status",
      label: "Expiry status",
      render: (row) => {
        const bucket = expiryBucket(row.days_to_expiry);
        return (
          <span
            className={`whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${expiryColors[bucket]}`}
          >
            {expiryLabels[bucket]}
          </span>
        );
      },
    },
    {
      key: "value",
      label: expiryOnly ? "Value at cost" : "Unit cost",
      render: (row) => (
        <StockMoney amount={expiryOnly ? row.quantity * row.cost_price : row.cost_price} />
      ),
    },
  ];
  if (canAdjust) {
    columns.push({
      key: "actions",
      label: "Actions",
      render: (row) =>
        (!expiryOnly || row.days_to_expiry < 0) && (
          <AdjustmentDialog
            batch={row}
            canApprove={canApprove}
            threshold={threshold}
            writeOff={expiryOnly}
          />
        ),
    });
  }

  return (
    <div className={tableClass}>
      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        emptyMessage={
          expiryOnly ? "No batches expire within 180 days." : "No batches in this branch."
        }
      />
    </div>
  );
}

const movementColumns: DataColumn<MovementRow>[] = [
  { key: "date", label: "Date", render: (row) => stockDate(row.movement_date) },
  { key: "product", label: "Product", render: (row) => <ProductName row={row} /> },
  { key: "batch", label: "Batch", render: (row) => row.batch_no },
  { key: "type", label: "Type", render: (row) => movementLabels[row.type] },
  {
    key: "quantity",
    label: "Change",
    render: (row) => (row.quantity > 0 ? `+${row.quantity}` : row.quantity),
  },
  {
    key: "user",
    label: "User",
    render: (row) =>
      row.full_name ??
      (row.user_id ? <span className="break-all text-xs">{row.user_id}</span> : "—"),
  },
  { key: "notes", label: "Notes", render: (row) => row.notes ?? "—" },
];

export function MovementTable({ rows }: { rows: MovementRow[] }) {
  return (
    <div className={tableClass}>
      <DataTable
        rows={rows}
        columns={movementColumns}
        getRowKey={(row) => row.id}
        emptyMessage="No stock movements match these filters."
      />
    </div>
  );
}
