# Hosted Supabase migration log

## Development project

| Migration                                           | Applied date (Asia/Manila) | SQL Editor result                                                                    |
| --------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------ |
| `20261209000200_registers_shifts.sql`               | 2026-12-09                 | Success. Shift test passed (14 checks).                                              |
| `20261209000300_purchasing_tables.sql`              | 2026-12-09                 | Success. No rows returned. Purchasing schema test passed (15 checks).                |
| `20261209000400_purchasing_rls.sql`                 | 2026-12-09                 | Purchasing permissions test passed (7 checks).                                       |
| `20261209000500_purchasing_rpcs.sql`                | 2026-12-09                 | Receiving test passed (11 checks).                                                   |
| `20261209000600_correct_branch_timezone.sql`        | 2026-12-09                 | Success. No rows returned.                                                           |
| `20261209000700_sales_tables.sql`                   | 2026-12-09                 | Success. POS access test passed (18 checks).                                         |
| `20261209000800_pricing.sql`                        | 2026-12-09                 | Pricing test passed (22 checks).                                                     |
| `20261209000900_checkout_sale.sql`                  | 2026-12-09                 | Checkout test passed (18 checks).                                                    |
| `20261209001000_manager_pin.sql`                    | 2026-12-09                 | Manager PIN test passed (12 checks).                                                 |
| `20261209001100_discount_approval.sql`              | 2026-12-09                 | Discount approval test passed (7 checks).                                            |
| `20261209001200_void_refund.sql`                    | 2026-12-09                 | Void and refund test passed (14 checks).                                             |
| `20261209001300_pos_terminal_support.sql`           | 2026-12-09                 | Terminal support test passed (9 checks).                                             |
| `20261209001400_pos_settings_rpcs.sql`              | 2026-12-09                 | POS settings test passed (8 checks).                                                 |
| `20261209001500_customers_allergies.sql`            | 2026-12-09                 | Customer and allergy test passed (15 checks).                                        |
| `20261209001600_prescriptions.sql`                  | 2026-12-09                 | Applied in development. Scan upload policy corrected by the next migration.          |
| `20261209001700_fix_rx_scan_upload_policy.sql`      | 2026-12-09                 | Prescription test passed (17 checks).                                                |
| `20261209001800_controlled_register.sql`            | 2026-12-09                 | Controlled register test passed (13 checks).                                         |
| `20261209001900_pharmacist_pin.sql`                 | 2026-12-09                 | Pharmacist PIN and queue test passed (9 checks).                                     |
| `20261209002000_checkout_clinical_validation.sql`   | 2026-12-09                 | Clinical checkout validation passed (12 checks).                                     |
| `20261209002100_prescription_checkout.sql`          | 2026-12-09                 | Prescription checkout test passed (11 checks).                                       |
| `20261209002200_prescription_reversals_receipt.sql` | 2026-12-09                 | Prescription reversal and receipt test passed (8 checks).                            |
| `20261209002300_compliance_audit_access.sql`        | 2026-12-09                 | Allergy and expiry test passed (8 checks). Compliance access test passed (7 checks). |
| `20261209002500_owner_overview.sql`                 | 2026-12-09                 | Owner overview test passed (14 checks).                                              |
