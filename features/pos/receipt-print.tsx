"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export function ReceiptPrint({ auto }: { auto: boolean }) {
  useEffect(() => {
    if (!auto) return;
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) window.print();
    });
    return () => {
      active = false;
    };
  }, [auto]);
  return (
    <div className="print:hidden">
      <Button type="button" variant="outline" onClick={() => window.print()}>
        Print
      </Button>
    </div>
  );
}
