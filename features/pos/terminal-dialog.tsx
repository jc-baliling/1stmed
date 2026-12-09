"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function TerminalDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={element}
      aria-labelledby={titleId}
      className="m-auto max-h-[90vh] w-[min(95vw,42rem)] rounded-xl border bg-card p-5 text-foreground backdrop:bg-black/50"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={titleId} className="mb-4 font-heading text-xl font-semibold">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
