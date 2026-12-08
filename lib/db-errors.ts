const databaseErrors: Record<string, string> = {
  insufficient_stock: "Available stock is lower than the requested quantity.",
  batch_expired: "Stock cannot be added to an expired batch.",
  approval_required: "This adjustment exceeds the limit. Ask a manager or owner to record it.",
  reason_required: "Enter a reason of at least three characters.",
  batch_expiry_mismatch: "This batch number already has a different expiry date.",
  batch_cost_mismatch: "The destination batch has a different unit cost.",
  forbidden: "You do not have permission to do that for this branch.",
  invalid_adjustment: "Enter a nonzero quantity. Damage and write-offs must remove stock.",
  stale_count:
    "Stock changed after the count started. Review the current quantities before approval.",
};

export function databaseErrorMessage(error: { message: string }, fallback: string) {
  return Object.hasOwn(databaseErrors, error.message) ? databaseErrors[error.message] : fallback;
}
