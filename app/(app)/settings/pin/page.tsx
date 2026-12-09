import { PinForm } from "@/features/pos/settings-forms";

export default function PinPage() {
  return (
    <section className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Set PIN</h1>
      <PinForm />
    </section>
  );
}
