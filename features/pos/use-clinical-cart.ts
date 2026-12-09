"use client";

import { useEffect, useMemo, useState } from "react";
import type { CustomerChoice } from "@/features/compliance/schema";
import type { CartLine } from "./cart-store";
import type { ClinicalSettings, PrescriptionLink } from "./clinical-dialogs";
import { previewCart } from "./terminal-actions";
import {
  saleActionForm,
  type CartPayload,
  type CartWarning,
  type ControlledIdentity,
  type PharmacistCredential,
} from "./terminal-schema";

export function useClinicalCart(
  branch: string,
  lines: CartLine[],
  settings: ClinicalSettings,
  invalidate: () => void,
) {
  const [customer, setCustomer] = useState<CustomerChoice | null>(null);
  const [links, setLinks] = useState<Record<string, PrescriptionLink>>({});
  const [pharmacist, setPharmacist] = useState<PharmacistCredential | undefined>(undefined);
  const [controlled, setControlled] = useState<ControlledIdentity | null>(null);
  const [counseled, setCounseled] = useState(false);
  const [acknowledgments, setAcknowledgments] = useState<
    Record<string, { expiry?: boolean; allergy?: string }>
  >({});
  const [inspection, setInspection] = useState<{
    key: string;
    warnings: CartWarning[];
    error?: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);

  const check = useMemo(
    () =>
      JSON.stringify({
        branch_id: branch,
        customer_id: customer?.id,
        notes: "",
        discounts: [],
        items: lines.map((line) => ({
          product_id: line.productId,
          unit_id: line.unit.id,
          qty: line.qty,
        })),
      } satisfies CartPayload),
    [branch, customer?.id, lines],
  );
  const key = `${retry}:${check}`;
  useEffect(() => {
    const data = JSON.parse(check) as CartPayload;
    if (!data.items.length) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void previewCart(saleActionForm(data)).then(
        (result) => {
          if (active)
            setInspection(
              result.ok
                ? { key, warnings: result.warnings }
                : { key, warnings: [], error: result.message },
            );
        },
        () => {
          if (active)
            setInspection({ key, warnings: [], error: "Could not check checkout warnings." });
        },
      );
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [check, key]);
  const warnings = inspection?.key === key ? inspection.warnings : [];
  const error = inspection?.key === key ? inspection.error : undefined;
  const checking = lines.length > 0 && inspection?.key !== key;
  const needsPharmacist = lines.some(
    (line) => line.requiresPharmacist || line.rxClass === "rx" || line.rxClass === "controlled",
  );
  const needsControlled = lines.some((line) => line.rxClass === "controlled");
  const needsCounseling = lines.some((line) =>
    line.rxClass === "rx"
      ? settings.counseling.rx
      : line.rxClass === "controlled"
        ? settings.counseling.controlled
        : line.requiresPharmacist && settings.counseling.pharmacist_only_otc,
  );
  const linkedQuantities = new Map<string, number>();
  for (const line of lines) {
    const link = links[line.lineId];
    if (link)
      linkedQuantities.set(
        link.id,
        (linkedQuantities.get(link.id) ?? 0) + line.qty * line.unit.factor,
      );
  }
  function validLink(line: CartLine) {
    const link = links[line.lineId];
    return !!link && (linkedQuantities.get(link.id) ?? 0) <= link.remaining;
  }
  const missingRx = lines.some(
    (line) => (line.rxClass === "rx" || line.rxClass === "controlled") && !validLink(line),
  );
  const missingAck = warnings.some((warning) => {
    const line = lines[warning.item_index];
    const ack = line && acknowledgments[line.lineId];
    return (
      (warning.code === "near_expiry" && !ack?.expiry) ||
      (warning.code === "allergy" && (ack?.allergy?.trim().length ?? 0) < 3)
    );
  });
  const blocked =
    checking ||
    !!error ||
    missingRx ||
    missingAck ||
    (needsPharmacist && !settings.licensed && !pharmacist) ||
    (needsControlled && !controlled) ||
    (needsCounseling && !counseled);

  function reset() {
    setCustomer(null);
    setLinks({});
    setPharmacist(undefined);
    setControlled(null);
    setCounseled(false);
    setAcknowledgments({});
  }
  return {
    customer,
    links,
    pharmacist,
    controlled,
    counseled,
    warnings,
    error,
    checking,
    needsPharmacist,
    needsControlled,
    needsCounseling,
    missingRx,
    missingAck,
    blocked,
    validLink,
    reset,
    retry: () => setRetry((value) => value + 1),
    chooseCustomer(value: CustomerChoice | null) {
      if (customer?.id !== value?.id) {
        setLinks({});
        setControlled(null);
        setCounseled(false);
        setAcknowledgments({});
        invalidate();
      }
      setCustomer(value);
    },
    link(line: string, value: PrescriptionLink) {
      setLinks((current) => ({ ...current, [line]: value }));
      invalidate();
    },
    confirmPharmacist(value: PharmacistCredential) {
      setPharmacist(value);
    },
    setControlled(value: ControlledIdentity) {
      setControlled(value);
      invalidate();
    },
    setCounseled(value: boolean) {
      setCounseled(value);
      invalidate();
    },
    acknowledge(line: string, value: { expiry?: boolean; allergy?: string }) {
      setAcknowledgments((current) => ({ ...current, [line]: { ...current[line], ...value } }));
      invalidate();
    },
    acknowledgments,
    compliance(line: CartLine) {
      const link = links[line.lineId];
      const ack = acknowledgments[line.lineId];
      return {
        prescription_item_id: link?.id,
        substitution_note: link?.substitution,
        near_expiry_ack: ack?.expiry,
        allergy_ack: ack?.allergy?.trim() ? { reason: ack.allergy } : undefined,
      };
    },
  };
}
