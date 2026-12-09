"use server";

import { z } from "zod";
import { getUserAccess } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { csvCell } from "./audit";

const exportSchema = z.object({
  branch: z.uuid(),
  product: z.union([z.uuid(), z.literal("")]).optional(),
  batch: z.string().max(120).optional(),
  type: z
    .enum([
      "opening_balance",
      "receipt",
      "dispense",
      "dispense_reversal",
      "adjustment",
      "writeoff",
      "transfer_in",
      "transfer_out",
      "",
    ])
    .optional(),
  from: z.union([z.iso.date(), z.literal("")]).optional(),
  to: z.union([z.iso.date(), z.literal("")]).optional(),
});

export async function exportControlledRegister(input: unknown) {
  const filters = exportSchema.safeParse(input);
  if (!filters.success) return { error: "Check the register filters." };
  const { branch, product, batch, type, from, to } = filters.data;
  const access = await getUserAccess();
  if (
    !access ||
    !hasPermission(access.role, "controlled.register.read") ||
    (access.role !== "owner" && access.branchId !== branch)
  )
    return { error: "You cannot export this branch." };
  const client = await createClient();
  const authorization = await client.rpc("authorize_controlled_export", { p_branch: branch });
  if (authorization.error) return { error: "Could not authorize and log the export." };
  const query = client
    .from("v_controlled_register")
    .select(
      "seq,created_at,entry_type,sku,brand_name,batch_no,quantity,balance_after,patient_name,patient_address,id_type,id_no,prescriber_name_snapshot,prescriber_prc_snapshot,prescriber_s2_snapshot,rx_no,rx_serial_no,special_form_no,pharmacist_name_snapshot,pharmacist_prc_snapshot,notes",
    )
    .eq("branch_id", branch)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(1000);
  if (product) query.eq("product_id", product);
  if (batch?.trim()) query.eq("batch_no", batch.trim());
  if (type) query.eq("entry_type", type);
  if (from) query.gte("created_at", `${from}T00:00:00+08:00`);
  if (to) query.lte("created_at", `${to}T23:59:59.999999+08:00`);
  const { data, error } = await query;
  if (error) return { error: "Could not read the register." };
  const header =
    "Sequence,Time,Movement,SKU,Product,Batch,Quantity,Balance,Patient,Patient address,ID type,ID number,Prescriber,Prescriber PRC,Prescriber S2,Rx number,Rx serial,Special form,Pharmacist,Pharmacist PRC,Notes";
  const rows = data.map((entry) =>
    [
      String(entry.seq),
      entry.created_at,
      entry.entry_type,
      entry.sku,
      entry.brand_name,
      entry.batch_no,
      String(entry.quantity),
      String(entry.balance_after),
      entry.patient_name,
      entry.patient_address,
      entry.id_type,
      entry.id_no,
      entry.prescriber_name_snapshot,
      entry.prescriber_prc_snapshot,
      entry.prescriber_s2_snapshot,
      entry.rx_no,
      entry.rx_serial_no,
      entry.special_form_no,
      entry.pharmacist_name_snapshot,
      entry.pharmacist_prc_snapshot,
      entry.notes,
    ]
      .map(csvCell)
      .join(","),
  );
  return { csv: [header, ...rows].join("\r\n") };
}
