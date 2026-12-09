export default function PurchasingLoading() {
  return (
    <section className="space-y-4" aria-busy="true">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Purchasing</h1>
      <p role="status" className="text-sm text-muted-foreground">
        Loading Purchasing…
      </p>
    </section>
  );
}
