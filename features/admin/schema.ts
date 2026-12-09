import { z } from "zod";
import { isNamedTimeZone } from "@/lib/time-zone";

const optionalText = z
  .string()
  .trim()
  .max(240)
  .transform((value) => value || null);

export const branchSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[a-zA-Z0-9-]+$/),
  address: optionalText,
  phone: optionalText,
  license_no: optionalText,
  pharmacist_in_charge: optionalText,
  tax_id: optionalText,
  timezone: z.string().trim().min(1).max(80).refine(isNamedTimeZone),
  is_active: z.preprocess((value) => value === "on" || value === "true", z.boolean()),
});

export const inviteUserSchema = z.object({
  email: z.string().trim().email().max(254),
  full_name: z.string().trim().min(2).max(120),
  role: z.enum(["cashier", "pharmacist", "inventory_clerk", "manager", "owner"]),
  home_branch_id: z.string().uuid(),
});

export const settingSchema = z.object({
  branch_id: z.string().uuid().optional().or(z.literal("")),
  key: z.enum(["currency", "timezone", "receipt_footer"]),
  value: z.string().trim().max(500),
});
