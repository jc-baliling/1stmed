import { z } from "zod";

const optionalText = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .transform((value) => value || null);
const optionalDate = z.union([z.iso.date(), z.literal("")]).transform((value) => value || null);
export const customerFields =
  "id,name,phone,email,birthdate,sex,address,consent_at,consent_text_version,is_active,deleted_at";
export const customerChoice = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  birthdate: z.string().nullable(),
  has_allergies: z.boolean(),
});
export type CustomerChoice = z.infer<typeof customerChoice>;
export type CustomerDetail = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  birthdate: string | null;
  sex: string | null;
  address: string | null;
  consent_at: string | null;
  consent_text_version: string | null;
};

export const customerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: optionalText(60),
  email: z.union([z.email().max(200), z.literal("")]).transform((value) => value || null),
  birthdate: optionalDate,
  sex: optionalText(40),
  address: optionalText(500),
});

export const allergies = ["mild", "moderate", "severe"] as const;
export const prescriberSchema = z.object({
  name: z.string().trim().min(1).max(160),
  prc_license_no: z.string().trim().min(1).max(80),
  s2_license_no: optionalText(80),
  ptr_no: optionalText(80),
  clinic: optionalText(200),
  phone: optionalText(60),
  is_active: z.boolean(),
});

export const rxStatuses = [
  "pending",
  "verified",
  "partially_dispensed",
  "dispensed",
  "expired",
  "cancelled",
  "rejected",
] as const;
export const rxChecklist = [
  { key: "patient_identified", label: "Patient identified" },
  { key: "prescriber_license_checked", label: "Prescriber license checked" },
  { key: "dates_valid", label: "Dates are valid" },
  { key: "dose_and_quantity_reasonable", label: "Dose and quantity reviewed" },
  { key: "no_alterations", label: "No alterations found" },
  { key: "controlled_form_checked", label: "Controlled prescription form checked" },
] as const;

export const prescriptionSchema = z.object({
  branch_id: z.uuid(),
  customer_id: z.uuid(),
  prescriber_id: z.uuid(),
  rx_date: z.iso.date(),
  rx_type: z.enum(["regular", "controlled"]),
  notes: optionalText(2000),
  image_paths: z.array(
    z.string().regex(/^[0-9a-f-]{36}\/\d{4}\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|pdf)$/u),
  ),
  items: z
    .array(
      z.object({
        product_id: z.uuid(),
        prescribed_qty: z.number().int().positive().max(2147483647),
        refills_allowed: z.number().int().min(0).max(2147483647),
        directions: optionalText(1000),
      }),
    )
    .min(1)
    .max(100),
});

export type ComplianceResult<T> = { ok: true; data: T } | { ok: false; message: string };
export const complianceField =
  "min-h-10 min-w-0 rounded-lg border border-border bg-background px-3 text-sm";
