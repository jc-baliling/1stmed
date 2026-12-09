"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { CustomerPicker } from "./customer-forms";
import {
  createPrescription,
  findPrescriptionProducts,
  openPrescriptionScan,
  savePrescriber,
  updatePrescription,
  uploadPrescriptionScan,
} from "./prescription-actions";
import { complianceField, rxChecklist, type CustomerChoice } from "./schema";

export type Prescriber = {
  id: string;
  name: string;
  prc_license_no: string;
  s2_license_no: string | null;
  ptr_no: string | null;
  clinic: string | null;
  phone: string | null;
  is_active: boolean;
};
type PrescriberChoice = Pick<Prescriber, "id" | "name">;
type Product = { id: string; sku: string; brand_name: string; base_unit: string; rx_class: string };
type RxLine = {
  id: string;
  product: Product;
  quantity: string;
  refills: string;
  directions: string;
};

export function PrescriberForm({
  prescriber,
  onSaved,
}: {
  prescriber?: Prescriber;
  onSaved?(prescriber: PrescriberChoice): void;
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
        start(async () => {
          const result = await savePrescriber(form);
          if (!result.ok) {
            setMessage(result.message);
            return;
          }
          setMessage("Prescriber saved.");
          if (onSaved) onSaved(result.data);
          else router.refresh();
        });
      }}
    >
      <input type="hidden" name="id" value={prescriber?.id ?? ""} />
      <div className="grid gap-2 sm:grid-cols-2">
        {(
          [
            ["name", "Name", true],
            ["prc_license_no", "PRC license number", true],
            ["s2_license_no", "S2 license number", false],
            ["ptr_no", "PTR number", false],
            ["clinic", "Clinic", false],
            ["phone", "Phone", false],
          ] as const
        ).map(([key, label, required]) => (
          <label className="grid gap-1 text-sm" key={key}>
            {label}
            <input
              className={complianceField}
              name={key}
              required={required}
              defaultValue={prescriber?.[key] ?? ""}
            />
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_active" defaultChecked={prescriber?.is_active ?? true} />{" "}
        Active
      </label>
      {message && (
        <p className="text-sm" aria-live="polite">
          {message}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save prescriber"}
      </Button>
    </form>
  );
}

export function PrescriptionCaptureForm({
  branch,
  prescribers,
  canManagePrescribers,
  today,
  initialCustomer,
  initialProduct,
  onCreated,
  canRead = true,
}: {
  branch: string;
  prescribers: PrescriberChoice[];
  canManagePrescribers: boolean;
  today: string;
  initialCustomer?: CustomerChoice | null;
  initialProduct?: Product;
  onCreated?(id: string): void;
  canRead?: boolean;
}) {
  const router = useRouter();
  const [customer, setCustomer] = useState(initialCustomer ?? null);
  const [prescriber, setPrescriber] = useState("");
  const [choices, setChoices] = useState(prescribers);
  const [newPrescriber, setNewPrescriber] = useState(false);
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  const [lines, setLines] = useState<RxLine[]>(
    initialProduct
      ? [
          {
            id: initialProduct.id,
            product: initialProduct,
            quantity: "1",
            refills: "0",
            directions: "",
          },
        ]
      : [],
  );
  const [message, setMessage] = useState("");
  const [captured, setCaptured] = useState(false);
  const [pending, start] = useTransition();
  const [uploading, upload] = useTransition();
  useEffect(() => {
    if (!query.trim()) return;
    let active = true;
    const timer = window.setTimeout(
      () =>
        void findPrescriptionProducts(query).then(
          (result) => {
            if (active) setProducts(result.ok ? result.data : []);
          },
          () => {
            if (active) setProducts([]);
          },
        ),
      220,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);
  function edit(id: string, key: "quantity" | "refills" | "directions", value: string) {
    setLines(lines.map((line) => (line.id === id ? { ...line, [key]: value } : line)));
  }
  function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    const pendingFiles = Array.from(files);
    setMessage("");
    upload(async () => {
      for (const file of pendingFiles) {
        const form = new FormData();
        form.set("branch", branch);
        form.set("scan", file);
        try {
          const result = await uploadPrescriptionScan(form);
          if (!result.ok) {
            setMessage(result.message);
            return;
          }
          setPaths((saved) => [...saved, result.data]);
        } catch {
          setMessage("Scan upload failed. Check the file size and try again.");
          return;
        }
      }
    });
  }
  return (
    <div className="space-y-4">
      <div className="rounded-lg border p-3">
        {customer ? (
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Patient · {customer.name}</p>
            <Button type="button" variant="outline" onClick={() => setCustomer(null)}>
              Change patient
            </Button>
          </div>
        ) : (
          <CustomerPicker onChoose={setCustomer} />
        )}
      </div>
      {newPrescriber && (
        <div className="space-y-2 rounded-lg border p-3">
          <h3 className="font-semibold">New prescriber</h3>
          <PrescriberForm
            onSaved={(entry) => {
              setChoices([...choices, entry]);
              setPrescriber(entry.id);
              setNewPrescriber(false);
            }}
          />
          <Button type="button" variant="outline" onClick={() => setNewPrescriber(false)}>
            Cancel
          </Button>
        </div>
      )}
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!customer || !prescriber || !lines.length || uploading) {
            setMessage("Select a patient, prescriber, and at least one item.");
            return;
          }
          const values = new FormData(event.currentTarget);
          const form = new FormData();
          form.set(
            "payload",
            JSON.stringify({
              branch_id: branch,
              customer_id: customer.id,
              prescriber_id: prescriber,
              rx_date: values.get("rx_date"),
              rx_type: values.get("rx_type"),
              notes: values.get("notes"),
              image_paths: paths,
              items: lines.map((line) => ({
                product_id: line.product.id,
                prescribed_qty: Number(line.quantity),
                refills_allowed: Number(line.refills),
                directions: line.directions,
              })),
            }),
          );
          start(async () => {
            const result = await createPrescription(form);
            if (!result.ok) {
              setMessage(result.message);
              return;
            }
            if (onCreated) onCreated(result.data);
            else if (canRead) router.push(`/prescriptions/${result.data}`);
            else setCaptured(true);
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            Prescriber
            <select
              className={complianceField}
              value={prescriber}
              required
              onChange={(event) => setPrescriber(event.target.value)}
            >
              <option value="">Choose a prescriber</option>
              {choices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {canManagePrescribers && (
            <Button
              type="button"
              variant="outline"
              className="self-end justify-self-start"
              onClick={() => setNewPrescriber(true)}
            >
              New prescriber
            </Button>
          )}
          <label className="grid gap-1 text-sm">
            Prescription date
            <input
              name="rx_date"
              className={complianceField}
              type="date"
              defaultValue={today}
              max={today}
              required
            />
          </label>
          <label className="grid gap-1 text-sm">
            Type
            <select name="rx_type" className={complianceField}>
              <option value="regular">Regular</option>
              <option value="controlled">Controlled</option>
            </select>
          </label>
        </div>
        <label className="grid gap-1 text-sm">
          Find an Rx or controlled product
          <input
            className={complianceField}
            type="search"
            value={query}
            maxLength={120}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {query.trim() && (
          <div className="flex flex-wrap gap-2">
            {products.map((product) => (
              <Button
                type="button"
                variant="outline"
                key={product.id}
                onClick={() => {
                  setLines([
                    ...lines,
                    {
                      id: crypto.randomUUID(),
                      product,
                      quantity: "1",
                      refills: "0",
                      directions: "",
                    },
                  ]);
                  setQuery("");
                  setProducts([]);
                }}
              >
                {product.brand_name} · {product.sku}
              </Button>
            ))}
          </div>
        )}
        {lines.map((line) => (
          <fieldset className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2" key={line.id}>
            <legend className="px-1 text-sm font-semibold">
              {line.product.brand_name} · {line.product.rx_class}
            </legend>
            <label className="grid gap-1 text-sm">
              Prescribed quantity ({line.product.base_unit})
              <input
                className={complianceField}
                type="number"
                inputMode="numeric"
                value={line.quantity}
                min="1"
                required
                onChange={(event) => edit(line.id, "quantity", event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Refills
              <input
                className={complianceField}
                type="number"
                inputMode="numeric"
                value={line.refills}
                min="0"
                required
                onChange={(event) => edit(line.id, "refills", event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">
              Directions
              <input
                className={complianceField}
                value={line.directions}
                maxLength={1000}
                onChange={(event) => edit(line.id, "directions", event.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => setLines(lines.filter((row) => row.id !== line.id))}
            >
              Remove item
            </Button>
          </fieldset>
        ))}
        <label className="grid gap-1 text-sm">
          Private prescription scans
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            multiple
            disabled={uploading || pending}
            onChange={(event) => {
              uploadFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Take a photo
          <input
            type="file"
            accept="image/*"
            capture="environment"
            disabled={uploading || pending}
            onChange={(event) => {
              uploadFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </label>
        {uploading && (
          <p role="status" className="text-sm">
            Uploading scans…
          </p>
        )}
        {!!paths.length && <p className="text-sm text-muted-foreground">{paths.length} uploaded</p>}
        <label className="grid gap-1 text-sm">
          Notes
          <textarea className={`${complianceField} p-2`} name="notes" maxLength={2000} />
        </label>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        {captured && (
          <p role="status" className="text-sm">
            Prescription captured and awaiting pharmacist verification.
          </p>
        )}
        <Button
          type="submit"
          disabled={pending || uploading || !customer || !lines.length || captured}
        >
          {pending ? "Saving…" : "Capture prescription"}
        </Button>
      </form>
    </div>
  );
}

export function PrescriptionControls({
  id,
  controlled,
  canVerify,
  canReject,
  canCancel,
}: {
  id: string;
  controlled: boolean;
  canVerify: boolean;
  canReject: boolean;
  canCancel: boolean;
}) {
  const [mode, setMode] = useState<"verify" | "reject" | "cancel" | null>(null);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canVerify && (
          <Button type="button" onClick={() => setMode("verify")}>
            Verify prescription
          </Button>
        )}
        {canReject && (
          <Button type="button" variant="outline" onClick={() => setMode("reject")}>
            Reject
          </Button>
        )}
        {canCancel && (
          <Button type="button" variant="outline" onClick={() => setMode("cancel")}>
            Cancel prescription
          </Button>
        )}
      </div>
      {mode && (
        <form
          className="space-y-3 rounded-lg border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            start(async () => {
              const result = await updatePrescription(form);
              setMessage(result.ok ? "Prescription updated." : result.message);
              if (result.ok) {
                setMode(null);
                router.refresh();
              }
            });
          }}
        >
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="mode" value={mode} />
          {mode === "verify" ? (
            <fieldset className="space-y-2">
              <legend className="font-semibold">Verification checklist</legend>
              {rxChecklist
                .filter((item) => controlled || item.key !== "controlled_form_checked")
                .map(({ key, label }) => (
                  <label className="flex items-center gap-2 text-sm" key={key}>
                    <input type="checkbox" name={key} required /> {label}
                  </label>
                ))}
            </fieldset>
          ) : (
            <label className="grid gap-1 text-sm">
              Reason
              <input className={complianceField} name="reason" required maxLength={1000} />
            </label>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Confirm"}
          </Button>
        </form>
      )}
      {message && (
        <p aria-live="polite" className="text-sm">
          {message}
        </p>
      )}
    </div>
  );
}

export function PrescriptionScanLinks({ id, paths }: { id: string; paths: string[] }) {
  const [current, setCurrent] = useState<{ url: string; position: number } | null>(null);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      {paths.map((path, index) => (
        <Button
          type="button"
          variant="outline"
          key={path}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setCurrent(null);
              setMessage("");
              const result = await openPrescriptionScan(id, path);
              if (result.ok) setCurrent({ url: result.data, position: index + 1 });
              else setMessage(result.message);
            })
          }
        >
          Prepare scan {index + 1}
        </Button>
      ))}
      {current && (
        <p className="text-sm">
          <a
            className="text-primary underline"
            href={current.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open scan {current.position}
          </a>{" "}
          · Link expires in 60 seconds.
        </p>
      )}
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}
