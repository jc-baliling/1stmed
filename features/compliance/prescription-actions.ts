"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { prescriptionSchema, prescriberSchema, rxChecklist, type ComplianceResult } from "./schema";

const MAX_SCAN_SIZE = 5 * 1024 * 1024;
const fail = (message: string) => ({ ok: false as const, message });
const ok = <T>(data: T): ComplianceResult<T> => ({ ok: true, data });

export async function findPrescriptionProducts(q: string) {
  await requirePermission("rx.capture");
  const query = z.string().trim().min(1).max(120).safeParse(q);
  if (!query.success) return ok([]);
  const client = await createClient();
  const fields = { q: query.data, lim: 12, p_offset: 0, p_category: null, p_status: "active" };
  const results = await Promise.all(
    ["rx", "controlled"].map((rx) => client.rpc("search_products", { ...fields, p_rx_class: rx })),
  );
  if (results.some((result) => result.error))
    return fail("Could not search prescription products.");
  const ids = results.flatMap((result) => (result.data ?? []).map((row: { id: string }) => row.id));
  if (!ids.length) return ok([]);
  const rows = await client
    .from("products")
    .select("id,sku,brand_name,base_unit,rx_class")
    .in("id", ids)
    .order("brand_name");
  return rows.error ? fail("Could not read prescription products.") : ok(rows.data ?? []);
}

export async function savePrescriber(form: FormData) {
  await requirePermission("prescriber.manage");
  const id = z.union([z.uuid(), z.literal("")]).safeParse(form.get("id"));
  const parsed = prescriberSchema.safeParse({
    ...Object.fromEntries(form),
    is_active: form.has("is_active"),
  });
  if (!id.success || !parsed.success)
    return fail("Enter a prescriber name and PRC license number.");
  const client = await createClient();
  const query = id.data
    ? client.from("prescribers").update(parsed.data).eq("id", id.data)
    : client.from("prescribers").insert(parsed.data);
  const { data, error } = await query.select("id,name").single();
  if (error)
    return fail(
      error.code === "23505"
        ? "A prescriber already uses that PRC license number."
        : "Could not save the prescriber.",
    );
  revalidatePath("/prescriptions/prescribers");
  return ok(data);
}

export async function uploadPrescriptionScan(form: FormData) {
  const access = await requirePermission("rx.capture");
  const branch = z.uuid().safeParse(form.get("branch"));
  const file = form.get("scan");
  if (
    !branch.success ||
    (access.role !== "owner" && branch.data !== access.branchId) ||
    !(file instanceof File) ||
    file.size < 1 ||
    file.size > MAX_SCAN_SIZE
  ) {
    return fail("Choose an authorized branch and a scan up to 5 MB.");
  }
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const prefix = String.fromCharCode(...bytes);
  const format = prefix.startsWith("%PDF-")
    ? ["pdf", "application/pdf"]
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      ? ["jpg", "image/jpeg"]
      : prefix.startsWith("\x89PNG\r\n\x1a\n")
        ? ["png", "image/png"]
        : prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP"
          ? ["webp", "image/webp"]
          : null;
  if (!format) return fail("Use a JPG, PNG, WebP, or PDF scan.");
  const path = `${branch.data}/${new Date().getUTCFullYear()}/${crypto.randomUUID()}.${format[0]}`;
  const client = await createClient();
  const { error } = await client.storage
    .from("rx-scans")
    .upload(path, file, { contentType: format[1], upsert: false });
  return error
    ? fail("Could not upload the scan. Check the selected branch and try again.")
    : ok(path);
}

export async function createPrescription(form: FormData) {
  await requirePermission("rx.capture");
  let input: unknown;
  try {
    input = JSON.parse(String(form.get("payload") ?? ""));
  } catch {
    return fail("Check the prescription details.");
  }
  const parsed = prescriptionSchema.safeParse(input);
  if (!parsed.success)
    return fail("Select a patient, prescriber, date, and valid prescription items.");
  const client = await createClient();
  const { data, error } = await client.rpc("create_prescription", { p_payload: parsed.data });
  if (error) return fail(databaseErrorMessage(error, "Could not capture the prescription."));
  const id = z.uuid().safeParse(data);
  if (!id.success) return fail("Could not confirm the prescription was created.");
  revalidatePath("/prescriptions");
  return ok(id.data);
}

export async function updatePrescription(form: FormData) {
  const id = z.uuid().safeParse(form.get("id"));
  const mode = z.enum(["verify", "reject", "cancel"]).safeParse(form.get("mode"));
  if (!id.success || !mode.success) return fail("Choose a prescription and an action.");
  await requirePermission(mode.data === "cancel" ? "rx.read" : "rx.verify");
  const client = await createClient();
  const reason = z.string().trim().min(1).max(1000).safeParse(form.get("reason"));
  if (mode.data !== "verify" && !reason.success) return fail("Enter a reason.");
  const response =
    mode.data === "verify"
      ? await client.rpc("verify_prescription", {
          p_prescription_id: id.data,
          p_checklist: Object.fromEntries(rxChecklist.map(({ key }) => [key, form.has(key)])),
        })
      : await client.rpc(mode.data === "reject" ? "reject_prescription" : "cancel_prescription", {
          p_id: id.data,
          p_reason: reason.data,
        });
  if (response.error)
    return fail(databaseErrorMessage(response.error, "Could not update the prescription."));
  revalidatePath("/prescriptions");
  revalidatePath(`/prescriptions/${id.data}`);
  return ok(null);
}

export async function openPrescriptionScan(id: string, path: string) {
  await requirePermission("rx.read");
  if (!z.uuid().safeParse(id).success || !z.string().min(1).max(120).safeParse(path).success)
    return fail("Choose a prescription scan.");
  const client = await createClient();
  const authorization = await client.rpc("authorize_rx_scan", {
    p_prescription_id: id,
    p_path: path,
  });
  if (authorization.error || authorization.data !== true)
    return fail("You do not have access to this scan.");
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.storage.from("rx-scans").createSignedUrl(path, 60);
    return error || !data ? fail("Could not open the scan.") : ok(data.signedUrl);
  } catch {
    return fail("Could not open the scan.");
  }
}

export async function fetchRxAvailability(customer: string) {
  await requirePermission("rx.capture");
  if (!z.uuid().safeParse(customer).success) return fail("Choose a customer.");
  const client = await createClient();
  const { data, error } = await client.rpc("get_rx_availability", { p_customer_id: customer });
  const parsed = z
    .array(
      z.object({
        id: z.uuid(),
        rx_no: z.string(),
        valid_until: z.string(),
        rx_type: z.enum(["regular", "controlled"]),
        items: z.array(
          z.object({
            id: z.uuid(),
            product_id: z.uuid(),
            product_name: z.string(),
            remaining_qty: z.number().int().positive(),
          }),
        ),
      }),
    )
    .safeParse(data);
  return error || !parsed.success
    ? fail("Could not load verified prescriptions.")
    : ok(parsed.data);
}

export async function findTerminalPharmacists() {
  await requirePermission("rx.capture");
  const client = await createClient();
  const { data, error } = await client.rpc("list_pharmacists");
  const parsed = z
    .array(z.object({ user_id: z.uuid(), full_name: z.string(), prc_license_no: z.string() }))
    .safeParse(data);
  return error || !parsed.success ? fail("Could not load available pharmacists.") : ok(parsed.data);
}

export async function confirmTerminalPharmacist(form: FormData) {
  await requirePermission("rx.capture");
  const parsed = z
    .object({ user_id: z.uuid(), pin: z.string().regex(/^[0-9]{4,8}$/u) })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Choose a pharmacist and enter their PIN.");
  const client = await createClient();
  const { data, error } = await client.rpc("verify_staff_pin", {
    p_user_id: parsed.data.user_id,
    p_pin: parsed.data.pin,
    p_allowed_roles: ["pharmacist", "manager", "owner"],
  });
  if (error) return fail(databaseErrorMessage(error, "Could not verify the pharmacist."));
  return data === true ? ok(null) : fail("The PIN was incorrect or the pharmacist is unavailable.");
}
