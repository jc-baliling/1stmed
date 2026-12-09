import Link from "next/link";
import { io } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Button, buttonVariants } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { getInventoryContext } from "@/features/inventory/queries";
import {
  defaultRegisterConfig,
  posSettingSchemas,
  registerConfigSchema,
} from "@/features/pos/settings-schema";
import { Terminal } from "@/features/pos/terminal";
import {
  CashMovementForm,
  CloseShiftForm,
  DiscardHeldCartForm,
  OpenShiftForm,
  PrintShiftButton,
} from "@/features/pos/shift-forms";
import { shiftReportSchema, type ShiftReport } from "@/features/pos/shift-schema";
import { requirePermission, type UserAccess } from "@/lib/auth/access";
import { hasPermission } from "@/lib/permissions";
import { branchDateWithOffset } from "@/lib/time-zone";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type PageProps = {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<{ branch?: string; report?: string }>;
};

function ShiftError() {
  return (
    <p
      className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive"
      role="alert"
    >
      Could not load shift information. Try again.
    </p>
  );
}

function Cash({ amount }: { amount: number }) {
  return <Money amountInCentavos={Math.round(amount * 100)} currency="PHP" locale="en-PH" />;
}

function Report({ report }: { report: ShiftReport }) {
  const cash = [
    ["Opening cash", report.shift.opening_cash],
    ["Pay in", report.cash_movements.pay_in],
    ["Pay out", report.cash_movements.pay_out],
    ["Cash drops", report.cash_movements.drop],
    ["Expected cash", report.expected_cash],
    ["Counted cash", report.counted_cash],
    ["Variance", report.variance],
  ] as const;
  const sales = [
    ["Gross sales", report.subtotal],
    ["VAT exemption", report.vat_exemption_amount],
    ["Discounts", report.discount_total],
    ["Total sales", report.grand_total],
    ["VATable sales", report.vatable_sales],
    ["VAT-exempt sales", report.vat_exempt_sales],
    ["Zero-rated sales", report.zero_rated_sales],
    ["VAT", report.vat_amount],
    [`Voids (${report.voids.count})`, report.voids.amount],
    [`Refunds (${report.refunds.count})`, report.refunds.amount],
  ] as const;
  return (
    <section className="max-w-3xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Z-report</h1>
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintShiftButton />
          <Link href="/pos/shift/open" className={buttonVariants()}>
            Open another shift
          </Link>
        </div>
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-4">
          <h2 className="mb-3 font-semibold">Cash reconciliation</h2>
          <dl className="space-y-2 text-sm">
            {cash.map(
              ([label, amount]) =>
                amount !== null && (
                  <div
                    key={label}
                    className={`flex justify-between gap-3 ${label === "Variance" && amount !== 0 ? "font-semibold text-destructive" : ""}`}
                  >
                    <dt>{label}</dt>
                    <dd>
                      <Cash amount={amount} />
                    </dd>
                  </div>
                ),
            )}
          </dl>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <h2 className="mb-3 font-semibold">Sales ({report.sale_count})</h2>
          <dl className="space-y-2 text-sm">
            {sales.map(([label, amount]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt>{label}</dt>
                <dd>
                  <Cash amount={amount} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <h2 className="mb-3 font-semibold">Payments</h2>
          <dl className="space-y-2 text-sm">
            {Object.entries(report.payments).map(([method, amount]) => (
              <div key={method} className="flex justify-between gap-3">
                <dt className="capitalize">{method.replaceAll("_", " ")}</dt>
                <dd>
                  <Cash amount={amount} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

async function OpenShift({
  access,
  requestedBranch,
}: {
  access: UserAccess;
  requestedBranch?: string;
}) {
  const { supabase, branches, branch, error } = await getInventoryContext(access, requestedBranch);
  if (error || !branch) return <ShiftError />;
  const selected = access.role !== "owner" || branches.some(({ id }) => id === requestedBranch);
  const registers = selected
    ? await supabase
        .from("registers")
        .select("id, name")
        .eq("branch_id", branch.id)
        .eq("is_active", true)
        .order("name")
    : null;
  if (registers?.error) return <ShiftError />;
  let available = registers?.data ?? [];
  if (available.length && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    // The cashier's own-shift policy hides other open shifts. Read only the occupied
    // register IDs in the already authorized branch.
    const occupied = await createAdminClient()
      .from("shifts")
      .select("register_id")
      .eq("branch_id", branch.id)
      .eq("status", "open");
    if (!occupied.error) {
      const ids = new Set(occupied.data.map((shift) => shift.register_id));
      available = available.filter((register) => !ids.has(register.id));
    }
  }
  return (
    <section className="space-y-4">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Open shift</h1>
      {access.role === "owner" && (
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm font-medium">
            Branch
            <select
              name="branch"
              className="h-9 rounded-lg border bg-background px-3"
              defaultValue={selected ? branch.id : ""}
              required
            >
              <option value="">Choose a branch</option>
              {branches.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" size="lg">
            View registers
          </Button>
        </form>
      )}
      {selected &&
        (available.length ? (
          <OpenShiftForm key={branch.id} branch={branch.id} registers={available} />
        ) : (
          <p className="text-sm text-muted-foreground">
            No registers are available for this branch.
          </p>
        ))}
    </section>
  );
}

async function ShiftWorkspace({ params, searchParams }: PageProps) {
  const [{ path = [] }, search, access] = await Promise.all([
    params,
    searchParams,
    requirePermission("pos.sell"),
  ]);
  const subpath = path.join("/");
  if (!["", "shift/open", "shift/close"].includes(subpath)) notFound();
  const supabase = await createClient();
  if (subpath === "shift/close" && search.report) {
    if (!z.uuid().safeParse(search.report).success) notFound();
    const { data } = await supabase.rpc("get_shift_report", { p_shift_id: search.report });
    const report = shiftReportSchema.safeParse(data);
    if (!report.success || report.data.shift.status !== "closed") return <ShiftError />;
    return <Report report={report.data} />;
  }
  const { data: shift, error } = await supabase
    .from("shifts")
    .select("id, branch_id, register_id, opened_at")
    .eq("cashier_id", access.userId)
    .eq("status", "open")
    .maybeSingle();
  if (error) return <ShiftError />;
  if (!shift && subpath !== "shift/open") redirect("/pos/shift/open");
  if (!shift) return <OpenShift access={access} requestedBranch={search.branch} />;
  if (subpath === "shift/open") redirect("/pos");
  if (subpath === "shift/close") {
    const [reportResult, held] = await Promise.all([
      supabase.rpc("get_shift_report", { p_shift_id: shift.id }),
      supabase
        .from("held_carts")
        .select("id, label")
        .eq("branch_id", shift.branch_id)
        .eq("cashier_id", access.userId)
        .order("created_at"),
    ]);
    const report = shiftReportSchema.safeParse(reportResult.data);
    if (reportResult.error || !report.success) return <ShiftError />;
    return (
      <section className="space-y-4">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Close shift</h1>
        {report.data.expected_cash !== null && (
          <p className="text-sm">
            Expected cash <Cash amount={report.data.expected_cash} />
          </p>
        )}
        {!!held.data?.length && (
          <div className="max-w-3xl space-y-2 rounded-xl border bg-card p-4">
            <h2 className="font-medium">Held carts in this branch</h2>
            {held.data.map((cart) => (
              <DiscardHeldCartForm key={cart.id} id={cart.id} label={cart.label} />
            ))}
          </div>
        )}
        <CloseShiftForm shift={shift.id} />
      </section>
    );
  }

  const defaultCounseling = { rx: true, controlled: true, pharmacist_only_otc: false };
  const defaultIdTypes = ["Passport", "Driver's license", "UMID", "PhilID", "Other government ID"];
  const [
    register,
    branch,
    vat,
    senior,
    nearExpiry,
    held,
    profile,
    prescribers,
    counseling,
    idTypes,
  ] = await Promise.all([
    supabase.from("registers").select("name, config").eq("id", shift.register_id).single(),
    supabase.from("branches").select("name, timezone").eq("id", shift.branch_id).single(),
    supabase.rpc("get_setting", { p_key: "vat_rate", p_branch: shift.branch_id, p_default: 12 }),
    supabase.rpc("get_setting", {
      p_key: "senior_pwd",
      p_branch: shift.branch_id,
      p_default: { enabled: true, rate: 20, vat_exempt: true },
    }),
    supabase.rpc("get_setting", {
      p_key: "near_expiry_days",
      p_branch: shift.branch_id,
      p_default: 90,
    }),
    supabase
      .from("held_carts")
      .select("id", { count: "exact", head: true })
      .eq("branch_id", shift.branch_id),
    supabase
      .from("profiles")
      .select("is_licensed_pharmacist, prc_license_no")
      .eq("id", access.userId)
      .single(),
    supabase.from("prescribers").select("id,name").eq("is_active", true).order("name"),
    supabase.rpc("get_setting", {
      p_key: "require_counseling",
      p_branch: shift.branch_id,
      p_default: defaultCounseling,
    }),
    supabase.rpc("get_setting", {
      p_key: "controlled_id_types",
      p_branch: shift.branch_id,
      p_default: defaultIdTypes,
    }),
  ]);
  const vatRate = posSettingSchemas.vat_rate.safeParse(vat.data);
  const seniorRules = posSettingSchemas.senior_pwd.safeParse(senior.data);
  if (
    register.error ||
    branch.error ||
    vat.error ||
    senior.error ||
    !vatRate.success ||
    !seniorRules.success
  )
    return <ShiftError />;
  await io();
  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Point of sale</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {branch.data.name} · {register.data.name} · {access.fullName}
          </p>
        </div>
        <Link href="/pos/shift/close" className={buttonVariants({ variant: "outline" })}>
          Close shift
        </Link>
      </header>
      <CashMovementForm shift={shift.id} />
      <Terminal
        key={shift.id}
        user={access.userId}
        branch={shift.branch_id}
        register={shift.register_id}
        shift={shift.id}
        openedAt={shift.opened_at}
        rules={{
          vatRate: vatRate.data,
          senior: {
            enabled: seniorRules.data.enabled,
            rate: seniorRules.data.rate,
            vatExempt: seniorRules.data.vat_exempt,
          },
        }}
        nearExpiry={z.number().int().nonnegative().safeParse(nearExpiry.data).data ?? 90}
        config={registerConfigSchema.safeParse(register.data.config).data ?? defaultRegisterConfig}
        initialHeldCount={held.count ?? 0}
        needsPin={access.role !== "owner" && access.role !== "manager"}
        clinicalSettings={{
          licensed: !!(profile.data?.is_licensed_pharmacist && profile.data.prc_license_no?.trim()),
          counseling:
            z
              .object({
                rx: z.boolean(),
                controlled: z.boolean(),
                pharmacist_only_otc: z.boolean(),
              })
              .safeParse(counseling.data).data ?? defaultCounseling,
          idTypes: z.array(z.string()).safeParse(idTypes.data).data ?? defaultIdTypes,
          prescribers: prescribers.data ?? [],
          today: branchDateWithOffset(new Date(), branch.data.timezone, 0),
          canManagePrescribers: hasPermission(access.role, "prescriber.manage"),
        }}
      />
    </section>
  );
}

export default function PosPage(props: PageProps) {
  return (
    <main className="mx-auto min-h-screen max-w-[1440px] px-5 py-6 sm:px-8">
      <nav
        aria-label="Point of sale"
        className="mb-5 flex items-center justify-between gap-3 print:hidden"
      >
        <Link href="/dashboard" className="text-sm text-primary hover:underline">
          Workspace
        </Link>
        <ThemeToggle />
      </nav>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading point of sale…
          </p>
        }
      >
        <ShiftWorkspace {...props} />
      </Suspense>
    </main>
  );
}
