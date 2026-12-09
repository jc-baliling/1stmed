const databaseErrors: Record<string, string> = {
  shift_already_open: "You already have an open shift.",
  register_in_use: "This register already has an open shift. Choose another register.",
  shift_required: "Open a shift before continuing.",
  rx_not_enabled:
    "Prescription, controlled, and pharmacist-only items cannot be sold at this terminal.",
  discount_cap_exceeded: "This discount requires a valid manager or owner PIN.",
  invalid_discount: "Check the discount type, value, and eligibility ID.",
  payment_mismatch: "The payments do not match the sale total.",
  reference_required: "Enter a reference number for each non-cash payment.",
  already_voided: "This sale has already been voided.",
  shift_closed: "This sale’s shift is closed.",
  refund_exceeds_sold: "The refund quantity exceeds the quantity remaining.",
  refund_window_expired: "The refund window for this sale has closed.",
  sale_not_voidable: "This sale can no longer be voided.",
  sale_not_refundable: "This sale can no longer be refunded.",
  held_cart_unavailable: "This cart is no longer available.",
  register_has_history: "This register has history. Deactivate it to prevent new shifts.",
  pin_locked: "Too many incorrect PIN attempts. Try again after the lockout.",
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
  minimum_shelf_life: "A batch expires before the minimum shelf-life date.",
  invalid_supplier: "Choose an active supplier.",
  invalid_receipt_items:
    "Check the product, batch, expiry, quantity, and cost on each receipt line.",
  invalid_purchase_order_items: "Check each line and add each product only once.",
  invalid_purchase_order_status: "Only a draft purchase order can be edited.",
  purchase_order_unavailable: "This purchase order is unavailable for that action.",
  product_not_on_purchase_order:
    "A receipt line contains a product that is missing from the purchase order.",
};

export function databaseErrorMessage(error: { message: string }, fallback: string) {
  return Object.hasOwn(databaseErrors, error.message) ? databaseErrors[error.message] : fallback;
}
