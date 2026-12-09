import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { PermissionGate } from "@/components/ui/permission-gate";

export function NewProductButton() {
  return (
    <PermissionGate permission="product.manage">
      <Link href="/products/new" className={buttonVariants()}>
        New product
      </Link>
    </PermissionGate>
  );
}
