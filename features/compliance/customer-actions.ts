"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import {
  allergies,
  customerChoice,
  customerSchema,
  type ComplianceResult,
  type CustomerChoice,
} from "./schema";

const optionalId = z.union([z.uuid(), z.literal("")]);
const ok = <T>(data: T): ComplianceResult<T> => ({ ok: true, data });
const fail = (message: string) => ({ ok: false as const, message });

export async function findCustomers(query: string): Promise<ComplianceResult<CustomerChoice[]>> {
  await requirePermission("customer.read");
  const input = z.string().trim().max(120).safeParse(query);
  if (!input.success) return fail("Enter a name or phone number.");
  const client = await createClient();
  const { data, error } = await client.rpc("search_customers", { q: input.data, lim: 30 });
  const parsed = z.array(customerChoice).safeParse(data);
  return error || !parsed.success ? fail("Could not find customers.") : ok(parsed.data);
}

export async function saveCustomer(form: FormData): Promise<ComplianceResult<CustomerChoice>> {
  const id = optionalId.safeParse(form.get("id"));
  if (!id.success) return fail("Choose a customer.");
  const access = await requirePermission(id.data ? "customer.manage" : "customer.create");
  const parsed = customerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Check the name, email address, and birthdate.");
  const client = await createClient();
  let consent: { consent_at: string; consent_text_version: string } | object = {};
  if (form.has("consent")) {
    const { data, error } = await client.rpc("get_setting", {
      p_key: "customer_consent_version",
      p_branch: access.branchId,
      p_default: "v1",
    });
    if (error || typeof data !== "string" || !data.trim())
      return fail("Could not read the current consent version.");
    consent = { consent_at: new Date().toISOString(), consent_text_version: data };
  }
  const fields = { ...parsed.data, ...consent };
  const query = id.data
    ? client.from("customers").update(fields).eq("id", id.data).is("deleted_at", null)
    : client.from("customers").insert(fields);
  const { data, error } = await query.select("id,name,phone,birthdate").single();
  if (error || !data) return fail("Could not save the customer.");
  const { data: search } = await client.rpc("search_customers", { q: data.name, lim: 30 });
  revalidatePath("/customers");
  if (id.data) revalidatePath(`/customers/${id.data}`);
  const choice = z
    .array(customerChoice)
    .safeParse(search)
    .data?.find((customer) => customer.id === data.id);
  return ok(choice ?? { ...data, has_allergies: false });
}

export async function addCustomerAllergy(form: FormData): Promise<ComplianceResult<null>> {
  const access = await requirePermission("customer.manage");
  const parsed = z
    .object({
      customer: z.uuid(),
      ingredient: z.uuid(),
      severity: z.enum(allergies),
      reaction: z.string().trim().max(500),
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Select an ingredient and severity.");
  const client = await createClient();
  const { error } = await client.from("customer_allergies").insert({
    customer_id: parsed.data.customer,
    active_ingredient_id: parsed.data.ingredient,
    severity: parsed.data.severity,
    reaction: parsed.data.reaction || null,
    noted_by: access.userId,
  });
  if (error)
    return fail(
      error.code === "23505"
        ? "This ingredient is already on the allergy list."
        : "Could not save the allergy.",
    );
  revalidatePath(`/customers/${parsed.data.customer}`);
  return ok(null);
}

export async function removeCustomerAllergy(
  customer: string,
  allergy: string,
): Promise<ComplianceResult<null>> {
  await requirePermission("customer.manage");
  if (![customer, allergy].every((value) => z.uuid().safeParse(value).success))
    return fail("Choose an allergy.");
  const client = await createClient();
  const { error } = await client
    .from("customer_allergies")
    .delete()
    .eq("customer_id", customer)
    .eq("id", allergy);
  if (error) return fail("Could not remove the allergy.");
  revalidatePath(`/customers/${customer}`);
  return ok(null);
}

const sensitiveSchema = z.object({
  senior_id: z.string().nullable(),
  pwd_id: z.string().nullable(),
  medical_notes: z.string().nullable(),
});
export type SensitiveFields = z.infer<typeof sensitiveSchema>;

export async function readCustomerSensitive(
  id: string,
): Promise<ComplianceResult<SensitiveFields>> {
  await requirePermission("customer.manage");
  if (!z.uuid().safeParse(id).success) return fail("Choose a customer.");
  const client = await createClient();
  const { data, error } = await client.rpc("get_customer_sensitive", { p_customer_id: id });
  const parsed = sensitiveSchema.safeParse(data);
  if (error) return fail(databaseErrorMessage(error, "Could not open the sensitive fields."));
  return parsed.success ? ok(parsed.data) : fail("Could not open the sensitive fields.");
}

export async function saveCustomerSensitive(form: FormData): Promise<ComplianceResult<null>> {
  await requirePermission("customer.manage");
  const parsed = z
    .object({
      id: z.uuid(),
      senior: z.string().trim().max(120),
      pwd: z.string().trim().max(120),
      notes: z.string().trim().max(2000),
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Check the ID numbers and medical notes.");
  const client = await createClient();
  const { error } = await client.rpc("set_customer_sensitive", {
    p_customer_id: parsed.data.id,
    p_senior_id: parsed.data.senior,
    p_pwd_id: parsed.data.pwd,
    p_notes: parsed.data.notes,
  });
  return error
    ? fail(databaseErrorMessage(error, "Could not save the sensitive fields."))
    : ok(null);
}

export async function setPharmacistLicense(form: FormData): Promise<ComplianceResult<null>> {
  await requirePermission("pharmacist.license.manage");
  const parsed = z
    .object({ id: z.uuid(), prc: z.string().trim().max(80) })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success || (form.has("licensed") && !parsed.data.prc))
    return fail("Enter the pharmacist’s PRC license number.");
  const client = await createClient();
  const { error } = await client.rpc("set_pharmacist_license", {
    p_user_id: parsed.data.id,
    p_licensed: form.has("licensed"),
    p_prc_no: parsed.data.prc || null,
  });
  if (error) return fail(databaseErrorMessage(error, "Could not save pharmacist licensing."));
  revalidatePath("/settings/users");
  return ok(null);
}
