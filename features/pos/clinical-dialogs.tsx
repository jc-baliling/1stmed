"use client";

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { CustomerPicker } from "@/features/compliance/customer-forms";
import { PrescriptionCaptureForm } from "@/features/compliance/prescription-forms";
import {
  confirmTerminalPharmacist,
  fetchRxAvailability,
  findTerminalPharmacists,
} from "@/features/compliance/prescription-actions";
import { complianceField, type CustomerChoice } from "@/features/compliance/schema";
import type { CartLine } from "./cart-store";
import { TerminalDialog } from "./terminal-dialog";
import {
  controlledIdentity,
  type ControlledIdentity,
  type PharmacistCredential,
} from "./terminal-schema";

type Verified = Extract<Awaited<ReturnType<typeof fetchRxAvailability>>, { ok: true }>["data"];
export type PrescriptionLink = {
  id: string;
  number: string;
  remaining: number;
  substitution?: string;
};
export type ClinicalSettings = {
  licensed: boolean;
  counseling: { rx: boolean; controlled: boolean; pharmacist_only_otc: boolean };
  idTypes: string[];
  prescribers: { id: string; name: string }[];
  today: string;
  canManagePrescribers: boolean;
};

export function LinkPrescriptionDialog({
  line,
  customer,
  setCustomer,
  branch,
  settings,
  close,
  complete,
}: {
  line: CartLine;
  customer: CustomerChoice | null;
  setCustomer(customer: CustomerChoice): void;
  branch: string;
  settings: ClinicalSettings;
  close(): void;
  complete(link: PrescriptionLink): void;
}) {
  const [records, setRecords] = useState<Verified | null>(null);
  const [selection, setSelection] = useState("");
  const [note, setNote] = useState("");
  const [capture, setCapture] = useState(false);
  const [captured, setCaptured] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [substitutes, setSubstitutes] = useState(false);
  useEffect(() => {
    if (!customer) return;
    let active = true;
    void fetchRxAvailability(customer.id).then(
      (result) => {
        if (!active) return;
        if (result.ok) {
          setRecords(result.data);
          setError("");
        } else {
          setRecords([]);
          setError(result.message);
        }
      },
      () => {
        if (active) {
          setRecords([]);
          setError("Could not load prescriptions.");
        }
      },
    );
    return () => {
      active = false;
    };
  }, [customer, refresh]);
  const available = (records ?? [])
    .flatMap((record) => record.items.map((item) => ({ ...item, record })))
    .filter(
      (item) =>
        (line.rxClass !== "controlled" || item.record.rx_type === "controlled") &&
        (substitutes || item.product_id === line.productId),
    );
  const chosen = available.find((item) => item.id === selection);
  const substitute = chosen && chosen.product_id !== line.productId;
  const fits = chosen && chosen.remaining_qty >= line.qty * line.unit.factor;
  return (
    <TerminalDialog title={`Prescription · ${line.name}`} onClose={close}>
      <div className="space-y-3">
        {!customer ? (
          <CustomerPicker onChoose={setCustomer} />
        ) : (
          <p className="text-sm font-medium">Patient · {customer.name}</p>
        )}
        {customer && capture ? (
          <>
            <PrescriptionCaptureForm
              branch={branch}
              prescribers={settings.prescribers}
              canManagePrescribers={settings.canManagePrescribers}
              today={settings.today}
              initialCustomer={customer}
              initialProduct={{
                id: line.productId,
                sku: "",
                brand_name: line.name,
                base_unit: "base units",
                rx_class: line.rxClass ?? "rx",
              }}
              onCreated={(id) => {
                setCaptured(id);
                setCapture(false);
              }}
            />
            <Button type="button" variant="outline" onClick={() => setCapture(false)}>
              Back
            </Button>
          </>
        ) : (
          customer && (
            <>
              {captured && (
                <p role="status" className="rounded-lg border p-2 text-sm">
                  Captured. Ask a licensed pharmacist to verify it from the prescription queue, then
                  refresh this list.
                </p>
              )}
              {!records && !error && (
                <p role="status" className="text-sm">
                  Loading available prescriptions…
                </p>
              )}
              <label className="grid gap-1 text-sm">
                Verified prescription item
                <select
                  className={complianceField}
                  value={selection}
                  onChange={(event) => setSelection(event.target.value)}
                >
                  <option value="">Choose a prescription item</option>
                  {available.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.record.rx_no} · {item.product_name} · {item.remaining_qty} remaining ·
                      Valid until {item.record.valid_until}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={substitutes}
                  onChange={(event) => {
                    setSubstitutes(event.target.checked);
                    setSelection("");
                  }}
                />{" "}
                Show possible substitutions
              </label>
              {substitute && (
                <label className="grid gap-1 text-sm">
                  Substitution note
                  <input
                    className={complianceField}
                    value={note}
                    maxLength={1000}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
              )}
              {chosen && !fits && (
                <p role="alert" className="text-sm text-destructive">
                  The prescription does not cover this quantity in base units.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => setCapture(true)}>
                  Capture new
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setRecords(null);
                    setRefresh((value) => value + 1);
                  }}
                >
                  Refresh
                </Button>
                <Button
                  type="button"
                  disabled={!chosen || !fits || (!!substitute && !note.trim())}
                  onClick={() => {
                    if (chosen)
                      complete({
                        id: chosen.id,
                        number: chosen.record.rx_no,
                        remaining: chosen.remaining_qty,
                        substitution: substitute ? note.trim() : undefined,
                      });
                  }}
                >
                  Link prescription
                </Button>
              </div>
            </>
          )
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </TerminalDialog>
  );
}

export function PharmacistPinDialog({
  close,
  confirm,
}: {
  close(): void;
  confirm(value: PharmacistCredential): void;
}) {
  const [people, setPeople] = useState<
    { user_id: string; full_name: string; prc_license_no: string }[]
  >([]);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    let active = true;
    void findTerminalPharmacists().then(
      (result) => {
        if (active) {
          if (result.ok) setPeople(result.data);
          else setMessage(result.message);
        }
      },
      () => {
        if (active) setMessage("Could not load pharmacists.");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <TerminalDialog
      title="Pharmacist confirmation"
      onClose={() => {
        if (!pending) close();
      }}
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          start(async () => {
            const result = await confirmTerminalPharmacist(form);
            if (result.ok)
              confirm({ user_id: String(form.get("user_id")), pin: String(form.get("pin")) });
            else setMessage(result.message);
          });
        }}
      >
        <label className="grid gap-1 text-sm">
          Licensed pharmacist
          <select className={complianceField} name="user_id" required defaultValue="">
            <option value="">Choose a pharmacist</option>
            {people.map((person) => (
              <option key={person.user_id} value={person.user_id}>
                {person.full_name} · {person.prc_license_no}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Pharmacist PIN
          <input
            className={complianceField}
            name="pin"
            required
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4,8}"
            maxLength={8}
            autoComplete="off"
          />
        </label>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <Button type="submit" disabled={pending || !people.length}>
          {pending ? "Checking…" : "Confirm pharmacist"}
        </Button>
      </form>
    </TerminalDialog>
  );
}

export function ControlledIdentityDialog({
  choices,
  value,
  close,
  confirm,
}: {
  choices: string[];
  value: ControlledIdentity | null;
  close(): void;
  confirm(value: ControlledIdentity): void;
}) {
  const [error, setError] = useState("");
  return (
    <TerminalDialog title="Controlled prescription details" onClose={close}>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = controlledIdentity.safeParse(
            Object.fromEntries(new FormData(event.currentTarget)),
          );
          if (parsed.success) confirm(parsed.data);
          else setError("Complete all identification and prescription details.");
        }}
      >
        <label className="grid gap-1 text-sm">
          ID type
          <select
            className={complianceField}
            name="id_type"
            defaultValue={value?.id_type ?? ""}
            required
          >
            <option value="">Choose an ID type</option>
            {choices.map((choice) => (
              <option key={choice}>{choice}</option>
            ))}
          </select>
        </label>
        {(
          [
            ["id_no", "ID number", 120],
            ["patient_address", "Patient address", 500],
            ["rx_serial_no", "Prescription serial number", 120],
            ["special_form_no", "Special form number", 120],
          ] as const
        ).map(([key, label, max]) => (
          <label key={key} className="grid gap-1 text-sm">
            {label}
            <input
              className={complianceField}
              name={key}
              defaultValue={value?.[key] ?? ""}
              autoComplete="off"
              maxLength={max}
              required
            />
          </label>
        ))}
        {error && (
          <p className="text-sm text-destructive sm:col-span-2" role="alert">
            {error}
          </p>
        )}
        <Button type="submit">Save details</Button>
      </form>
    </TerminalDialog>
  );
}
