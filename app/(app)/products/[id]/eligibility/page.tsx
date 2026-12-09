import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { EligibilityForm } from "@/features/pos/settings-forms";
import { requirePermission } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

export default function ProductEligibilityPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <section className="space-y-5">
      <Link className="text-sm text-primary hover:underline" href="/products">
        Back to products
      </Link>
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Discount eligibility</h1>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Loading product…
          </p>
        }
      >
        <ProductEligibility params={params} />
      </Suspense>
    </section>
  );
}

async function ProductEligibility({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }] = await Promise.all([params, requirePermission("product.manage")]);
  if (!z.uuid().safeParse(id).success) notFound();
  const client = await createClient();
  const { data, error } = await client
    .from("products")
    .select("id, sku, brand_name, senior_pwd_eligible")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load product eligibility.
      </p>
    );
  if (!data) notFound();
  return (
    <>
      <p className="text-sm font-medium">
        {data.brand_name} · {data.sku}
      </p>
      <EligibilityForm id={data.id} eligible={data.senior_pwd_eligible} />
    </>
  );
}
