import { z } from "zod";

export const scopeFieldClass = "h-9 rounded-lg border border-border bg-background px-3 text-sm";

export const registerConfigSchema = z.object({
  print_mode: z.enum(["browser", "escpos_serial", "none"]),
  paper_width: z.union([z.literal(58), z.literal(80)]),
  auto_print: z.boolean(),
  open_drawer_on_cash: z.boolean(),
});

export const defaultRegisterConfig: RegisterConfig = {
  print_mode: "browser",
  paper_width: 80,
  auto_print: true,
  open_drawer_on_cash: false,
};
export type RegisterConfig = z.infer<typeof registerConfigSchema>;
export type Register = {
  id: string;
  branch_id: string;
  name: string;
  is_active: boolean;
  config: RegisterConfig;
};

const percent = z.number().min(0).max(100);
const whole = z.number().int().min(0).max(2147483647);
export const posSettingSchemas = {
  vat_rate: percent,
  prices_include_vat: z.literal(true),
  senior_pwd: z.object({ enabled: z.boolean(), rate: percent, vat_exempt: z.boolean() }),
  manual_discount_caps: z.object({
    cashier: percent,
    pharmacist: percent,
    manager: percent,
    owner: percent,
  }),
  pin_lockout: z.object({ attempts: whole.min(1), minutes: whole.min(1) }),
  blind_cash_count: z.boolean(),
  receipt_header_lines: z.array(z.string()),
  receipt_footer: z.string(),
  receipt_legal_text: z.string(),
  void_requires_open_shift: z.boolean(),
  refund_window_days: whole,
};
export type PosKey = keyof typeof posSettingSchemas;

export const posSettings: Record<PosKey, { label: string; defaultValue: unknown }> = {
  vat_rate: { label: "VAT rate (%)", defaultValue: 12 },
  prices_include_vat: { label: "Prices include VAT", defaultValue: true },
  senior_pwd: {
    label: "Senior/PWD discount",
    defaultValue: { enabled: true, rate: 20, vat_exempt: true },
  },
  manual_discount_caps: {
    label: "Manual discount caps (%)",
    defaultValue: { cashier: 5, pharmacist: 5, manager: 20, owner: 100 },
  },
  pin_lockout: { label: "PIN lockout", defaultValue: { attempts: 5, minutes: 10 } },
  blind_cash_count: { label: "Blind cash count", defaultValue: true },
  receipt_header_lines: { label: "Receipt header lines", defaultValue: [] },
  receipt_footer: { label: "Receipt footer", defaultValue: "Thank you!" },
  receipt_legal_text: { label: "Receipt legal text", defaultValue: "" },
  void_requires_open_shift: { label: "Require an open shift for voids", defaultValue: true },
  refund_window_days: { label: "Refund window (days)", defaultValue: 7 },
};

export const posSettingKeys = Object.keys(posSettings) as PosKey[];

export function readPosSetting(key: PosKey, form: FormData): unknown {
  const number = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  };
  switch (key) {
    case "senior_pwd":
      return {
        enabled: form.has("enabled"),
        rate: number("rate"),
        vat_exempt: form.has("vat_exempt"),
      };
    case "manual_discount_caps":
      return {
        cashier: number("cashier"),
        pharmacist: number("pharmacist"),
        manager: number("manager"),
        owner: number("owner"),
      };
    case "pin_lockout":
      return { attempts: number("attempts"), minutes: number("minutes") };
    case "receipt_header_lines":
      return String(form.get("value") ?? "")
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean);
    case "blind_cash_count":
    case "void_requires_open_shift":
      return form.has("value");
    case "prices_include_vat":
      return true;
    case "vat_rate":
    case "refund_window_days":
      return number("value");
    default:
      return String(form.get("value") ?? "").trim();
  }
}
