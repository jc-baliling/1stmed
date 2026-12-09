"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  addCustomerAllergy,
  findCustomers,
  readCustomerSensitive,
  removeCustomerAllergy,
  saveCustomer,
  saveCustomerSensitive,
  setPharmacistLicense,
  type SensitiveFields,
} from "./customer-actions";
import { allergies, complianceField, type CustomerChoice, type CustomerDetail } from "./schema";

export function CustomerForm({
  customer,
  onSaved,
}: {
  customer?: CustomerDetail;
  onSaved?(choice: CustomerChoice): void;
}) {
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setMessage("");
        start(async () => {
          const result = await saveCustomer(form);
          if (!result.ok) {
            setMessage(result.message);
            return;
          }
          if (onSaved) onSaved(result.data);
          else if (customer) {
            setMessage("Customer updated.");
            router.refresh();
          } else router.push(`/customers/${result.data.id}`);
        });
      }}
    >
      <input type="hidden" name="id" value={customer?.id ?? ""} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Name
          <input
            className={complianceField}
            name="name"
            required
            maxLength={160}
            defaultValue={customer?.name}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Phone
          <input
            className={complianceField}
            name="phone"
            type="tel"
            defaultValue={customer?.phone ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Birthdate
          <input
            className={complianceField}
            name="birthdate"
            type="date"
            defaultValue={customer?.birthdate ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Email
          <input
            className={complianceField}
            name="email"
            type="email"
            defaultValue={customer?.email ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Sex
          <input
            className={complianceField}
            name="sex"
            maxLength={40}
            defaultValue={customer?.sex ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Address
          <input
            className={complianceField}
            name="address"
            maxLength={500}
            defaultValue={customer?.address ?? ""}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="consent" /> Record customer consent
      </label>
      {customer?.consent_at && (
        <p className="text-xs text-muted-foreground">
          Consent recorded on {customer.consent_at.slice(0, 10)} · Version{" "}
          {customer.consent_text_version}
        </p>
      )}
      {message && (
        <p aria-live="polite" className="text-sm">
          {message}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save customer"}
      </Button>
    </form>
  );
}

export function CustomerPicker({
  onChoose,
  selected,
}: {
  onChoose(customer: CustomerChoice): void;
  selected?: CustomerChoice | null;
}) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<CustomerChoice[] | null>(null);
  const [error, setError] = useState("");
  const [create, setCreate] = useState(false);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void findCustomers(term).then(
        (result) => {
          if (!active) return;
          if (result.ok) {
            setResults(result.data);
            setError("");
          } else {
            setResults([]);
            setError(result.message);
          }
        },
        () => {
          if (active) setError("Could not look up customers.");
        },
      );
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [term]);
  return (
    <div className="space-y-3">
      {selected && <p className="text-sm font-medium">Selected customer · {selected.name}</p>}
      {create ? (
        <div className="space-y-2 rounded-lg border p-3">
          <h3 className="font-semibold">New customer</h3>
          <CustomerForm
            onSaved={(customer) => {
              onChoose(customer);
              setCreate(false);
            }}
          />
          <Button type="button" variant="ghost" onClick={() => setCreate(false)}>
            Back to customer search
          </Button>
        </div>
      ) : (
        <>
          <label className="grid gap-1 text-sm">
            Find a customer
            <input
              className={complianceField}
              placeholder="Name or phone number"
              value={term}
              maxLength={120}
              onChange={(event) => setTerm(event.target.value)}
            />
          </label>
          {!results && !error && (
            <p role="status" className="text-sm text-muted-foreground">
              Loading customers…
            </p>
          )}
          {!!error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {results?.length === 0 && !error && (
            <p className="text-sm text-muted-foreground">No matching customers.</p>
          )}
          <ul className="max-h-52 divide-y overflow-y-auto">
            {results?.map((customer) => (
              <li key={customer.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-2 text-start text-sm hover:bg-muted"
                  onClick={() => onChoose(customer)}
                >
                  <span className="font-medium">{customer.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {customer.phone || customer.birthdate || ""}
                  </span>
                  {customer.has_allergies && (
                    <span className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">
                      Allergies
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <Button type="button" variant="outline" onClick={() => setCreate(true)}>
            New customer
          </Button>
        </>
      )}
    </div>
  );
}

export type AllergyRow = {
  id: string;
  severity: string;
  reaction: string | null;
  active_ingredients: { name: string };
};

export function AllergyForm({
  customer,
  ingredients,
  rows,
}: {
  customer: string;
  ingredients: { id: string; name: string }[];
  rows: AllergyRow[];
}) {
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <section className="space-y-3">
      <ul className="divide-y rounded-lg border">
        {rows.map((row) => (
          <li
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            key={row.id}
          >
            <span>
              {row.active_ingredients.name} · {row.severity}
              {row.reaction && ` · ${row.reaction}`}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                if (!window.confirm("Remove this allergy entry?")) return;
                start(async () => {
                  const result = await removeCustomerAllergy(customer, row.id);
                  setMessage(result.ok ? "Allergy removed." : result.message);
                  if (result.ok) router.refresh();
                });
              }}
            >
              Remove
            </Button>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="px-3 py-2 text-sm text-muted-foreground">No recorded allergies.</li>
        )}
      </ul>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          start(async () => {
            const result = await addCustomerAllergy(form);
            setMessage(result.ok ? "Allergy saved." : result.message);
            if (result.ok) router.refresh();
          });
        }}
      >
        <input type="hidden" name="customer" value={customer} />
        <label className="grid gap-1 text-sm">
          Active ingredient
          <select className={complianceField} name="ingredient" required defaultValue="">
            <option value="">Choose an ingredient</option>
            {ingredients.map((ingredient) => (
              <option value={ingredient.id} key={ingredient.id}>
                {ingredient.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Severity
          <select className={complianceField} name="severity">
            {allergies.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">
          Reaction
          <input name="reaction" maxLength={500} className={complianceField} />
        </label>
        <Button type="submit" className="justify-self-start" disabled={pending}>
          Add allergy
        </Button>
      </form>
      {message && (
        <p aria-live="polite" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}

export function SensitiveCustomerForm({ customer }: { customer: string }) {
  const [values, setValues] = useState<SensitiveFields | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return (
    <section className="space-y-3">
      {!values ? (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError("");
              const result = await readCustomerSensitive(customer);
              if (result.ok) setValues(result.data);
              else setError(result.message);
            })
          }
        >
          {pending ? "Opening…" : "Open sensitive fields"}
        </Button>
      ) : (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            start(async () => {
              const result = await saveCustomerSensitive(form);
              if (result.ok) {
                setValues(null);
                setError("Sensitive fields saved.");
              } else setError(result.message);
            });
          }}
        >
          <input type="hidden" name="id" value={customer} />
          <label className="grid gap-1 text-sm">
            Senior ID
            <input
              className={complianceField}
              name="senior"
              autoComplete="off"
              maxLength={120}
              defaultValue={values.senior_id ?? ""}
            />
          </label>
          <label className="grid gap-1 text-sm">
            PWD ID
            <input
              className={complianceField}
              name="pwd"
              autoComplete="off"
              maxLength={120}
              defaultValue={values.pwd_id ?? ""}
            />
          </label>
          <label className="grid gap-1 text-sm sm:col-span-2">
            Medical notes
            <textarea
              className={`${complianceField} p-2`}
              name="notes"
              autoComplete="off"
              maxLength={2000}
              defaultValue={values.medical_notes ?? ""}
            />
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              Save sensitive fields
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setValues(null)}
            >
              Close
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p aria-live="polite" className="text-sm">
          {error}
        </p>
      )}
    </section>
  );
}

export function PharmacistLicenseForm({
  user,
}: {
  user: {
    id: string;
    full_name: string;
    is_licensed_pharmacist: boolean;
    prc_license_no: string | null;
  };
}) {
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        start(async () => {
          const result = await setPharmacistLicense(form);
          setMessage(result.ok ? "License status saved." : result.message);
        });
      }}
    >
      <input name="id" type="hidden" value={user.id} />
      <div className="space-y-2">
        <h2 className="text-sm font-semibold">{user.full_name}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="licensed" defaultChecked={user.is_licensed_pharmacist} />{" "}
          Licensed pharmacist
        </label>
      </div>
      <label className="grid gap-1 text-sm">
        PRC license number
        <input
          className={complianceField}
          name="prc"
          maxLength={80}
          defaultValue={user.prc_license_no ?? ""}
        />
      </label>
      <Button type="submit" disabled={pending}>
        Save
      </Button>
      {message && (
        <p className="text-sm" aria-live="polite">
          {message}
        </p>
      )}
    </form>
  );
}
