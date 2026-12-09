import { expect, test } from "@playwright/test";

function required(key: string) {
  const value = process.env[key];
  if (!value) throw new Error(`Set ${key} for the development POS test.`);
  return value;
}

test("a development cashier can scan, hold a cart, sell, refund, and close a shift", async ({
  page,
}) => {
  test.skip(
    process.env.POS_E2E !== "1",
    "Opt in with POS_E2E=1 against the development load-test branch.",
  );
  test.setTimeout(120_000);
  expect(required("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/u, "")).toBe(
    required("POS_TEST_DEV_URL").replace(/\/$/u, ""),
  );
  const manager = required("POS_TEST_MANAGER_NAME");
  const pin = required("POS_TEST_MANAGER_PIN");
  await page.setViewportSize({ width: 1440, height: 960 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const timings: number[] = [];
  page.on("response", async (response) => {
    const timing = response.request().timing();
    const data = response.headers();
    if (
      data["content-type"]?.includes("text/x-component") &&
      response.request().method() === "POST"
    ) {
      timings.push(timing.responseStart - timing.requestStart);
    }
  });

  await page.goto("/login");
  await page.getByLabel("Email address").fill(required("POS_TEST_CASHIER_A_EMAIL"));
  await page.getByLabel("Password", { exact: true }).fill(required("POS_TEST_CASHIER_A_PASSWORD"));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/pos");
  await expect(page.getByRole("heading", { name: "Open shift" })).toBeVisible();
  const register = page.getByLabel("Register", { exact: true });
  await register.selectOption({ label: "Load Register 1" });
  await page.getByRole("button", { name: "Open shift" }).click();
  await expect(page.getByText(/POS load test.*Load Register 1/u)).toBeVisible();

  const search = page.getByRole("textbox", { name: "Search or scan" });
  await search.fill("Load fixture 4");
  await expect(
    page.getByRole("button", { name: "Add Load fixture 4, pc", exact: true }),
  ).toBeVisible();
  await search.fill("");
  await search.pressSequentially("9910000000004", { delay: 2 });
  await search.press("Enter");
  const cart = page.getByRole("region", { name: "Cart" });
  await expect(cart.getByText("Load fixture 4", { exact: true })).toBeVisible();
  await search.fill("3*");
  await search.fill("POS-LOAD-00005");
  await search.press("Enter");
  await expect(cart.getByLabel("Quantity 3", { exact: true })).toBeVisible();

  await page.keyboard.press("F6");
  await page.getByLabel("Senior/PWD", { exact: true }).selectOption("senior");
  await page.getByLabel("Eligibility ID").fill("SYNTHETIC-SENIOR");
  await page.getByRole("button", { name: "Apply discounts" }).click();
  await page.keyboard.press("F9");
  const payment = page.getByRole("dialog", { name: "Payment" });
  await payment.getByLabel("Cash given").fill("1");
  await payment.getByRole("button", { name: "Add payment" }).click();
  const due = await payment.getByText("Remaining", { exact: false }).locator("strong").innerText();
  await payment.getByLabel("Method").selectOption("gcash");
  await payment.getByLabel("Amount", { exact: true }).fill(due.replace(/[^\d.]/gu, ""));
  await payment.getByLabel("Reference").fill("SYNTHETIC-GCASH");
  await payment.getByRole("button", { name: "Add payment" }).click();
  await payment.getByRole("button", { name: "Complete sale" }).click();
  await expect(page.getByRole("heading", { name: "Sale complete" })).toBeVisible();
  await page.getByRole("button", { name: "New sale" }).click();

  await search.fill("POS-LOAD-00004");
  await search.press("Enter");
  await page.keyboard.press("F8");
  await page.getByLabel("Label (optional)").fill("Development held cart");
  await page
    .getByRole("dialog", { name: "Hold cart" })
    .getByRole("button", { name: "Hold cart" })
    .click();
  await expect(cart.getByText("Add items to start a sale.")).toBeVisible();
  await page.keyboard.press("F7");
  const held = page.getByRole("article").filter({ hasText: "Development held cart" });
  await held.getByRole("button", { name: "Resume" }).click();
  await expect(cart.getByText("Load fixture 4", { exact: true })).toBeVisible();

  await search.fill("POS-LOAD-00003");
  await search.press("Enter");
  const prescription = page.getByRole("dialog", { name: /Prescription ·/u });
  await expect(prescription).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cart.getByText("Needs prescription", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay/u })).toBeDisabled();
  await page.keyboard.press("F10");
  const recent = page.getByRole("dialog", { name: "Recent sales" });
  const firstSale = recent.getByRole("article").first();
  const reprint = await firstSale.getByRole("link", { name: "Reprint" }).getAttribute("href");
  expect(reprint).toContain("/receipts/");
  const receiptPage = await page.context().newPage();
  await receiptPage.goto(reprint!.split("?")[0]);
  await expect(receiptPage.getByRole("heading", { name: "POS load test" })).toBeVisible();
  await receiptPage.close();
  await firstSale.getByRole("button", { name: "Refund" }).click();
  await recent.getByLabel(/Load fixture 4 \(.* remaining\)/u).fill("1");
  await recent.getByLabel("Reason").fill("Development fixture refund");
  await recent.getByLabel("Approver").selectOption({ label: manager });
  await recent.getByLabel("Manager PIN").fill(pin);
  await recent.getByRole("button", { name: "Confirm refund" }).click();
  await expect(recent.getByRole("link", { name: "Print refund slip" })).toBeVisible();
  await recent.getByRole("button", { name: "Close" }).click();

  const measures = await page.evaluate(() => ({
    add: performance.getEntriesByName("pos:add-item").map((entry) => entry.duration),
    search: performance.getEntriesByName("pos:catalog-search").map((entry) => entry.duration),
  }));
  expect(measures.add.length).toBeGreaterThan(0);
  expect(Math.max(...measures.add)).toBeLessThan(50);
  expect(measures.search.length).toBeGreaterThan(0);
  expect(
    measures.search.reduce((sum, value) => sum + value, 0) / measures.search.length,
  ).toBeLessThan(50);
  console.log("POS browser timings (ms)", measures, "server action TTFB", timings);

  await page.getByRole("link", { name: "Close shift" }).click();
  await page.getByRole("button", { name: "Submit count and close shift" }).click();
  await expect(page.getByRole("heading", { name: "Z-report" })).toBeVisible();
  await page.goto("/settings/registers");
  await page.waitForURL("**/pos");
  expect(errors).toEqual([]);
});
