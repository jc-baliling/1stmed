"use client";

import { useState, type ReactNode } from "react";

export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span onClick={() => setOpen(true)}>{trigger}</span>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <section
            aria-labelledby="confirm-title"
            aria-modal="true"
            className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-theme-xl dark:border-gray-700 dark:bg-gray-900"
            role="dialog"
          >
            <h2
              className="font-heading text-lg font-semibold text-gray-900 dark:text-white"
              id="confirm-title"
            >
              {title}
            </h2>
            <p className="mt-2 text-sm leading-6 text-gray-600 dark:text-gray-300">{description}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                className="inline-flex min-h-11 items-center rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                onClick={() => setOpen(false)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="inline-flex min-h-11 items-center rounded-lg bg-error-600 px-4 text-sm font-semibold text-white hover:bg-error-700"
                onClick={() => {
                  onConfirm();
                  setOpen(false);
                }}
                type="button"
              >
                {confirmLabel}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
