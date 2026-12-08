export default function ProductsLoading() {
  return (
    <section className="space-y-6" aria-busy="true">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Products</h1>
      <p role="status" className="text-sm text-muted-foreground">
        Loading products…
      </p>
    </section>
  );
}
