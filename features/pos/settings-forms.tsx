"use client";

import { TestPrinter } from "./receipt-printer";

import { Button } from "@/components/ui/button";
import {
  ActionFeedback,
  fieldClassName,
  labelClassName,
  useAdminAction,
} from "@/features/admin/components/action-feedback";
import {
  deleteRegisterAction,
  saveEligibilityAction,
  savePosSettingAction,
  saveRegisterAction,
  setPinAction,
} from "./settings-actions";
import {
  defaultRegisterConfig,
  posSettings,
  registerConfigSchema,
  type PosKey,
  type Register,
} from "./settings-schema";

function Toggle({ name, label, checked }: { name: string; label: string; checked: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      <input name={name} type="checkbox" defaultChecked={checked} /> {label}
    </label>
  );
}

export function RegisterForm({ branch, register }: { branch: string; register?: Register }) {
  const [state, action, pending] = useAdminAction(saveRegisterAction);
  const [deleteState, deleteAction, deleting] = useAdminAction(deleteRegisterAction);
  const config =
    registerConfigSchema.safeParse(register?.config ?? defaultRegisterConfig).data ??
    defaultRegisterConfig;
  return (
    <article className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <h2 className="font-heading font-semibold">{register?.name ?? "New register"}</h2>
      <form action={action} className="space-y-4">
        <input type="hidden" name="id" value={register?.id ?? ""} />
        <input type="hidden" name="branch" value={branch} />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label className={labelClassName}>
            Name
            <input
              className={fieldClassName}
              name="name"
              defaultValue={register?.name}
              maxLength={120}
              required
            />
          </label>
          <label className={labelClassName}>
            Printer mode
            <select className={fieldClassName} name="print_mode" defaultValue={config.print_mode}>
              <option value="browser">Browser print</option>
              <option value="escpos_serial">ESC/POS serial</option>
              <option value="none">None</option>
            </select>
          </label>
          <label className={labelClassName}>
            Paper width
            <select className={fieldClassName} name="paper_width" defaultValue={config.paper_width}>
              <option value={58}>58 mm</option>
              <option value={80}>80 mm</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-4">
          <Toggle name="active" label="Active" checked={register?.is_active ?? true} />
          <Toggle name="auto_print" label="Print automatically" checked={config.auto_print} />
          <Toggle
            name="open_drawer_on_cash"
            label="Open drawer on cash payment"
            checked={config.open_drawer_on_cash}
          />
        </div>
        <ActionFeedback state={state} />
        <Button type="submit" disabled={pending || deleting}>
          {pending ? "Saving…" : "Save register"}
        </Button>
      </form>
      {register && (
        <form
          action={deleteAction}
          onSubmit={(event) => {
            if (!window.confirm(`Delete register ${register.name}?`)) event.preventDefault();
          }}
          className="space-y-2"
        >
          <input type="hidden" name="id" value={register.id} />
          <ActionFeedback state={deleteState} />
          <Button type="submit" variant="destructive" disabled={pending || deleting}>
            Delete register
          </Button>
        </form>
      )}
      {register && <TestPrinter scope={register.id} config={config} />}
    </article>
  );
}

function NumericField({
  name,
  label,
  value,
  minimum,
  maximum,
  step,
}: {
  name: string;
  label: string;
  value: unknown;
  minimum: number;
  maximum?: number;
  step: string;
}) {
  return (
    <label className={labelClassName}>
      {label}
      <input
        className={fieldClassName}
        name={name}
        type="number"
        defaultValue={Number(value)}
        min={minimum}
        max={maximum}
        step={step}
        required
      />
    </label>
  );
}

function SettingFields({ setting, value }: { setting: PosKey; value: unknown }) {
  const label = posSettings[setting].label;
  const values = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  switch (setting) {
    case "prices_include_vat":
      return <p className="text-sm">Prices include VAT.</p>;
    case "blind_cash_count":
    case "void_requires_open_shift":
      return <Toggle name="value" label={label} checked={value === true} />;
    case "vat_rate":
      return (
        <NumericField
          name="value"
          label={label}
          value={value}
          minimum={0}
          maximum={100}
          step="any"
        />
      );
    case "refund_window_days":
      return (
        <NumericField
          name="value"
          label={label}
          value={value}
          minimum={0}
          maximum={2147483647}
          step="1"
        />
      );
    case "pin_lockout":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <NumericField
            name="attempts"
            label="Failed attempts"
            value={values.attempts}
            minimum={1}
            maximum={2147483647}
            step="1"
          />
          <NumericField
            name="minutes"
            label="Lockout (minutes)"
            value={values.minutes}
            minimum={1}
            maximum={2147483647}
            step="1"
          />
        </div>
      );
    case "senior_pwd":
      return (
        <div className="grid gap-3">
          <NumericField
            name="rate"
            label="Discount rate (%)"
            value={values.rate}
            minimum={0}
            maximum={100}
            step="any"
          />
          <Toggle
            name="enabled"
            label="Enable Senior/PWD discount"
            checked={values.enabled === true}
          />
          <Toggle
            name="vat_exempt"
            label="Apply VAT exemption"
            checked={values.vat_exempt === true}
          />
        </div>
      );
    case "manual_discount_caps":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {(["cashier", "pharmacist", "manager", "owner"] as const).map((role) => (
            <NumericField
              key={role}
              name={role}
              label={role[0].toUpperCase() + role.slice(1)}
              value={values[role]}
              minimum={0}
              maximum={100}
              step="any"
            />
          ))}
        </div>
      );
    default:
      return (
        <label className={labelClassName}>
          {label}
          <textarea
            className={`${fieldClassName} py-2`}
            name="value"
            defaultValue={Array.isArray(value) ? value.join("\n") : String(value ?? "")}
          />
        </label>
      );
  }
}

export function PosSettingForm({
  setting,
  branch,
  value,
}: {
  setting: PosKey;
  branch: string;
  value: unknown;
}) {
  const [state, action, pending] = useAdminAction(savePosSettingAction);
  if (setting === "prices_include_vat")
    return (
      <div className="rounded-xl border bg-card p-4">
        <SettingFields setting={setting} value={value} />
      </div>
    );
  return (
    <form action={action} className="space-y-3 rounded-xl border bg-card p-4">
      <input type="hidden" name="key" value={setting} />
      <input type="hidden" name="branch" value={branch} />
      {["senior_pwd", "manual_discount_caps", "pin_lockout"].includes(setting) && (
        <h2 className="font-semibold">{posSettings[setting].label}</h2>
      )}
      <SettingFields setting={setting} value={value} />
      <ActionFeedback state={state} />
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

export function PinForm() {
  const [state, action, pending] = useAdminAction(setPinAction);
  return (
    <form action={action} className="max-w-md space-y-4 rounded-xl border bg-card p-5">
      <p className="text-sm text-muted-foreground">
        Use four to eight digits. Leave the current PIN blank when setting your first PIN.
      </p>
      {(["old", "next", "confirm"] as const).map((key) => (
        <label className={labelClassName} key={key}>
          {{ old: "Current PIN", next: "New PIN", confirm: "Confirm new PIN" }[key]}
          <input
            className={fieldClassName}
            type="password"
            inputMode="numeric"
            name={key}
            pattern="[0-9]{4,8}"
            maxLength={8}
            required={key !== "old"}
            autoComplete={key === "old" ? "current-password" : "new-password"}
          />
        </label>
      ))}
      <ActionFeedback state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save PIN"}
      </Button>
    </form>
  );
}

export function EligibilityForm({ id, eligible }: { id: string; eligible: boolean }) {
  const [state, action, pending] = useAdminAction(saveEligibilityAction);
  return (
    <form action={action} className="max-w-lg space-y-4 rounded-xl border bg-card p-5">
      <input type="hidden" name="id" value={id} />
      <Toggle name="eligible" label="Eligible for Senior/PWD discount" checked={eligible} />
      <ActionFeedback state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save eligibility"}
      </Button>
    </form>
  );
}
