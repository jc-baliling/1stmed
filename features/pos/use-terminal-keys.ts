"use client";

import { useEffect, useEffectEvent, type RefObject } from "react";
import { createScanner } from "./scanner";

type Props = {
  search: RefObject<HTMLInputElement | null>;
  scan(code: string): void;
  hotkey(key: string): boolean;
  modal: boolean;
};

export function useTerminalKeys({ search, scan, hotkey, modal }: Props) {
  const run = useEffectEvent((event: KeyboardEvent, scanner: ReturnType<typeof createScanner>) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      modal
    ) {
      scanner.reset();
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target : null;
    const isEditing = target?.closest("input, textarea, select, [contenteditable=true]");
    // A keyboard-wedge scanner and ordinary typing share events. Leave editing fields alone.
    if (isEditing && target !== search.current) {
      scanner.reset();
      if (event.key === "F2") {
        event.preventDefault();
        search.current?.focus();
      }
      return;
    }
    const code = scanner.key(event.key, event.timeStamp);
    if (code) {
      event.preventDefault();
      scan(code);
      return;
    }
    if (
      target === search.current &&
      ["+", "-", "Delete", "ArrowUp", "ArrowDown"].includes(event.key)
    )
      return;
    if (hotkey(event.key)) event.preventDefault();
  });

  useEffect(() => {
    const scanner = createScanner();
    const listener = (event: KeyboardEvent) => run(event, scanner);
    document.addEventListener("keydown", listener, true);
    return () => document.removeEventListener("keydown", listener, true);
  }, []);
}
