"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { exportControlledRegister } from "./register-actions";

export function RegisterTools({ filters }: { filters: Record<string, string | undefined> }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string>();
  function download() {
    setMessage(undefined);
    startTransition(async () => {
      const result = await exportControlledRegister(filters);
      if (result.error || result.csv === undefined) {
        setMessage(result.error ?? "Could not generate the export.");
        return;
      }
      const url = URL.createObjectURL(new Blob([result.csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "controlled-drug-register.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Button type="button" variant="outline" disabled={pending} onClick={download}>
        Export latest 1,000 as CSV
      </Button>
      <Button type="button" variant="outline" onClick={() => window.print()}>
        Print register
      </Button>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}
