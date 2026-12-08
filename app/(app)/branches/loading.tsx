export default function BranchesLoading() {
  return (
    <section className="space-y-6" aria-busy="true">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Branches</h1>
      <p role="status" className="text-sm text-muted-foreground">
        Loading branches…
      </p>
    </section>
  );
}
