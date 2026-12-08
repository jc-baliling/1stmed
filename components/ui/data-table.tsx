import type { ReactNode } from "react";

export type DataColumn<Row> = {
  key: string;
  label: string;
  render: (row: Row) => ReactNode;
};

export function DataTable<Row>({
  rows,
  columns,
  getRowKey,
  emptyMessage = "No records to display.",
}: {
  rows: Row[];
  columns: DataColumn<Row>[];
  getRowKey: (row: Row) => string;
  emptyMessage?: string;
}) {
  if (rows.length === 0) {
    return <p className="px-5 py-8 text-sm text-gray-500 dark:text-gray-400">{emptyMessage}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[600px] text-start text-sm">
        <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-950 dark:text-gray-400">
          <tr>
            {columns.map((column) => (
              <th className="px-5 py-3 text-start font-medium" key={column.key}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {rows.map((row) => (
            <tr key={getRowKey(row)}>
              {columns.map((column) => (
                <td className="px-5 py-4 text-gray-700 dark:text-gray-300" key={column.key}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
