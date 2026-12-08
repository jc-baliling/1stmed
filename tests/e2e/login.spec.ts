import { expect, test } from "@playwright/test";

for (const width of [1024, 1440]) {
  test(`invite-only login fits ${width}px in light and dark themes`, async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in to your workspace" })).toBeVisible();
    await expect(page.getByText("Staff accounts are invite-only.")).toBeVisible();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);

    await page.getByRole("button", { name: "Toggle color theme" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    expect(consoleErrors).toEqual([]);
  });
}
