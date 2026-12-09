"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaleReversalForm } from "./sale-tools";
import { TerminalDialog } from "./terminal-dialog";

export function SaleDetailActions({
  sale,
  canVoid,
  canRefund,
  needsPin,
}: {
  sale: string;
  canVoid: boolean;
  canRefund: boolean;
  needsPin: boolean;
}) {
  const [mode, setMode] = useState<"void" | "refund" | null>(null);
  const router = useRouter();
  return (
    <div className="flex gap-2">
      {canVoid && (
        <Button type="button" variant="outline" onClick={() => setMode("void")}>
          Void
        </Button>
      )}
      {canRefund && (
        <Button type="button" variant="outline" onClick={() => setMode("refund")}>
          Refund
        </Button>
      )}
      {mode && (
        <TerminalDialog
          title={mode === "void" ? "Void receipt" : "Refund receipt"}
          onClose={() => {}}
        >
          <SaleReversalForm
            sale={sale}
            mode={mode}
            needsPin={needsPin}
            onCancel={() => setMode(null)}
            onDone={() => {
              setMode(null);
              router.refresh();
            }}
          />
        </TerminalDialog>
      )}
    </div>
  );
}
