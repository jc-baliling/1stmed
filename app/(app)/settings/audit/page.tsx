import Link from "next/link";
import { Suspense } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { auditJson, readAudit } from "@/features/compliance/audit";
import { complianceField } from "@/features/compliance/schema";
import { requirePermission } from "@/lib/auth/access";

const fields = [
  ["table", "Table", "text"],
  ["action", "Action", "text"],
  ["user", "User ID", "text"],
  ["row", "Row ID", "text"],
  ["from", "From", "date"],
  ["to", "To", "date"],
] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function AuditLog({ searchParams }: Props) {
  const [, raw] = await Promise.all([requirePermission("audit.read"), searchParams]);
  const filters = Object.fromEntries(
    fields.map(([key]) => [key, typeof raw[key] === "string" ? raw[key] : ""]),
  );
  const { entries, message } = await readAudit(filters, 100);
  const exportQuery = new URLSearchParams(filters).toString();
  return (
    <>
      <form className="flex flex-wrap items-end gap-3">
        {fields.map(([key, label, type]) => (
          <label key={key} className="grid gap-1 text-sm">
            {label}
            <input className={complianceField} name={key} type={type} defaultValue={filters[key]} />
          </label>
        ))}
        <Button type="submit" variant="outline">
          Apply filters
        </Button>
        {entries?.length ? (
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={`/settings/audit/export?${exportQuery}`}
            prefetch={false}
          >
            Export latest 1,000 as CSV
          </Link>
        ) : null}
      </form>
      {message && <p role="alert">{message}</p>}
      {entries?.length ? (
        <ul className="space-y-2">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-xl border bg-card p-3 text-sm">
              <details>
                <summary className="cursor-pointer">
                  <span className="font-medium">
                    {entry.table_name} · {entry.action}
                  </span>
                  <time dateTime={entry.created_at} className="ms-2 text-muted-foreground">
                    {entry.created_at}
                  </time>
                </summary>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 break-all">
                  <dt>User</dt>
                  <dd>{entry.user_id ?? "System"}</dd>
                  <dt>Row</dt>
                  <dd>{entry.row_id ?? "—"}</dd>
                  <dt>Branch</dt>
                  <dd>{entry.branch_id ?? "—"}</dd>
                </dl>
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  <div>
                    <h2>Before</h2>
                    <pre className="overflow-auto rounded-md bg-muted p-2">
                      {auditJson(entry.old_values)}
                    </pre>
                  </div>
                  <div>
                    <h2>After</h2>
                    <pre className="overflow-auto rounded-md bg-muted p-2">
                      {auditJson(entry.new_values)}
                    </pre>
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ul>
      ) : (
        !message && <p className="text-sm text-muted-foreground">No matching audit records.</p>
      )}
    </>
  );
}

export default function AuditPage(props: Props) {
  return (
    <section className="space-y-4">
      <h1 className="font-heading text-3xl font-semibold">Audit log</h1>
      <Suspense fallback={<p role="status">Loading audit records…</p>}>
        <AuditLog {...props} />
      </Suspense>
    </section>
  );
}
