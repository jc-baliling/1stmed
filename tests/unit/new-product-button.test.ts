import { renderToReadableStream } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { NewProductButton } from "@/features/products/new-product-button";
import { getUserAccess } from "@/lib/auth/access";

vi.mock("@/lib/auth/access", () => ({ getUserAccess: vi.fn() }));

describe("New product button", () => {
  it.each([
    ["owner", true],
    ["manager", true],
    ["cashier", false],
  ] as const)("shows the catalog action for %s only when permitted", async (role, visible) => {
    vi.mocked(getUserAccess).mockResolvedValue({
      role,
      userId: "user",
      branchId: "branch",
      fullName: "Test user",
      email: "test@example.invalid",
    });
    const html = await new Response(
      await renderToReadableStream(createElement(NewProductButton)),
    ).text();
    if (visible) {
      expect(html).toContain('href="/products/new"');
      expect(html).toContain(">New product</a>");
    } else {
      expect(html).not.toContain("/products/new");
      expect(html).not.toContain("New product");
    }
  });
});
