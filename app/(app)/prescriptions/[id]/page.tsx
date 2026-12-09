import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import {
  PrescriptionControls,
  PrescriptionScanLinks,
} from "@/features/compliance/prescription-forms";
import { requirePermission } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

type Props = { params: Promise<{ id: string }> };
type Detail = {
  id: string;
  rx_no: string;
  rx_type: string;
  rx_date: string;
  valid_until: string;
  status: string;
  notes: string | null;
  reject_reason: string | null;
  image_paths: string[];
  customers: { name: string };
  prescribers: { name: string };
};
type Item = {
  id: string;
  prescribed_qty: number;
  refills_allowed: number;
  dispensed_qty: number;
  directions: string | null;
  products: { brand_name: string; base_unit: string };
};

async function Prescription({ params }: Props) {
  const [{ id }, access] = await Promise.all([params, requirePermission("rx.read")]);
  if (!z.uuid().safeParse(id).success) notFound();
  const client = await createClient();
  const [rx, items, profile] = await Promise.all([
    client
      .from("prescriptions")
      .select(
        "id,rx_no,rx_type,rx_date,valid_until,status,notes,reject_reason,image_paths,customers(name),prescribers(name)",
      )
      .eq("id", id)
      .maybeSingle(),
    client
      .from("prescription_items")
      .select(
        "id,prescribed_qty,refills_allowed,dispensed_qty,directions,products(brand_name,base_unit)",
      )
      .eq("prescription_id", id),
    client
      .from("profiles")
      .select("is_licensed_pharmacist,prc_license_no")
      .eq("id", access.userId)
      .single(),
  ]);
  if (rx.error || items.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load the prescription.
      </p>
    );
  if (!rx.data) notFound();
  const row = rx.data as unknown as Detail;
  const lines = items.data as unknown as Item[];
  const history = lines.length
    ? await client
        .from("dispensing_logs")
        .select(
          "id,event_type,created_at,pharmacist_name_snapshot,pharmacist_prc_snapshot,counseling_done",
        )
        .in(
          "prescription_item_id",
          lines.map((item) => item.id),
        )
        .order("created_at", { ascending: false })
    : null;
  const licensed = !!profile.data?.is_licensed_pharmacist && !!profile.data?.prc_license_no;
  return (
    <>
      <header className="space-y-1">
        <h1 className="font-heading text-3xl font-semibold">{row.rx_no}</h1>
        <p className="text-sm text-muted-foreground">
          {row.customers.name} · {row.prescribers.name}
        </p>
        <p className="text-sm text-muted-foreground">
          Dated {row.rx_date} · Valid until {row.valid_until} ·{" "}
          <span className="capitalize">{row.status.replaceAll("_", " ")}</span>
        </p>
        {row.notes && <p className="whitespace-pre-wrap text-sm">{row.notes}</p>}
        {row.reject_reason && <p className="whitespace-pre-wrap text-sm">{row.reject_reason}</p>}
      </header>
      <section className="space-y-2 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">Prescription items</h2>
        <ul className="divide-y">
          {lines.map((item) => (
            <li className="py-2 text-sm" key={item.id}>
              <p className="font-medium">{item.products.brand_name}</p>
              <p className="text-muted-foreground">
                {item.prescribed_qty} {item.products.base_unit} prescribed · {item.refills_allowed}{" "}
                refills · {item.dispensed_qty} dispensed ·{" "}
                {item.prescribed_qty * (1 + item.refills_allowed) - item.dispensed_qty} remaining
              </p>
              {item.directions && <p>{item.directions}</p>}
            </li>
          ))}
        </ul>
      </section>
      {!!row.image_paths.length && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Prescription scans</h2>
          <PrescriptionScanLinks id={id} paths={row.image_paths} />
        </section>
      )}
      {!!history?.data?.length && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Dispensing history</h2>
          <ul>
            {history.data.map((event) => (
              <li className="text-sm" key={event.id}>
                {event.created_at.slice(0, 10)} · {event.event_type} ·{" "}
                {event.pharmacist_name_snapshot ?? "—"}
              </li>
            ))}
          </ul>
        </section>
      )}
      <PrescriptionControls
        id={id}
        controlled={row.rx_type === "controlled"}
        canVerify={licensed && row.status === "pending"}
        canReject={licensed && row.status === "pending"}
        canCancel={
          ["pending", "verified"].includes(row.status) &&
          lines.every((item) => item.dispensed_qty === 0)
        }
      />
    </>
  );
}
export default function PrescriptionPage(props: Props) {
  return (
    <section className="space-y-4">
      <Link href="/prescriptions" className="text-sm text-primary hover:underline">
        Back to prescriptions
      </Link>
      <Suspense
        fallback={
          <p role="status" className="text-sm">
            Loading prescription…
          </p>
        }
      >
        <Prescription {...props} />
      </Suspense>
    </section>
  );
}
