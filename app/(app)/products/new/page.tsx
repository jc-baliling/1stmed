import Link from "next/link";
import { Suspense } from "react";
import { NewProductForm } from "@/features/products/new-product-form";
import { requirePermission } from "@/lib/auth/access";

async function ProductEditor() {
  await requirePermission("product.manage");
  return <NewProductForm />;
}

export default function NewProductPage() {
  return (
    <section className="max-w-3xl space-y-4">
      <Link className="text-sm text-primary hover:underline" href="/products">
        Back to products
      </Link>
      <h1 className="font-heading text-3xl font-semibold tracking-tight">New product</h1>
      <Suspense fallback={<p role="status">Loading product form…</p>}>
        <ProductEditor />
      </Suspense>
    </section>
  );
}
